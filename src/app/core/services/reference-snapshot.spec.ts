import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { PromptService } from './prompt.service';
import { CharacterService } from './character.service';
import { LocationService } from './location.service';
import { HouseService } from './house.service';
import { PlotBoardService } from './plot-board.service';
import { CastService } from './cast.service';
import { MetadataService } from './metadata.service';
import { PinboardService } from './pinboard.service';
import { ProjectService } from './project.service';
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { UndoDeleteEntry, UndoDeleteService } from './undo-delete.service';
import { CastEditorSessionService } from './cast-editor-session.service';
import { Project } from '../interfaces/project.interface';
import { Character } from '../interfaces/character.interface';
import { Location } from '../interfaces/location.interface';
import { parsePromptFile } from '../utils/prompt-file.utils';
import { buildCharacterDeleteMessage } from '../../features/character-detail/character-delete-message.utils';

/**
 * Real-DI integration & snapshot specs for cross-entity delete cleanup and Undo restore
 * across Houses, Casts, Book PoVs, Pinboards, Plot Boards, and Prompt links.
 */
describe('Reference cleanup, snapshots and restore (Real DI)', () => {
  const PROJECT = '/test/project';
  const PROMPTS = `${PROJECT}/prompts`;
  const MARA_PROMPT = `${PROMPTS}/characters/Mara Vell.md`;
  const HARBOR_PROMPT = `${PROMPTS}/places/Grey Harbor.md`;
  const DRAFT_PROMPT = `${PROMPTS}/characters/Sketch.md`;

  let disk: Map<string, string>;
  let folders: Set<string>;
  let project$: BehaviorSubject<Project | null>;
  let metadataOnDisk: any;
  let electron: jasmine.SpyObj<ElectronService>;
  let notifications: jasmine.SpyObj<NotificationService>;
  let undoDelete: jasmine.SpyObj<UndoDeleteService>;
  let projectService: any;

  let cleanup: ReferenceCleanupService;
  let characterService: CharacterService;
  let locationService: LocationService;
  let promptService: PromptService;
  let houseService: HouseService;
  let castService: CastService;
  let metadataService: MetadataService;
  let plotBoardService: PlotBoardService;
  let pinboardService: PinboardService;

  const mkChar = (over: Partial<Character> = {}): Character => ({
    id: 'char-1',
    name: 'Mara Vell',
    category: 'main',
    tags: [],
    books: [],
    prompts: [],
    content: '',
    created: new Date(),
    modified: new Date(),
    relativePath: 'char-1/char-1.md',
    filePath: `${PROJECT}/characters/char-1/char-1.md`,
    ...over,
  });

  const promptLinks = (path: string) => {
    const data = parsePromptFile(disk.get(path)!);
    return { characters: data.characters, locations: data.locations };
  };

  const lastUndo = (): UndoDeleteEntry => undoDelete.register.calls.mostRecent().args[1];

  function seedCast(characterIds: string[]) {
    const castsFolder = `${PROJECT}/casts`;
    const castFolder = `${castsFolder}/main`;
    folders.add(castsFolder);
    folders.add(castFolder);
    const entry = { id: 'cast-1', name: 'Main Cast', characterIds };
    const jsonPath = `${castsFolder}/casts.json`;
    disk.set(jsonPath, JSON.stringify({ version: 1, casts: [entry] }, null, 2));
    (castService as any).castsSubject.next([{ ...entry, folderPath: castFolder }]);
    (castService as any).hasLoadedForCurrentProject = true;
    (castService as any).currentProjectPath = PROJECT;
    spyOn(castService as any, 'loadCasts').and.resolveTo();
    return jsonPath;
  }

  beforeEach(() => {
    disk = new Map([
      [MARA_PROMPT, '---\ncharacters:\n  - char-1\n---\n```prompt\n1woman, grey cloak\n```\n'],
      [HARBOR_PROMPT, '---\ncharacters:\n  - char-2\n  - char-1\nlocations:\n  - grey-harbor\n  - lighthouse\n---\nfog\n'],
      [DRAFT_PROMPT, '---\ncharacters:\n  - sketch\n---\nrough idea\n'],
    ]);
    folders = new Set([PROMPTS]);

    const project: Project = {
      path: PROJECT,
      metadata: {
        projectName: 'Test',
        version: '1.0.0',
        categories: [{ id: 'main', name: 'Main', color: '#f00' }],
        tags: [],
        casts: [],
        books: [{ id: 'n26', name: 'Book 26', color: '#0f0', povCharacterIds: ['keep', 'char-1', 'after'] }],
        settings: { defaultCategory: 'main' },
        pinboards: [{
          id: 'pb-1',
          name: 'Main Board',
          nodes: [
            { id: 'char-1', name: 'Mara Vell', position: { x: 10, y: 20 } },
            { id: 'char-2', name: 'Ben', position: { x: 30, y: 40 } },
          ],
          edges: [{ id: 'e1', source: 'char-1', target: 'char-2', type: 'relationship', label: 'knows', color: '#000' }],
        }],
      },
    };
    metadataOnDisk = structuredClone(project.metadata);
    project$ = new BehaviorSubject<Project | null>(project);

    electron = jasmine.createSpyObj('ElectronService', [
      'isElectron', 'fileExists', 'createDirectory', 'readDirectoryRecursive', 'readDirectoryFiles',
      'readFile', 'writeFileAtomic', 'deleteFile', 'deleteDirectoryRecursive', 'stageForTrash',
      'restoreFromTrash', 'getFileStats', 'getImageAsDataUrl',
    ]);
    electron.isElectron.and.returnValue(true);
    electron.fileExists.and.callFake(async (p: string) => disk.has(p) || folders.has(p));
    electron.createDirectory.and.callFake(async (p: string) => { folders.add(p); return { success: true }; });
    electron.readDirectoryRecursive.and.callFake(async (root: string, pattern?: string) => {
      const suffixes = pattern === '*.{pinboard,plotboard}.md' ? ['.pinboard.md', '.plotboard.md']
        : [pattern?.startsWith('*') ? pattern.slice(1) : '.md'];
      return {
        success: true,
        files: [...disk.keys()]
          .filter(f => f.startsWith(`${root}/`) && suffixes.some(suffix => f.endsWith(suffix)))
          .map(absolutePath => ({ absolutePath, relativePath: absolutePath.slice(root.length + 1) })),
      };
    });
    electron.readDirectoryFiles.and.resolveTo({ success: true, files: [], directories: [] });
    electron.readFile.and.callFake(async (p: string) =>
      disk.has(p) ? { success: true, content: disk.get(p)! } : { success: false, error: 'Missing file' }
    );
    electron.writeFileAtomic.and.callFake(async (p: string, raw: string) => { disk.set(p, raw); return { success: true }; });
    electron.deleteFile.and.callFake(async (p: string) => { disk.delete(p); return { success: true }; });
    electron.deleteDirectoryRecursive.and.resolveTo({ success: true });
    electron.stageForTrash.and.callFake(async (_p: string, target: string) => {
      disk.delete(target);
      folders.delete(target);
      for (const k of [...disk.keys()]) if (k.startsWith(`${target}/`)) disk.delete(k);
      return { success: true, token: 'tok', expiresAt: Date.now() + 15000 };
    });
    electron.restoreFromTrash.and.resolveTo({ success: true } as any);
    electron.getFileStats.and.resolveTo({ success: true, stats: { mtime: new Date(), ctime: new Date() } });
    electron.getImageAsDataUrl.and.resolveTo(null);

    notifications = jasmine.createSpyObj('NotificationService', ['showSuccess', 'showError', 'showWarning', 'showUndo', 'dismiss']);
    undoDelete = jasmine.createSpyObj('UndoDeleteService', ['register', 'dismissAll']);

    projectService = {
      currentProject$: project$,
      getCurrentProject: () => project$.value,
      getCurrentPinboard: () => project$.value?.metadata.pinboards?.[0] || null,
      getPinboards: () => project$.value?.metadata.pinboards || [],
      getCastsFolderPath: () => `${PROJECT}/casts`,
      getCharactersFolderPath: () => `${PROJECT}/characters`,
      getLocationsFolderPath: () => `${PROJECT}/locations`,
      getHousesFolder: () => 'houses',
      getHousesFolderPath: () => `${PROJECT}/houses`,
      getPromptsFolderPath: () => PROMPTS,
      getDefaultCharacterStyle: () => 'default',
      getCharacterStyles: () => [{ id: 'default', name: 'Default' }],
      remapCharacterIds: jasmine.createSpy('remapCharacterIds').and.resolveTo(false),
      updateProject: jasmine.createSpy('updateProject').and.resolveTo(),
      updateMetadata: jasmine.createSpy('updateMetadata').and.callFake(async (updates: any) => {
        const cur = project$.value!;
        cur.metadata = { ...cur.metadata, ...updates };
        metadataOnDisk = structuredClone(cur.metadata);
        project$.next({ ...cur });
      }),
      updatePinboardById: jasmine.createSpy('updatePinboardById').and.callFake(async (id: string, data: { nodes: any[]; edges: any[] }) => {
        const cur = project$.value!;
        cur.metadata.pinboards = (cur.metadata.pinboards || []).map(b => b.id === id ? { ...b, nodes: data.nodes, edges: data.edges } : b);
        project$.next({ ...cur });
      }),
      restorePinboard: jasmine.createSpy('restorePinboard').and.resolveTo(),
    };

    TestBed.configureTestingModule({
      providers: [
        ReferenceCleanupService, PromptService, CharacterService, LocationService,
        HouseService, PlotBoardService, CastService, MetadataService, PinboardService,
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: projectService },
        { provide: FileWatcherService, useValue: { fileChanges$: new Subject() } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'warn', 'error']) },
        { provide: NotificationService, useValue: notifications },
        { provide: UndoDeleteService, useValue: undoDelete },
        { provide: CastEditorSessionService, useValue: { changes$: new BehaviorSubject(null) } },
      ],
    });

    cleanup = TestBed.inject(ReferenceCleanupService);
    characterService = TestBed.inject(CharacterService);
    locationService = TestBed.inject(LocationService);
    promptService = TestBed.inject(PromptService);
    houseService = TestBed.inject(HouseService);
    castService = TestBed.inject(CastService);
    metadataService = TestBed.inject(MetadataService);
    plotBoardService = TestBed.inject(PlotBoardService);
    pinboardService = TestBed.inject(PinboardService);

    (metadataService as any).metadataSubject.next(structuredClone(project.metadata));
    (characterService as any).charactersSubject.next([
      mkChar(),
      mkChar({ id: 'char-2', name: 'Ben', relativePath: 'char-2/char-2.md', filePath: `${PROJECT}/characters/char-2/char-2.md` }),
    ]);
    (characterService as any).draftsSubject.next([
      mkChar({
        id: 'sketch', name: 'Sketch', category: '', draft: true,
        relativePath: '@drafts/sketch/sketch.md', filePath: `${PROJECT}/characters/@drafts/sketch/sketch.md`,
      }),
    ]);
    (locationService as any).locationsSubject.next([{
      id: 'grey-harbor', name: 'Grey Harbor', books: [], content: '',
      created: new Date(), modified: new Date(),
      relativePath: '_grey-harbor.md', filePath: `${PROJECT}/locations/_grey-harbor.md`,
    } as Location]);
  });

  it('wires the real DI graph without NG0200 and counts references for delete dialogs', async () => {
    expect(characterService && pinboardService && cleanup && promptService).toBeTruthy();

    const charCounts = await characterService.countCharacterReferences('char-1');
    expect(charCounts.pinboards.map(p => p.name)).toEqual(['Main Board']);
    expect(charCounts.prompts.length).toBe(2);

    const charMsg = await buildCharacterDeleteMessage('Mara Vell', 'char-1', false, { characterService, logger: { error: () => {} } });
    expect(charMsg).toContain('• 2 prompts: Mara Vell, Grey Harbor');

    const draftMsg = await buildCharacterDeleteMessage('Sketch', 'sketch', true, { characterService, logger: { error: () => {} } });
    expect(draftMsg).toContain('This draft will be removed from:\n• 1 prompt: Sketch');

    expect(await locationService.countLocationReferences('grey-harbor')).toEqual({
      prompts: [{ id: 'places/Grey Harbor.md', name: 'Grey Harbor' }],
    });
  });

  it('character delete stages to trash, snapshots all 6 reference kinds, and Undo restores them exactly', async () => {
    const houseA = await houseService.createHouse({
      name: 'House Stark', motto: 'Winter', colors: ['#ffffff'], characterIds: ['char-1', 'char-2'],
      leadership: [
        { id: 'reign-solo', characterIds: ['char-1'], period: 'Y1', books: [], notes: '' },
        { id: 'reign-shared', characterIds: ['char-1', 'char-2'], period: 'Y2', books: [], notes: '' },
      ],
      currentLeadershipId: 'reign-solo', content: 'body',
    });
    const houseB = await houseService.createHouse({
      name: 'House Tully', motto: '', colors: [], characterIds: ['char-1'], leadership: [], content: '',
    });
    const houseABefore = structuredClone(houseService.getById(houseA.id)!);
    const castsJsonPath = seedCast(['x', 'char-1', 'y']);
    const castsJsonBefore = disk.get(castsJsonPath)!;
    const plotPath = `${PROJECT}/arc.plotboard.md`;
    const plotBefore = plotBoardService.generateFile(plotBoardService.parseFile(
      '---\nthreads:\n  - id: t1\n    name: Thread One\n    characters:\n      - keep\n      - char-1\n      - after\n---\n'
    ));
    disk.set(plotPath, plotBefore);
    const pinBefore = structuredClone(project$.value!.metadata.pinboards![0]);
    const booksBefore = structuredClone((metadataService as any).metadataSubject.value.books);
    const promptBefore = { mara: promptLinks(MARA_PROMPT), harbor: promptLinks(HARBOR_PROMPT) };

    await characterService.deleteCharacter('char-1');

    // Staged to trash (never permanently deleted).
    expect(electron.stageForTrash).toHaveBeenCalled();
    expect(electron.deleteFile).not.toHaveBeenCalled();
    expect(electron.deleteDirectoryRecursive).not.toHaveBeenCalled();

    // Typed snapshot captures indexes and pruned reigns across every store.
    const entry = lastUndo();
    const snap = entry.referenceSnapshot as any;
    expect(snap.houses.removals.length).toBe(2);
    const starkSnap = snap.houses.removals.find((r: any) => r.houseId === houseA.id);
    expect(starkSnap.prunedReigns.map((r: any) => r.id)).toEqual(['reign-solo']);
    expect(starkSnap.currentLeadershipId).toBe('reign-solo');
    expect(snap.houses.removals.find((r: any) => r.houseId === houseB.id).characterIds).toEqual(['char-1']);
    expect(snap.pinboards.removals[0].nodeIndexes).toEqual([0]);
    expect(snap.pinboards.removals[0].edgeIndexes).toEqual([0]);
    expect(snap.casts.removals).toEqual([{ castId: 'cast-1', castName: 'Main Cast', index: 1 }]);
    expect(snap.bookPovs.removals).toEqual([{ bookId: 'n26', bookName: 'Book 26', index: 1 }]);
    expect(snap.plotThreads.removals).toEqual([{ boardPath: 'arc.plotboard.md', threadId: 't1', threadName: 'Thread One', index: 1 }]);

    // Cleaned state before Undo.
    expect(projectService.getPinboards()[0].nodes.map((n: any) => n.id)).toEqual(['char-2']);
    expect(projectService.getPinboards()[0].edges).toEqual([]);
    expect(promptLinks(MARA_PROMPT).characters).toEqual([]);
    expect(promptLinks(HARBOR_PROMPT)).toEqual({ characters: ['char-2'], locations: ['grey-harbor', 'lighthouse'] });
    expect(promptService.promptsForCharacter('char-1')).toEqual([]);

    // Undo restores every store to pre-delete content.
    const result = await entry.restoreReferences(snap);
    expect(result.skipped).toEqual([]);
    expect(result.restored).toBeGreaterThan(0);

    const starkAfter = houseService.getById(houseA.id)!;
    expect(starkAfter.characterIds).toEqual(houseABefore.characterIds);
    expect(starkAfter.leadership).toEqual(houseABefore.leadership);
    expect(starkAfter.currentLeadershipId).toBe('reign-solo');
    expect(houseService.getById(houseB.id)!.characterIds).toEqual(['char-1']);
    expect(projectService.getPinboards()[0]).toEqual(pinBefore);
    expect(disk.get(plotPath)).toBe(plotBefore);
    expect(disk.get(castsJsonPath)).toBe(castsJsonBefore);
    expect((metadataService as any).metadataSubject.value.books).toEqual(booksBefore);
    expect(promptLinks(MARA_PROMPT)).toEqual(promptBefore.mara);
    expect(promptLinks(HARBOR_PROMPT)).toEqual(promptBefore.harbor);
    expect(promptService.promptsForCharacter('char-1').map(f => f.relativePath)).toEqual([
      'characters/Mara Vell.md', 'places/Grey Harbor.md',
    ]);
  });

  it('draft and location deletes unlink prompts (and location seats), and Undo restores them', async () => {
    const house = await houseService.createHouse({
      name: 'House Seat', motto: '', colors: [], seatId: 'grey-harbor', characterIds: [], leadership: [], content: '',
    });

    await characterService.deleteCharacter('sketch');
    expect(promptLinks(DRAFT_PROMPT).characters).toEqual([]);
    await lastUndo().restoreReferences(lastUndo().referenceSnapshot);
    expect(promptLinks(DRAFT_PROMPT).characters).toEqual(['sketch']);

    const harborBefore = promptLinks(HARBOR_PROMPT);
    await locationService.deleteLocation('grey-harbor');
    expect(promptLinks(HARBOR_PROMPT)).toEqual({ characters: ['char-2', 'char-1'], locations: ['lighthouse'] });
    expect(houseService.getById(house.id)!.seatId).toBeUndefined();
    const locEntry = lastUndo();
    expect((locEntry.referenceSnapshot as any).seats).toEqual([
      { houseId: house.id, houseName: 'House Seat', seatId: 'grey-harbor' },
    ]);

    const res = await locEntry.restoreReferences(locEntry.referenceSnapshot);
    expect(res.skipped).toEqual([]);
    expect(promptLinks(HARBOR_PROMPT)).toEqual(harborBefore);
    expect(houseService.getById(house.id)!.seatId).toBe('grey-harbor');
  });

  it('restore reports skipped targets (deleted House or failed plot write) and still restores the rest', async () => {
    const house = await houseService.createHouse({
      name: 'House Keep', motto: '', colors: [], characterIds: ['char-1'], leadership: [], content: '',
    });
    seedCast(['char-1']);
    const plotPath = `${PROJECT}/arc.plotboard.md`;
    disk.set(plotPath, plotBoardService.generateFile(plotBoardService.parseFile(
      '---\nthreads:\n  - id: t1\n    name: Thread One\n    characters:\n      - char-1\n---\n'
    )));

    const snap = await cleanup.removeCharacterReferences('char-1');
    await houseService.deleteHouse(house.id, houseService.getById(house.id)!.raw);

    // Also fail the plot board write to verify plot restore reports a skip instead of a false restored count.
    electron.writeFileAtomic.and.callFake(async (p: string, raw: string) => {
      if (p === plotPath) return { success: false, error: 'disk full' };
      disk.set(p, raw);
      return { success: true };
    });

    const restore = await cleanup.restoreCharacterReferences(snap);
    expect(restore.skipped).toEqual([
      { kind: 'house', id: house.id, label: 'House Keep' },
      { kind: 'plot-thread', id: 'arc.plotboard.md#t1', label: 'Thread One' },
    ]);
    expect((castService as any).castsSubject.value[0].characterIds).toContain('char-1');
    expect((metadataService as any).metadataSubject.value.books[0].povCharacterIds).toContain('char-1');
    expect(projectService.getPinboards()[0].nodes.some((n: any) => n.id === 'char-1')).toBeTrue();
  });

  it('House restore never revives a later-deleted peer, preserves concurrent edits, and keeps a newer seatId', async () => {
    const shared = await houseService.createHouse({
      name: 'House Shared', motto: '', colors: [], characterIds: ['char-1', 'char-2'],
      leadership: [{ id: 'r1', characterIds: ['char-1', 'char-2'], period: 'Y1', books: [], notes: '' }],
      currentLeadershipId: 'r1', content: '',
    });
    const snap1 = await houseService.removeCharacterFromHouses('char-1');
    await houseService.removeCharacterFromHouses('char-2');
    await houseService.restoreCharacterToHouses(snap1);
    const afterPeer = houseService.getById(shared.id)!;
    expect(afterPeer.characterIds).toEqual(['char-1']);
    expect(afterPeer.leadership).toEqual([jasmine.objectContaining({ id: 'r1', characterIds: ['char-1'] })]);
    expect(afterPeer.currentLeadershipId).toBe('r1');

    // Concurrent membership edit + newer seatId during Undo window.
    const edited = await houseService.createHouse({
      name: 'House Edit', motto: '', colors: [], seatId: 'loc-old', characterIds: ['char-1', 'char-2'],
      leadership: [], content: '',
    });
    const charSnap = await houseService.removeCharacterFromHouses('char-1');
    const seatSnap = await houseService.clearLocationReferences('loc-old');
    const live = houseService.getById(edited.id)!;
    await houseService.updateHouse(live.id, { ...live, seatId: 'loc-new', characterIds: ['char-9'] }, live.raw);

    await houseService.restoreCharacterToHouses(charSnap);
    await houseService.restoreLocationReferences(seatSnap);
    expect(houseService.getById(edited.id)!.characterIds).toEqual(['char-1', 'char-9']);
    expect(houseService.getById(edited.id)!.seatId).toBe('loc-new');
  });

  it('cancels character, draft, or location delete and rolls back every prompt link when a prompt cannot be written', async () => {
    const failWritesTo = (path: string) =>
      electron.writeFileAtomic.and.callFake(async (p: string, content: string) =>
        p === path ? { success: false, error: 'EACCES' } : (disk.set(p, content), { success: true })
      );

    // Character: Mara Vell.md unlinks first, then Grey Harbor.md fails -> both restored.
    const before = { mara: promptLinks(MARA_PROMPT), harbor: promptLinks(HARBOR_PROMPT) };
    failWritesTo(HARBOR_PROMPT);
    await expectAsync(characterService.deleteCharacter('char-1')).toBeRejected();
    expect(electron.restoreFromTrash).toHaveBeenCalledWith('tok');
    expect(undoDelete.register).not.toHaveBeenCalled();
    expect(characterService.getCharacterById('char-1')?.name).toBe('Mara Vell');
    expect(promptLinks(MARA_PROMPT)).toEqual(before.mara);
    expect(promptLinks(HARBOR_PROMPT)).toEqual(before.harbor);
    expect(notifications.showError).toHaveBeenCalledWith(
      jasmine.stringMatching(/Couldn't delete "Mara Vell".*prompt "Grey Harbor".*Nothing was changed/)
    );

    // Draft: fails and stays intact.
    failWritesTo(DRAFT_PROMPT);
    await expectAsync(characterService.deleteCharacter('sketch')).toBeRejected();
    expect(characterService.getDraftById('sketch')).toBeTruthy();
    expect(promptLinks(DRAFT_PROMPT).characters).toEqual(['sketch']);

    // Location: fails and stays intact.
    failWritesTo(HARBOR_PROMPT);
    await expectAsync(locationService.deleteLocation('grey-harbor')).toBeRejected();
    expect(locationService.getLocationById('grey-harbor')?.name).toBe('Grey Harbor');
    expect(promptLinks(HARBOR_PROMPT)).toEqual(before.harbor);
    expect(notifications.showError).toHaveBeenCalledWith(
      jasmine.stringMatching(/Couldn't delete "Grey Harbor".*Nothing was changed/)
    );
  });

  describe('uncleanable prompt links record deletedRecordNames', () => {
    it('stores the deleted name when a prompt file or prompts folder is unreadable (character and location)', async () => {
      const secret = `${PROMPTS}/characters/Secret.md`;
      const docks = `${PROMPTS}/places/Docks.md`;
      disk.set(secret, '---\ncharacters:\n  - char-1\n---\nhidden\n');
      disk.set(docks, '---\nlocations:\n  - grey-harbor\n---\nnight\n');
      electron.readFile.and.callFake(async (p: string) =>
        p === secret || p === docks
          ? { success: false, error: 'EACCES' }
          : disk.has(p) ? { success: true, content: disk.get(p)! } : { success: false, error: 'missing' }
      );

      await characterService.deleteCharacter('char-1');
      await locationService.deleteLocation('grey-harbor');
      expect(undoDelete.register).toHaveBeenCalledTimes(2);
      expect(promptLinks(secret).characters).toEqual(['char-1']);

      // Later readable again -> still resolves to the saved deleted names.
      electron.readFile.and.callFake(async (p: string) =>
        disk.has(p) ? { success: true, content: disk.get(p)! } : { success: false, error: 'missing' }
      );
      await promptService.forceReload();
      expect(promptService.deletedName('characters', 'char-1')).toBe('Mara Vell');
      expect(promptService.deletedName('locations', 'grey-harbor')).toBe('Grey Harbor');
      expect(metadataOnDisk.deletedRecordNames).toEqual({
        characters: { 'char-1': 'Mara Vell' },
        locations: { 'grey-harbor': 'Grey Harbor' },
      });

      // Unreadable prompts folder also records the name.
      electron.readDirectoryRecursive.and.resolveTo({ success: false, error: 'EACCES' } as any);
      await promptService.forceReload();
      await characterService.deleteCharacter('char-2');
      expect(promptService.deletedName('characters', 'char-2')).toBe('Ben');
    });

    it('records the deleted name when unlink rollback and restoreFromTrash both fail', async () => {
      let marasWrites = 0;
      electron.writeFileAtomic.and.callFake(async (p: string, content: string) =>
        p === HARBOR_PROMPT || (p === MARA_PROMPT && ++marasWrites > 1)
          ? { success: false, error: 'EACCES' }
          : (disk.set(p, content), { success: true })
      );
      electron.restoreFromTrash.and.resolveTo({ success: false, error: 'EBUSY' } as any);

      await expectAsync(characterService.deleteCharacter('char-1')).toBeRejected();
      expect(undoDelete.register).toHaveBeenCalled();
      expect(promptService.deletedName('characters', 'char-1')).toBe('Mara Vell');
      expect(metadataOnDisk.deletedRecordNames.characters['char-1']).toBe('Mara Vell');
    });

    it('cancels before staging if saving the name fails, skips writes for unlinked records, and prunes stale names', async () => {
      // Save failure aborts before staging.
      projectService.updateMetadata.and.rejectWith(new Error('Save metadata failed: EACCES'));
      await expectAsync(characterService.deleteCharacter('char-1')).toBeRejected();
      expect(electron.stageForTrash).not.toHaveBeenCalled();
      expect(undoDelete.register).not.toHaveBeenCalled();
      expect(notifications.showError).toHaveBeenCalledWith(
        jasmine.stringMatching(/Couldn't delete "Mara Vell".*Nothing was changed/)
      );

      // Restore normal metadata saving.
      projectService.updateMetadata.and.callFake(async (updates: any) => {
        const cur = project$.value!;
        cur.metadata = { ...cur.metadata, ...updates };
        metadataOnDisk = structuredClone(cur.metadata);
        project$.next({ ...cur });
      });

      // Deleting Ben stores his name; deleting an unlinked character skips updateMetadata; deleting Mara prunes Ben.
      await characterService.deleteCharacter('char-2');
      expect(metadataOnDisk.deletedRecordNames.characters).toEqual({ 'char-2': 'Ben' });

      projectService.updateMetadata.calls.reset();
      (characterService as any).charactersSubject.next([
        ...characterService.getCharactersSnapshot(),
        mkChar({ id: 'nobody', name: 'Nobody', relativePath: 'nobody/nobody.md', filePath: `${PROJECT}/characters/nobody/nobody.md` }),
      ]);
      await characterService.deleteCharacter('nobody');
      expect(projectService.updateMetadata).not.toHaveBeenCalled();

      await characterService.deleteCharacter('char-1');
      expect(metadataOnDisk.deletedRecordNames.characters).toEqual({ 'char-1': 'Mara Vell' });
    });
  });
});
