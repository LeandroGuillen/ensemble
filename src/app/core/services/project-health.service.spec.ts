import { TestBed } from '@angular/core/testing';
import { ProjectHealthService } from './project-health.service';
import { CharacterService } from './character.service';
import { LocationService } from './location.service';
import { HouseService } from './house.service';
import { CastService } from './cast.service';
import { ProjectService } from './project.service';
import { MetadataService } from './metadata.service';
import { PlotBoardService } from './plot-board.service';
import { ElectronService } from './electron.service';
import { ModalService } from './modal.service';
import { NotificationService } from './notification.service';
import { HealthFinding } from '../utils/project-health.utils';

describe('ProjectHealthService', () => {
  let service: ProjectHealthService;
  let project: any;
  let projects: any;
  let electron: any;
  let modal: any;
  let casts: any;
  let characters: any;
  let notifications: any;
  const castFinding = (): HealthFinding => ({
    name: 'Cast', content: '', route: ['/cast', 'cast'], group: 'Orphaned IDs',
    message: 'Members: missing ID gone', fix: { kind: 'cast', owner: 'cast', field: 'Members', missing: 'gone' },
  });

  beforeEach(() => {
    project = { path: '/throwaway', metadata: { settings: {}, books: [], pinboards: [] } };
    projects = { getCurrentProject: () => project, updatePinboardById: jasmine.createSpy().and.resolveTo(), getCastsFolderPath: () => '/throwaway/casts', getHousesFolder: () => 'houses' };
    electron = { fileExists: jasmine.createSpy().and.resolveTo(false), readFile: jasmine.createSpy(), writeFileAtomic: jasmine.createSpy().and.resolveTo({ success: true }), createDirectory: jasmine.createSpy() };
    notifications = { showUndo: jasmine.createSpy(), showError: jasmine.createSpy() };
    modal = { confirm: jasmine.createSpy().and.resolveTo(false) };
    casts = { readHealthSnapshot: jasmine.createSpy().and.resolveTo([{ id: 'cast', name: 'Cast', characterIds: ['gone'] }]), removeOrphanedId: jasmine.createSpy().and.resolveTo(), loadCasts: jasmine.createSpy() };
    characters = { getReferenceCharactersSnapshot: () => [], getDraftsSnapshot: () => [], loadCharacters: jasmine.createSpy() };
    characters.readHealthSnapshot = async () => [...characters.getReferenceCharactersSnapshot(), ...characters.getDraftsSnapshot()];

    TestBed.configureTestingModule({ providers: [
      ProjectHealthService,
      { provide: ProjectService, useValue: projects }, { provide: ElectronService, useValue: electron },
      { provide: ModalService, useValue: modal }, { provide: NotificationService, useValue: notifications },
      { provide: CastService, useValue: casts }, { provide: HouseService, useValue: { readHealthSnapshot: async () => [], removeOrphanedId: jasmine.createSpy(), loadHouses: jasmine.createSpy() } },
      { provide: CharacterService, useValue: characters }, { provide: LocationService, useValue: { readHealthSnapshot: async () => [] } },
      { provide: MetadataService, useValue: {} }, { provide: PlotBoardService, useValue: { discoverPlotboardFiles: async () => [] } },
    ] });
    service = TestBed.inject(ProjectHealthService);
  });

  it('scans read-only without migrations, checks portraits, and repairs cast/pinboard orphans with recheck/project-switch guards', async () => {
    const nodes = [{ id: 'alive' }];
    project.metadata.pinboards = [{ id: 'board', name: 'Board', nodes, edges: [{ id: 'bad', source: 'alive', target: 'gone' }, { id: 'good', source: 'alive', target: 'alive' }] }];
    characters.getReferenceCharactersSnapshot = () => [{ id: 'alive', name: 'Alive', content: '', books: [], relativePath: 'a/a.md', filePath: '/throwaway/characters/a/a.md', thumbnails: { default: 'missing.png' } }];

    const results = await service.scan();
    expect(electron.fileExists).toHaveBeenCalledWith('/throwaway/characters/a/missing.png');
    expect(results.some(r => r.message.includes('Portrait file not found'))).toBeTrue();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    expect(casts.loadCasts).not.toHaveBeenCalled();
    expect(characters.loadCharacters).not.toHaveBeenCalled();

    expect(await service.repair(castFinding())).toBeFalse();
    modal.confirm.and.resolveTo(true);
    expect(await service.repair(castFinding())).toBeTrue();
    expect(casts.removeOrphanedId).toHaveBeenCalledOnceWith('cast', 'Members', 'gone');

    expect(await service.repair(results.find(r => r.fix?.field === 'Edge:bad')!)).toBeTrue();
    expect(projects.updatePinboardById).toHaveBeenCalledOnceWith('board', { nodes, edges: [{ id: 'good', source: 'alive', target: 'alive' }] });

    casts.removeOrphanedId.calls.reset();
    modal.confirm.and.callFake(async () => { casts.readHealthSnapshot.and.resolveTo([]); return true; });
    expect(await service.repair(castFinding())).toBeFalse();
    modal.confirm.and.callFake(async () => { project = { ...project, path: '/other' }; return true; });
    await expectAsync(service.repair(castFinding())).toBeRejectedWithError(/project changed/i);
  });

  it('quotes deleted plan PoV lines, supports byte-exact Undo, and guards concurrent/later edits, project switch, and write errors', async () => {
    const original = '# Part\r\n## 01 - Start\r\n  PoV: gone Ghost  \r\nPoV: alive Alive\r\n## 02 - End\nPoV: gone Two';
    let disk = original;
    project.metadata.books = [{ id: 'book', name: 'Book', plan: { path: 'book.md' } }];
    characters.getReferenceCharactersSnapshot = () => [{ id: 'alive', name: 'Alive', relativePath: 'a.md', content: '', books: [] }];
    electron.readFile.and.callFake(async () => ({ success: true, content: disk }));
    electron.writeFileAtomic.and.callFake(async (_p: string, c: string) => { disk = c; return { success: true }; });
    const item = (await service.scan()).find(r => r.fix?.kind === 'plan')!;

    modal.confirm.and.resolveTo(false);
    expect(await service.repair(item)).toBeFalse();
    expect(modal.confirm.calls.mostRecent().args[0]).toContain('“  PoV: gone Ghost  ”');

    modal.confirm.and.callFake(async () => { disk = disk.replace('Ghost', 'Edited'); return true; });
    await expectAsync(service.repair(item)).toBeRejectedWithError(/file changed/i);

    disk = original;
    modal.confirm.and.resolveTo(true);
    electron.writeFileAtomic.and.resolveTo({ success: false, error: 'Denied' });
    await expectAsync(service.repair(item)).toBeRejectedWithError('Denied');
    expect(notifications.showUndo).not.toHaveBeenCalled();

    electron.writeFileAtomic.and.callFake(async (_p: string, c: string) => { disk = c; return { success: true }; });
    expect(await service.repair(item)).toBeTrue();
    expect(disk).toBe('# Part\r\n## 01 - Start\r\nPoV: alive Alive\r\n## 02 - End\n');
    const undo = notifications.showUndo.calls.mostRecent().args[1];
    await undo();
    expect(disk).toBe(original);

    // Undo guards: later edit, restore write error, project switch
    await service.repair(item);
    const undo2 = notifications.showUndo.calls.mostRecent().args[1];
    const repaired = disk;
    disk = repaired + 'extra';
    await undo2();
    expect(notifications.showError).toHaveBeenCalledWith(jasmine.stringContaining('changed'));
    disk = repaired;
    electron.writeFileAtomic.and.resolveTo({ success: false, error: 'Denied' });
    await undo2();
    expect(notifications.showError).toHaveBeenCalledWith(jasmine.stringContaining('Denied'));
    project = { ...project, path: '/other' };
    await undo2();
    expect(notifications.showError).toHaveBeenCalledWith(jasmine.stringContaining('project changed'));
  });
});
