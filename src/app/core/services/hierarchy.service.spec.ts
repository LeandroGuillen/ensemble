import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { Command, CommandPaletteService } from '../../shared/command-palette/command-palette.service';
import { HIERARCHIES_FILE } from '../constants/project.constants';
import { Project } from '../interfaces/project.interface';
import { serializeHierarchies } from '../utils/hierarchy.utils';
import { CharacterService } from './character.service';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { HierarchyCommandService } from './hierarchy-command.service';
import { HierarchyService } from './hierarchy.service';
import { LoggingService } from './logging.service';
import { ProjectService } from './project.service';

const PROJECT_PATH = '/hierarchy-service-test';
const FILE_PATH = `${PROJECT_PATH}/${HIERARCHIES_FILE}`;
const SELECTION_KEY = `ensemble:active-hierarchy:${PROJECT_PATH}`;
const PROJECT: Project = { path: PROJECT_PATH, metadata: { projectName: 'Test', version: '1', categories: [], tags: [], books: [], settings: { defaultCategory: '' } } };

describe('HierarchyService & HierarchyCommandService', () => {
  let service: HierarchyService;
  let electron: jasmine.SpyObj<ElectronService>;
  let router: jasmine.SpyObj<Router>;
  let project$: BehaviorSubject<Project | null>;
  let fileChanges: Subject<FileChangeEvent>;
  let disk: string | null;
  let writable: boolean;

  beforeEach(() => {
    localStorage.removeItem(SELECTION_KEY);
    disk = null; writable = true;
    project$ = new BehaviorSubject<Project | null>(PROJECT);
    fileChanges = new Subject<FileChangeEvent>();
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    electron = jasmine.createSpyObj('ElectronService', ['fileExists', 'readFile', 'writeFileAtomic', 'isWritable']);
    electron.fileExists.and.callFake(async () => disk !== null);
    electron.readFile.and.callFake(async () => disk === null ? { success: false, error: 'ENOENT' } : { success: true, content: disk });
    electron.writeFileAtomic.and.callFake(async (_p, c) => writable ? ((disk = c), { success: true }) : { success: false, error: 'EACCES' });
    electron.isWritable.and.callFake(async () => writable);

    TestBed.configureTestingModule({ providers: [
      HierarchyService,
      { provide: Router, useValue: router },
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: { currentProject$: project$ } },
      { provide: FileWatcherService, useValue: { fileChanges$: fileChanges.asObservable() } },
      { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error']) },
      { provide: CharacterService, useValue: { getCharactersSnapshot: () => [{ id: 'keeper', name: 'The Keeper' }], getLoreFiguresSnapshot: () => [{ id: 'sun', name: 'The Sun' }] } },
    ] });
    service = TestBed.inject(HierarchyService);
  });

  afterEach(() => localStorage.removeItem(SELECTION_KEY));
  const reopen = () => { project$.next(null); project$.next(PROJECT); return service.load(); };
  const notify = async (type: FileChangeEvent['type']) => { fileChanges.next({ type, path: FILE_PATH, filename: HIERARCHIES_FILE }); await service.load(); };

  it('persists CRUD, concurrent edits, selection, and undo/redo across project reopen', async () => {
    await service.load();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    const [first, second] = await Promise.all([
      service.createHierarchy('  Pantheon  ', { tiers: [{ id: 'f', name: 'Founders' }] }),
      service.createHierarchy('Guild'),
    ]);
    expect(first!.name).toBe('Pantheon');
    expect(await service.createHierarchy(' pantheon ')).toBeNull();
    expect(await service.renameHierarchy(first!.id, 'Divine Court')).toBeTrue();
    const copy = (await service.duplicateHierarchy(first!.id))!;
    expect(copy.hierarchy.tiers).not.toBe(first!.hierarchy.tiers);

    electron.writeFileAtomic.calls.reset();
    service.selectHierarchy(first!.id);
    await reopen();
    expect(service.snapshot?.activeHierarchyId).toBe(first!.id);
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    expect(await service.apply({ ...service.snapshot!.activeHierarchy!.hierarchy, notes: 'Edited' })).toBeTrue();
    expect(await service.deleteHierarchy(second!.id)).toBeTrue();
    expect(await service.undo()).toBeTrue();
    expect(service.snapshot?.hierarchies.length).toBe(3);
    expect(await service.undo()).toBeTrue();
    expect(service.snapshot?.activeHierarchy?.hierarchy.notes).toBe('');
    expect(await service.redo()).toBeTrue();
    expect(await service.redo()).toBeTrue();
    expect(service.snapshot?.canRedo).toBeFalse();
  });

  it('guards read-only/unwritable/corrupt files, handles watcher echoes/external edits, and publishes palette commands', async () => {
    const palette = TestBed.inject(CommandPaletteService);
    const commands = TestBed.inject(HierarchyCommandService);
    let entries: Command[] = [];
    const sub = palette.commands$.subscribe(v => (entries = v));
    commands.activate();

    await service.load();
    const entry = (await service.createHierarchy('Pantheon'))!;
    entries.find(e => e.id === `hierarchy-${entry.id}`)!.action();
    expect(router.navigate).toHaveBeenCalledWith(['/hierarchies'], { queryParams: { id: entry.id } });

    await notify('add');
    expect(service.snapshot?.canUndo).toBeTrue();
    disk = serializeHierarchies({ hierarchies: [{ ...entry, name: 'External' }] });
    await notify('change');
    expect(service.snapshot?.activeHierarchy?.name).toBe('External');
    expect(service.snapshot?.canUndo).toBeFalse();

    // Failed write rolls back & marks read-only; project readOnly blocks all mutations
    writable = false;
    expect(await service.apply({ ...entry.hierarchy, notes: 'Fail' })).toBeFalse();
    expect(service.snapshot?.readOnly).toBeTrue();
    writable = true;
    await reopen();
    project$.next({ ...PROJECT, readOnly: true });
    expect(await service.createHierarchy('Blocked')).toBeNull();
    expect(await service.deleteHierarchy(entry.id)).toBeFalse();

    // Corrupt file opens read-only intact; unlink empties
    disk = '---\nhierarchies: [\n---\n';
    await reopen();
    expect(service.snapshot?.readOnly).toBeTrue();
    expect(service.snapshot?.error).toBeTruthy();
    disk = null;
    await notify('unlink');
    expect(service.snapshot?.hierarchies).toEqual([]);

    commands.deactivate();
    expect(entries).toEqual([]);
    sub.unsubscribe();
  });
});
