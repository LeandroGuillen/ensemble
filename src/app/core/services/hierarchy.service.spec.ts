import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { Command, CommandPaletteService } from '../../shared/command-palette/command-palette.service';
import { HIERARCHIES_FILE } from '../constants/project.constants';
import { Project } from '../interfaces/project.interface';
import { HierarchyMembership, parseHierarchies, serializeHierarchies } from '../utils/hierarchy.utils';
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
const PROJECT: Project = {
  path: PROJECT_PATH,
  metadata: { projectName: 'Test', version: '1', categories: [], tags: [], books: [], settings: { defaultCategory: '' } },
};

describe('HierarchyService', () => {
  let service: HierarchyService;
  let electron: jasmine.SpyObj<ElectronService>;
  let router: jasmine.SpyObj<Router>;
  let project$: BehaviorSubject<Project | null>;
  let fileChanges: Subject<FileChangeEvent>;
  let disk: string | null;
  let writable: boolean;

  beforeEach(() => {
    localStorage.removeItem(SELECTION_KEY);
    disk = null;
    writable = true;
    project$ = new BehaviorSubject<Project | null>(PROJECT);
    fileChanges = new Subject<FileChangeEvent>();
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    electron = jasmine.createSpyObj('ElectronService', ['fileExists', 'readFile', 'writeFileAtomic', 'isWritable']);
    electron.fileExists.and.callFake(async () => disk !== null);
    electron.readFile.and.callFake(async () =>
      disk === null ? { success: false, error: 'ENOENT' } : { success: true, content: disk },
    );
    electron.writeFileAtomic.and.callFake(async (_path, content) => {
      if (!writable) return { success: false, error: 'EACCES: permission denied' };
      disk = content;
      return { success: true };
    });
    electron.isWritable.and.callFake(async () => writable);

    TestBed.configureTestingModule({
      providers: [
        HierarchyService,
        { provide: Router, useValue: router },
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: { currentProject$: project$ } },
        { provide: FileWatcherService, useValue: { fileChanges$: fileChanges.asObservable() } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error']) },
        {
          provide: CharacterService,
          useValue: {
            getCharactersSnapshot: () => [{ id: 'keeper', name: 'The Keeper' }],
            getLoreFiguresSnapshot: () => [{ id: 'sun', name: 'The Sun' }],
          },
        },
      ],
    });
    service = TestBed.inject(HierarchyService);
  });

  afterEach(() => localStorage.removeItem(SELECTION_KEY));

  function reopenProject(): Promise<void> {
    project$.next(null);
    expect(service.snapshot).toBeNull();
    project$.next(PROJECT);
    return service.load();
  }

  async function notifyFileChange(type: FileChangeEvent['type']): Promise<void> {
    fileChanges.next({ type, path: FILE_PATH, filename: HIERARCHIES_FILE });
    await service.load();
  }

  it('starts empty and editable without creating hierarchies.md', async () => {
    await service.load();
    expect(service.filePath()).toBe(FILE_PATH);
    expect(service.snapshot).toEqual({
      hierarchies: [], activeHierarchy: null, activeHierarchyId: null,
      readOnly: false, error: null, canUndo: false, canRedo: false,
    });
    expect(electron.isWritable).toHaveBeenCalledWith(FILE_PATH);
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });

  it('writes atomically and persists membership, tiers, nodes, links and notes across reopening', async () => {
    await service.load();
    const membership: HierarchyMembership = {
      collections: ['lore'], tags: ['deity'], categories: [], books: [], include: ['keeper'], exclude: [],
    };
    const tiers = [{ id: 'founders', name: 'Founders' }, { id: 'guardians', name: 'Guardians', color: '#123456' }];
    const entry = (await service.createHierarchy('  Pantheon  ', { membership, tiers }))!;
    expect(entry.name).toBe('Pantheon');
    expect(service.snapshot?.activeHierarchyId).toBe(entry.id);
    expect(electron.writeFileAtomic).toHaveBeenCalledOnceWith(FILE_PATH, jasmine.any(String));
    const hierarchy = {
      ...entry.hierarchy,
      nodes: [
        { characterId: 'sun', tierId: 'founders', order: 0, role: 'Progenitor', color: '#112233' },
        { characterId: 'keeper', tierId: 'guardians', order: 0 },
      ],
      links: [{ id: 'sun-keeper', from: 'sun', to: 'keeper', kind: 'hierarchy' as const, label: 'Appointed' }],
      notes: 'The founders chose one guardian.',
    };
    expect(await service.apply(hierarchy)).toBeTrue();
    expect(disk).toContain('name: The Sun');
    expect(disk).toContain('name: The Keeper');

    await reopenProject();
    expect(service.snapshot?.activeHierarchy).toEqual({ ...entry, hierarchy });
    expect(service.snapshot?.canUndo).toBeFalse();
  });

  it('renames in place, duplicates independently and allows deleting the final hierarchy', async () => {
    await service.load();
    const first = (await service.createHierarchy('Pantheon'))!;
    expect(await service.renameHierarchy(first.id, 'Divine Court')).toBeTrue();
    expect(service.snapshot?.activeHierarchy).toEqual({ ...first, name: 'Divine Court' });
    const copy = (await service.duplicateHierarchy(first.id))!;
    expect(copy.id).not.toBe(first.id);
    expect(copy.name).toMatch(/^Divine Court .*copy/);
    expect(copy.hierarchy).toEqual(first.hierarchy);
    expect(copy.hierarchy.tiers).not.toBe(first.hierarchy.tiers);
    expect(service.snapshot?.activeHierarchyId).toBe(copy.id);
    expect(await service.apply({ ...copy.hierarchy, notes: 'A copy with notes.' })).toBeTrue();
    expect(service.snapshot?.hierarchies[0].hierarchy.notes).toBe('');

    expect(await service.deleteHierarchy(copy.id)).toBeTrue();
    expect(service.snapshot?.activeHierarchyId).toBe(first.id);
    expect(await service.deleteHierarchy(first.id)).toBeTrue();
    expect(service.snapshot?.activeHierarchy).toBeNull();
    expect(service.snapshot?.activeHierarchyId).toBeNull();
    expect(parseHierarchies(disk!)).toEqual({ collection: { hierarchies: [] } });
  });

  it('validates trimmed names, case-insensitive uniqueness and length', async () => {
    await service.load();
    const first = (await service.createHierarchy('Pantheon'))!;
    const second = (await service.createHierarchy('Guild'))!;
    expect(await service.createHierarchy(' pANTHEON ')).toBeNull();
    expect(service.lastError).toContain('already exists');
    expect(await service.renameHierarchy(second.id, ' PANTHEON ')).toBeFalse();
    expect(await service.renameHierarchy(first.id, '   ')).toBeFalse();
    expect(service.lastError).toContain('120');
    expect(await service.createHierarchy('a'.repeat(121))).toBeNull();
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(2);
    expect(await service.renameHierarchy(first.id, 'pantheon')).toBeTrue();
    expect(service.lastError).toBeNull();
  });

  it('keeps selection per project without writing the file or adding an undo step', async () => {
    await service.load();
    const first = (await service.createHierarchy('Pantheon'))!;
    const second = (await service.createHierarchy('Guild'))!;
    await reopenProject();
    expect(service.snapshot?.activeHierarchyId).toBe(second.id);
    electron.writeFileAtomic.calls.reset();

    service.selectHierarchy(first.id);
    expect(service.snapshot?.activeHierarchyId).toBe(first.id);
    expect(service.snapshot?.canUndo).toBeFalse();
    await reopenProject();
    expect(service.snapshot?.activeHierarchyId).toBe(first.id);
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });

  it('keeps repeated copies of a maximum-length name unique and within the name limit', async () => {
    await service.load();
    const original = (await service.createHierarchy('a'.repeat(120)))!;
    const first = (await service.duplicateHierarchy(original.id))!;
    const second = (await service.duplicateHierarchy(original.id))!;
    expect(first.name.length).toBeLessThanOrEqual(120);
    expect(second.name.length).toBeLessThanOrEqual(120);
    expect(second.name).not.toBe(first.name);
    expect(second.id).not.toBe(first.id);
  });

  it('undoes and redoes data edits and deletion, writing each step', async () => {
    await service.load();
    const entry = (await service.createHierarchy('Pantheon'))!;
    expect(await service.apply({ ...entry.hierarchy, notes: 'Notes.' })).toBeTrue();
    expect(await service.deleteHierarchy(entry.id)).toBeTrue();
    expect(await service.undo()).toBeTrue();
    expect(service.snapshot?.activeHierarchyId).toBe(entry.id);
    expect(parseHierarchies(disk!).collection.hierarchies[0].hierarchy.notes).toBe('Notes.');
    expect(await service.undo()).toBeTrue();
    expect(service.snapshot?.activeHierarchy?.hierarchy.notes).toBe('');
    expect(service.snapshot?.canRedo).toBeTrue();
    expect(await service.redo()).toBeTrue();
    expect(service.snapshot?.activeHierarchy?.hierarchy.notes).toBe('Notes.');
    expect(await service.redo()).toBeTrue();
    expect(parseHierarchies(disk!).collection.hierarchies).toEqual([]);
    expect(service.snapshot?.canRedo).toBeFalse();
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(7);
  });

  it('serializes concurrent edits to the collection', async () => {
    await service.load();
    const [first, second] = await Promise.all([service.createHierarchy('Pantheon'), service.createHierarchy('Guild')]);
    expect(parseHierarchies(disk!).collection.hierarchies).toEqual([first!, second!]);
    expect(await service.undo()).toBeTrue();
    expect(service.snapshot?.hierarchies).toEqual([first!]);
  });

  it('blocks every edit once the project becomes read-only', async () => {
    await service.load();
    const entry = (await service.createHierarchy('Pantheon'))!;
    project$.next({ ...PROJECT, readOnly: true });
    expect(service.snapshot?.readOnly).toBeTrue();
    expect(await service.createHierarchy('Guild')).toBeNull();
    expect(await service.renameHierarchy(entry.id, 'Guild')).toBeFalse();
    expect(await service.duplicateHierarchy(entry.id)).toBeNull();
    expect(await service.deleteHierarchy(entry.id)).toBeFalse();
    expect(await service.apply({ ...entry.hierarchy, notes: 'Blocked' })).toBeFalse();
    expect(await service.undo()).toBeFalse();
    expect(await service.redo()).toBeFalse();
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(1);
  });

  it('blocks editing when the target file or its parent is not writable', async () => {
    writable = false;
    await service.load();
    expect(service.snapshot?.readOnly).toBeTrue();
    expect(await service.createHierarchy('Pantheon')).toBeNull();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });

  it('keeps the prior hierarchy and history when saving fails', async () => {
    await service.load();
    const entry = (await service.createHierarchy('Pantheon'))!;
    const previousDisk = disk;
    writable = false;
    expect(await service.apply({ ...entry.hierarchy, notes: 'Unsaved' })).toBeFalse();
    expect(service.lastError).toContain('EACCES');
    expect(service.snapshot?.activeHierarchy).toEqual(entry);
    expect(service.snapshot?.readOnly).toBeTrue();
    expect(service.snapshot?.canUndo).toBeTrue();
    expect(disk).toBe(previousDisk);
  });

  it('opens a corrupt file read-only and leaves its contents intact', async () => {
    disk = '---\nhierarchies: [\n---\n';
    const corrupt = disk;
    await service.load();
    expect(service.snapshot?.readOnly).toBeTrue();
    expect(service.snapshot?.error).toBeTruthy();
    expect(await service.createHierarchy('Pantheon')).toBeNull();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    expect(disk).toBe(corrupt);
  });

  it('keeps undo history on its own watcher echo and reloads external edits and deletion', async () => {
    await service.load();
    const entry = (await service.createHierarchy('Pantheon'))!;
    await notifyFileChange('add');
    expect(service.snapshot?.canUndo).toBeTrue();

    disk = serializeHierarchies({ hierarchies: [{ ...entry, name: 'Divine Court' }] });
    await notifyFileChange('change');
    expect(service.snapshot?.activeHierarchy?.name).toBe('Divine Court');
    expect(service.snapshot?.canUndo).toBeFalse();

    disk = null;
    await notifyFileChange('unlink');
    expect(service.snapshot?.hierarchies).toEqual([]);
    expect(service.snapshot?.activeHierarchy).toBeNull();
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(1);
  });

  it('publishes the page and saved hierarchies as navigation commands while active', async () => {
    const palette = TestBed.inject(CommandPaletteService);
    const commands = TestBed.inject(HierarchyCommandService);
    let entries: Command[] = [];
    const subscription = palette.commands$.subscribe((value) => entries = value);
    commands.activate();
    expect(entries.map((entry) => entry.id)).toEqual(['view-hierarchies']);
    entries[0].action();
    expect(router.navigate).toHaveBeenCalledWith(['/hierarchies']);

    await service.load();
    const hierarchy = (await service.createHierarchy('Pantheon'))!;
    const openHierarchy = entries.find((entry) => entry.id === `hierarchy-${hierarchy.id}`)!;
    expect(openHierarchy.label).toBe('Pantheon');
    openHierarchy.action();
    expect(router.navigate).toHaveBeenCalledWith(['/hierarchies'], { queryParams: { id: hierarchy.id } });
    expect(await service.deleteHierarchy(hierarchy.id)).toBeTrue();
    expect(entries.map((entry) => entry.id)).toEqual(['view-hierarchies']);

    commands.deactivate();
    expect(entries).toEqual([]);
    subscription.unsubscribe();
  });
});
