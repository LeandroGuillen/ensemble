import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { asciiSlugify } from '../utils/slug.utils';
import { buildWikiLinkTargets } from '../utils/wiki-links.utils';
import { nextCopyName } from '../utils/copy-name.utils';
import { CharacterDuplicateNoticeService } from './character-duplicate-notice.service';
import { CharacterService } from './character.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { MetadataService } from './metadata.service';
import { PlotBoardService } from './plot-board.service';
import { CastService } from './cast.service';
import { PortraitCacheService } from './portrait-cache.service';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { UndoDeleteService } from './undo-delete.service';
import { Project } from '../interfaces/project.interface';
import { Character, CharacterFormData } from '../interfaces/character.interface';

class FakePortraitCache {
  entries = new Map<string, string>();
  pending = new Map<string, (v: string | null) => void>();
  loads: string[] = [];
  invalidated: string[] = [];
  prioritized: string[][] = [];
  defer = false;

  peek(path: string): string | null { return this.entries.get(path) ?? null; }
  load(path: string): Promise<string | null> {
    this.loads.push(path);
    const cached = this.entries.get(path);
    if (cached) return Promise.resolve(cached);
    if (this.defer) return new Promise(resolve => { this.pending.set(path, resolve); });
    const url = `blob:${path}`;
    this.entries.set(path, url);
    return Promise.resolve(url);
  }
  invalidate(path: string): void { this.invalidated.push(path); this.entries.delete(path); }
  refreshes = 0;
  invalidateAll(): void { this.refreshes++; this.entries.clear(); }
  prioritize(paths: string[]): void { this.prioritized.push(paths); }
  resolvePending(path: string, value: string | null, cache = true): void {
    if (cache && value) this.entries.set(path, value);
    const resolve = this.pending.get(path);
    this.pending.delete(path);
    resolve?.(value);
  }
}

const emptySnap = (characterId: string) => ({
  characterId,
  bookPovs: { characterId, removals: [] },
  casts: { characterId, removals: [] },
  houses: { characterId, removals: [] },
  pinboards: { characterId, removals: [] },
  plotThreads: { characterId, removals: [] },
});

describe('CharacterService', () => {
  const P = '/test/project';
  const C = `${P}/characters`;
  let service: CharacterService;
  let electron: jasmine.SpyObj<ElectronService>;
  let projectService: jasmine.SpyObj<ProjectService>;
  let project$: BehaviorSubject<Project | null>;
  let notifications: jasmine.SpyObj<NotificationService>;
  let plotBoard: jasmine.SpyObj<PlotBoardService>;
  let cleanup: jasmine.SpyObj<ReferenceCleanupService>;
  let undoDelete: jasmine.SpyObj<UndoDeleteService>;
  let portraitCache: FakePortraitCache;

  const mkProject = (over: Partial<Project['metadata']> = {}): Project => ({
    path: P,
    metadata: {
      projectName: 'Test Project',
      version: '1.0.0',
      categories: [{ id: 'main-character', name: 'Main Character', color: '#F00' }],
      tags: [{ id: 'magic-user', name: 'Magic User', color: '#00F' }],
      casts: [],
      books: [],
      settings: { defaultCategory: 'main-character' },
      ...over,
    },
  });

  const mkForm = (over: Partial<CharacterFormData> = {}): CharacterFormData => ({
    name: 'Test Character',
    category: 'main-character',
    tags: ['magic-user'],
    books: [],
    prompts: [],
    content: 'Test content',
    ...over,
  });

  const mkChar = (over: Partial<Character> = {}): Character => {
    const id = over.id ?? 'char-1';
    const relativePath = over.relativePath ?? `${id}/${id}.md`;
    return {
      id,
      name: 'Test Character',
      category: 'main-character',
      tags: [],
      books: [],
      prompts: [],
      content: '',
      created: new Date('2024-01-01T00:00:00Z'),
      modified: new Date('2024-01-02T00:00:00Z'),
      relativePath,
      filePath: over.filePath ?? `${C}/${relativePath}`,
      ...over,
    };
  };

  const setProject = (project: Project | null = mkProject()) => {
    projectService.getCurrentProject.and.returnValue(project);
    project$.next(project);
    return project;
  };

  beforeEach(() => {
    project$ = new BehaviorSubject<Project | null>(null);
    portraitCache = new FakePortraitCache();
    electron = jasmine.createSpyObj('ElectronService', [
      'isElectron', 'fileExists', 'createDirectory', 'readDirectoryFiles', 'readDirectoryRecursive',
      'readFile', 'writeFileAtomic', 'moveDirectory', 'moveFile', 'copyFile', 'deleteFile',
      'deleteDirectoryRecursive', 'isDirectory', 'stageForTrash', 'restoreFromTrash', 'getFileStats',
    ]);
    electron.isElectron.and.returnValue(true);
    electron.fileExists.and.resolveTo(false);
    electron.createDirectory.and.resolveTo({ success: true });
    electron.writeFileAtomic.and.resolveTo({ success: true });
    electron.moveDirectory.and.resolveTo({ success: true });
    electron.deleteDirectoryRecursive.and.resolveTo({ success: true });
    electron.stageForTrash.and.resolveTo({ success: true, token: 'tok-char', expiresAt: Date.now() + 15000 });
    electron.restoreFromTrash.and.resolveTo({ success: true });
    electron.getFileStats.and.resolveTo({
      success: true,
      stats: { mtime: new Date('2024-01-02T00:00:00Z'), ctime: new Date('2024-01-01T00:00:00Z') },
    });

    projectService = jasmine.createSpyObj('ProjectService', [
      'getCurrentProject', 'getCharactersFolderPath', 'getDefaultCharacterStyle',
      'getCharacterStyles', 'remapCharacterIds',
    ], { currentProject$: project$ });
    projectService.getCharactersFolderPath.and.callFake(() => {
      if (!projectService.getCurrentProject()) throw new Error('No project loaded');
      return C;
    });
    projectService.getDefaultCharacterStyle.and.returnValue('default');
    projectService.getCharacterStyles.and.returnValue([{ id: 'default', name: 'Default' }]);
    projectService.remapCharacterIds.and.resolveTo(false);

    notifications = jasmine.createSpyObj('NotificationService', ['showError']);
    plotBoard = jasmine.createSpyObj('PlotBoardService', ['remapCharacterIdsAcrossProject', 'countCharacterReferences', 'removeCharacterFromThreads']);
    plotBoard.remapCharacterIdsAcrossProject.and.resolveTo();
    plotBoard.countCharacterReferences.and.resolveTo([]);
    plotBoard.removeCharacterFromThreads.and.resolveTo({ characterId: '', removals: [] } as any);

    const castSpy = jasmine.createSpyObj('CastService', ['forceReloadCasts', 'countCharacterInCasts', 'removeCharacterFromCasts']);
    castSpy.forceReloadCasts.and.resolveTo();
    castSpy.countCharacterInCasts.and.returnValue([]);
    castSpy.removeCharacterFromCasts.and.resolveTo({ characterId: '', removals: [] });

    const metadataSpy = jasmine.createSpyObj('MetadataService', ['removeCharacterFromBookPovs']);
    metadataSpy.removeCharacterFromBookPovs.and.resolveTo({ characterId: '', removals: [] });

    cleanup = jasmine.createSpyObj('ReferenceCleanupService', [
      'countCharacterReferences', 'removeCharacterReferences', 'clearLocationReferences',
      'restoreCharacterReferences', 'countDraftReferences', 'removeDraftReferences', 'rememberPromptLinkName',
    ]);
    cleanup.rememberPromptLinkName.and.resolveTo();
    cleanup.countCharacterReferences.and.resolveTo({ houses: [], casts: [], pinboards: [], plotBoards: [], prompts: [] });
    cleanup.countDraftReferences.and.resolveTo({ prompts: [] });
    cleanup.removeDraftReferences.and.callFake(async id => emptySnap(id));
    cleanup.removeCharacterReferences.and.callFake(async id => emptySnap(id));
    cleanup.clearLocationReferences.and.resolveTo({ locationId: '', seats: [] });
    cleanup.restoreCharacterReferences.and.resolveTo({ restored: 0, skipped: [] });

    undoDelete = jasmine.createSpyObj('UndoDeleteService', ['register', 'dismissAll']);

    TestBed.configureTestingModule({
      providers: [
        CharacterService,
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: projectService },
        { provide: FileWatcherService, useValue: { fileChanges$: new BehaviorSubject(null) } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error', 'warn']) },
        { provide: NotificationService, useValue: notifications },
        { provide: MetadataService, useValue: metadataSpy },
        { provide: PlotBoardService, useValue: plotBoard },
        { provide: CastService, useValue: castSpy },
        { provide: ReferenceCleanupService, useValue: cleanup },
        { provide: UndoDeleteService, useValue: undoDelete },
        { provide: PortraitCacheService, useValue: portraitCache },
      ],
    });
    service = TestBed.inject(CharacterService);
    setProject();
  });

  it('handles read-only browsing, readHealthSnapshot (skipping .ensemble-trash), and getCharacterById fallback', async () => {
    projectService.getCurrentProject.and.returnValue({ ...mkProject(), readOnly: true });
    electron.createDirectory.and.resolveTo({ success: false, error: 'EACCES' });
    await service.loadCharacters(P);
    expect(electron.createDirectory).not.toHaveBeenCalled();

    electron.fileExists.and.resolveTo(true);
    electron.readDirectoryRecursive.and.resolveTo({
      success: true,
      files: [
        { absolutePath: `${C}/mara/mara.md`, relativePath: 'mara/mara.md' },
        { absolutePath: `${C}/.ensemble-trash/old/old.md`, relativePath: '.ensemble-trash/old/old.md' },
      ],
    });
    electron.readFile.and.resolveTo({ success: true, content: '---\nname: Mara\ncreated: 2025-01-01\nmodified: 2025-01-01\n---\n[[Gone]]' });
    const records = await service.readHealthSnapshot();
    expect(records.length).toBe(1);
    expect(records[0].name).toBe('Mara');
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    expect(service.getReferenceCharactersSnapshot()).toEqual([]);

    // getCharacterById matches stable id or leftover relativePath.
    const c = mkChar({ id: 'stable-id-1', relativePath: '_char-1.md', filePath: `${C}/_char-1.md` });
    (service as any).charactersSubject.next([c]);
    expect(service.getCharacterById('stable-id-1')?.name).toBe('Test Character');
    expect(service.getCharacterById('_char-1.md')?.id).toBe('stable-id-1');
    expect(service.getCharacterById('missing')).toBeUndefined();
  });

  describe('createCharacter and rollbacks', () => {
    it('creates folder-based characters with stable IDs, ASCII slugs, deduplicated aliases, collision suffixes, and ignores legacy folderMode', async () => {
      const project = mkProject();
      project.metadata.categories[0].folderMode = 'auto';
      setProject(project);

      const created = await service.createCharacter(mkForm({
        name: 'José García',
        aliases: ['Jos', 'The Grey Witch', 'jos'],
      }));
      expect(created.relativePath).toBe('jose-garcia/jose-garcia.md');
      expect([...created.relativePath].every(ch => ch.charCodeAt(0) < 128)).toBeTrue();
      expect(created.id).toBeTruthy();
      expect(created.id).not.toBe(created.relativePath);
      expect(created.aliases).toEqual(['Jos', 'The Grey Witch']);
      expect(electron.createDirectory).toHaveBeenCalledWith(`${C}/jose-garcia`);
      const saved = electron.writeFileAtomic.calls.mostRecent().args[1] as string;
      expect(saved).toContain(`id: ${created.id}`);
      expect(saved).toContain('aliases:');

      // Empty aliases omitted; colliding folder appends part of stable ID.
      electron.fileExists.and.callFake(async p => p === `${C}/test-character`);
      const collided = await service.createCharacter(mkForm());
      expect(collided.aliases).toEqual([]);
      expect(electron.writeFileAtomic.calls.mostRecent().args[1]).not.toContain('aliases:');
      expect(collided.relativePath).toMatch(/^test-character-[a-z0-9]+\/test-character-[a-z0-9]+\.md$/);
      expect(collided.relativePath).toContain(collided.id.slice(-8));

      // Rejects when no project is loaded.
      setProject(null);
      await expectAsync(service.createCharacter(mkForm())).toBeRejected();
    });

    it('rolls back failed createCharacter and createDraft permanently via deleteDirectoryRecursive (never staging)', async () => {
      electron.writeFileAtomic.and.resolveTo({ success: false, error: 'write failed' });

      await expectAsync(service.createCharacter(mkForm())).toBeRejected();
      await expectAsync(service.createDraft({ name: '', category: '', tags: [], books: [], prompts: [], content: '' })).toBeRejected();

      expect(electron.deleteDirectoryRecursive).toHaveBeenCalledTimes(2);
      expect(electron.stageForTrash).not.toHaveBeenCalled();
    });
  });

  describe('Lore figures and drafts', () => {
    it('creates name-only Lore figures, toggles between Characters and Lore in place, and separates all 3 collections on reload', async () => {
      const figure = await service.createCharacter({ name: 'Founder', lore: true, category: '', tags: [], books: [], prompts: [], content: '' });
      expect(service.getCharactersSnapshot()).toEqual([]);
      expect(service.getLoreFiguresSnapshot()).toEqual([figure]);
      expect(service.getCharacterById(figure.id)).toEqual(figure);
      expect(service.getReferenceCharactersSnapshot()).toEqual([figure]);
      expect(electron.writeFileAtomic.calls.mostRecent().args[1]).toContain('lore: true');
      expect(electron.writeFileAtomic.calls.mostRecent().args[1]).not.toContain('category:');
      await expectAsync(service.createCharacter({ name: '  ', lore: true, category: '', tags: [], books: [], prompts: [], content: '' })).toBeRejected();

      // Toggle Character <-> Lore without changing ID, file, or content.
      const char = await service.createCharacter(mkForm());
      const asLore = await service.updateCharacter(char.id, { lore: true });
      expect(asLore?.id).toBe(char.id);
      expect(asLore?.filePath).toBe(char.filePath);
      expect(service.getLoreFiguresSnapshot().map(c => c.id)).toContain(char.id);
      await service.updateCharacter(char.id, { lore: false });
      expect(service.getCharactersSnapshot().map(c => c.id)).toContain(char.id);
      expect(electron.writeFileAtomic.calls.mostRecent().args[1]).not.toContain('lore: true');
      expect(electron.moveDirectory).not.toHaveBeenCalled();

      // Reload separates active, lore, and drafts (excluding drafts from references).
      electron.fileExists.and.resolveTo(true);
      electron.readDirectoryRecursive.and.resolveTo({
        success: true,
        files: [
          { relativePath: '_active.md', absolutePath: `${C}/_active.md` },
          { relativePath: '_founder.md', absolutePath: `${C}/_founder.md` },
          { relativePath: '@drafts/draft/draft.md', absolutePath: `${C}/@drafts/draft/draft.md` },
          { relativePath: '_draft-legacy.md', absolutePath: `${C}/_draft-legacy.md` },
        ],
      });
      electron.readFile.and.callFake(async p => ({
        success: true,
        content: p.endsWith('_active.md') ? '---\nid: active\nname: Active\ncategory: main-character\n---\n'
          : p.endsWith('_founder.md') ? '---\nid: founder\nname: Founder\nlore: true\n---\nLore notes'
          : p.endsWith('_draft-legacy.md') ? '---\nid: legacy-draft\ndraft: true\n---\n'
          : '---\nid: draft\nname: Draft\n---\n',
      }));
      await service.forceReloadCharacters();
      expect(portraitCache.refreshes).toBe(1);
      // A main file added outside the app reloads the list, not every picture.
      const reload = spyOn(service, 'forceReloadCharacters').and.callThrough();
      const root = projectService.getCharactersFolderPath();
      await (service as any).handleFileChange({ type: 'add', path: `${root}/new-face/new-face.md`, filename: 'new-face.md' });
      expect(reload).toHaveBeenCalledTimes(1);
      expect(portraitCache.refreshes).toBe(1);
      expect(service.getCharactersSnapshot().map(c => c.id)).toEqual(['active']);
      expect(service.getLoreFiguresSnapshot().map(c => c.id)).toEqual(['founder']);
      expect(service.getDraftsSnapshot().map(c => c.id).sort()).toEqual(['draft', 'legacy-draft']);
      expect(service.getDraftById('legacy-draft')?.name).toBe('');
      expect(service.getReferenceCharactersSnapshot().map(c => c.id)).toEqual(['active', 'founder']);
    });

    it('creates empty drafts, validates promotion rules, and promotes drafts to Characters or Lore', async () => {
      setProject(mkProject({ books: [{ id: 'book-1', name: 'Book 1', color: '#345' }] }));

      const emptyDraft = await service.createDraft({ name: '', category: '', tags: [], books: [], prompts: [], content: '' });
      expect(emptyDraft.draft).toBeTrue();
      expect(emptyDraft.relativePath).toBe('@drafts/unnamed/unnamed.md');
      expect(service.getCharacterById(emptyDraft.id)).toBeUndefined();
      expect(electron.writeFileAtomic.calls.mostRecent().args[1]).not.toContain('draft: true');
      await expectAsync(service.promoteDraft(emptyDraft.id)).toBeRejectedWithError('A name is required before promoting this draft');
      await expectAsync(service.promoteDraft(emptyDraft.id, 'lore')).toBeRejectedWithError('A name is required before promoting this draft');

      // Name-only draft: cannot promote to Characters without category, CAN promote to Lore.
      const loreDraft = await service.createDraft({
        name: 'Founder', category: '', tags: [], books: [], prompts: [], content: 'Ancient legend', aliases: ['First King'],
      });
      await expectAsync(service.promoteDraft(loreDraft.id, 'characters')).toBeRejectedWithError('A category is required before promoting this draft');
      const promotedLore = await service.promoteDraft(loreDraft.id, 'lore');
      expect(promotedLore.id).toBe(loreDraft.id);
      expect(promotedLore.lore).toBeTrue();
      expect(promotedLore.draft).toBeUndefined();
      expect(promotedLore.aliases).toEqual(['First King']);
      expect(promotedLore.relativePath).toBe('founder/founder.md');
      expect(service.getDraftById(loreDraft.id)).toBeUndefined();
      expect(service.getLoreFiguresSnapshot()).toEqual([promotedLore]);

      // Complete draft promotes to Character preserving books.
      const fullDraft = await service.createDraft(mkForm({ books: ['book-1'] }));
      const promoted = await service.promoteDraft(fullDraft.id);
      expect(promoted.draft).toBeUndefined();
      expect(promoted.books).toEqual(['book-1']);
      expect(service.getCharacterById(fullDraft.id)?.name).toBe('Test Character');
      expect(service.getDraftById(fullDraft.id)).toBeUndefined();
    });
  });

  describe('updateCharacter', () => {
    it('updates fields, clears empty thumbnails, keeps file on category change, and returns null if missing', async () => {
      const project = mkProject();
      project.metadata.categories.push({ id: 'supporting', name: 'Supporting', color: '#0F0' });
      setProject(project);
      const existing = mkChar({
        id: 'main-character/_test.md',
        relativePath: 'main-character/_test.md',
        thumbnails: { default: '[[img/portrait.png]]' },
      });
      (service as any).charactersSubject.next([existing]);
      electron.fileExists.and.resolveTo(true);

      expect(await service.updateCharacter('missing', { name: 'X' })).toBeNull();
      const updated = await service.updateCharacter(existing.id, {
        content: 'Updated content',
        category: 'supporting',
        thumbnails: {},
      });
      expect(updated?.content).toBe('Updated content');
      expect(updated?.category).toBe('supporting');
      expect(updated?.thumbnails).toBeUndefined();
      expect(electron.moveDirectory).not.toHaveBeenCalled();
      expect(electron.writeFileAtomic.calls.mostRecent().args[1]).not.toContain('thumbnails:');
    });

    it('persists/prunes/omits bookCategories and bookTags, and strips stale deleted category/tag overrides', async () => {
      const project = mkProject({
        books: [{ id: 'b1', name: 'Book 1', color: '#111' }, { id: 'b2', name: 'Book 2', color: '#222' }],
      });
      project.metadata.categories.push({ id: 'supporting', name: 'Supporting', color: '#0F0' });
      project.metadata.tags.push({ id: 'cursed', name: 'Cursed', color: '#F0F' });
      setProject(project);

      const c = mkChar({
        id: 'ilse',
        books: ['b1', 'b2'],
        bookCategories: { b1: 'supporting', b2: 'main-character' },
        bookTags: { b1: ['cursed'], b2: ['magic-user'] },
      });
      (service as any).charactersSubject.next([c]);

      const pruned = await service.updateCharacter('ilse', {
        books: ['b2'],
        bookCategories: { b1: 'supporting', b2: 'supporting' },
        bookTags: { b1: ['cursed'], b2: ['cursed'] },
      });
      expect(pruned?.bookCategories).toEqual({ b2: 'supporting' });
      expect(pruned?.bookTags).toEqual({ b2: ['cursed'] });
      let saved = electron.writeFileAtomic.calls.mostRecent().args[1] as string;
      expect(saved).toContain('b2: supporting');
      expect(saved).not.toContain('b1:');

      const emptied = await service.updateCharacter('ilse', { bookCategories: {}, bookTags: {} });
      expect(emptied?.bookCategories).toBeUndefined();
      expect(emptied?.bookTags).toBeUndefined();
      saved = electron.writeFileAtomic.calls.mostRecent().args[1] as string;
      expect(saved).not.toContain('bookCategories:');
      expect(saved).not.toContain('bookTags:');

      // Stale deleted category ('antagonist') and tag ('tide-touched') are dropped even if echoed back.
      const stale = mkChar({
        id: 'stale',
        books: ['b1', 'b2'],
        bookCategories: { b1: 'antagonist', b2: 'main-character' },
        bookTags: { b1: ['magic-user', 'tide-touched'], b2: ['tide-touched'] },
      });
      (service as any).charactersSubject.next([stale]);
      const cleaned = await service.updateCharacter('stale', {
        content: 'Edited',
        bookCategories: { ...stale.bookCategories },
        bookTags: { ...stale.bookTags },
      });
      expect(cleaned?.bookCategories).toEqual({ b2: 'main-character' });
      expect(cleaned?.bookTags).toEqual({ b1: ['magic-user'] });
    });

    it('renames legacy single-file and folder-based characters while preserving stable IDs', async () => {
      const legacy = mkChar({ id: 'stable-1', name: 'Original Name', relativePath: 'main-character/_original-name.md' });
      const foldered = mkChar({ id: 'stable-2', name: 'Roger Rabbit', relativePath: 'roger-rabbit/roger-rabbit.md' });
      (service as any).charactersSubject.next([legacy, foldered]);

      const renamedLegacy = await service.updateCharacter('stable-1', { name: 'New Name' });
      expect(renamedLegacy?.id).toBe('stable-1');
      expect(renamedLegacy?.relativePath).toBe('main-character/_new-name.md');

      const renamedFolder = await service.updateCharacter('stable-2', { name: 'Jessica Rabbit' });
      expect(renamedFolder?.relativePath).toBe('jessica-rabbit/jessica-rabbit.md');
      expect(electron.moveDirectory).toHaveBeenCalledWith(`${C}/roger-rabbit`, `${C}/jessica-rabbit`);
      expect(electron.moveDirectory).toHaveBeenCalledWith(`${C}/jessica-rabbit/roger-rabbit.md`, `${C}/jessica-rabbit/jessica-rabbit.md`);
    });
  });

  it('countCharacterReferences delegates for active characters, prompts-only for drafts, and returns empty for missing', async () => {
    (service as any).charactersSubject.next([mkChar({ id: 'char-1' })]);
    (service as any).draftsSubject.next([mkChar({ id: 'draft-1', draft: true, relativePath: '@drafts/d/d.md' })]);
    cleanup.countCharacterReferences.and.resolveTo({
      houses: [{ id: 'h1', name: 'House Stark' }], casts: [{ id: 'c1', name: 'Cast 1' }],
      pinboards: [{ id: 'pb1', name: 'Board 1' }], plotBoards: [{ id: 'p.plotboard.md', name: 'p' }], prompts: [],
    });
    cleanup.countDraftReferences.and.resolveTo({ prompts: [{ id: 'characters/Draft.md', name: 'Draft' }] });

    const active = await service.countCharacterReferences('char-1');
    expect([active.houses.length, active.casts.length, active.pinboards.length, active.plotBoards.length]).toEqual([1, 1, 1, 1]);

    cleanup.countCharacterReferences.calls.reset();
    const draft = await service.countCharacterReferences('draft-1');
    expect(draft.prompts).toEqual([{ id: 'characters/Draft.md', name: 'Draft' }]);
    expect(cleanup.countCharacterReferences).not.toHaveBeenCalled();

    const missing = await service.countCharacterReferences('missing');
    expect([missing.houses.length, missing.casts.length, missing.pinboards.length, missing.plotBoards.length]).toEqual([0, 0, 0, 0]);
  });

  describe('deleteCharacter and Undo', () => {
    it('stages file or folder to trash, cleans references (draft prompt-only), clears duplicate notices, and checks Undo namesake conflict', async () => {
      const notices = TestBed.inject(CharacterDuplicateNoticeService);
      expect(await service.deleteCharacter('missing')).toBeFalse();

      // Folder-based character, lore, and draft clear only their own duplicate notices.
      const single = mkChar({ id: 'legacy-1', relativePath: 'main-character/_legacy.md' });
      const father = mkChar({ id: 'father', name: 'Juan Guillen', relativePath: 'juan-guillen/juan-guillen.md' });
      const son = mkChar({ id: 'son', name: 'Juan Guillen', relativePath: 'juan-guillen-2/juan-guillen-2.md' });
      const lore = mkChar({ id: 'lore-1', lore: true, relativePath: 'lore-1/lore-1.md' });
      const draft = mkChar({ id: 'draft-1', draft: true, relativePath: '@drafts/d/d.md' });
      (service as any).charactersSubject.next([single, father, son]);
      (service as any).loreSubject.next([lore]);
      (service as any).draftsSubject.next([draft]);
      notices.remember(P, 'son', 'Orig');
      notices.remember(P, 'lore-1', 'Orig');
      notices.remember(P, 'draft-1', 'Orig');
      notices.remember(P, 'other-copy', 'Keep');

      await service.deleteCharacter('legacy-1');
      expect(electron.stageForTrash).toHaveBeenCalledWith(P, single.filePath, jasmine.objectContaining({ kind: 'character' }));
      expect(electron.deleteFile).not.toHaveBeenCalled();
      expect(electron.deleteDirectoryRecursive).not.toHaveBeenCalled();

      await service.deleteCharacter('son');
      expect(electron.stageForTrash).toHaveBeenCalledWith(P, `${C}/juan-guillen-2`, jasmine.objectContaining({ kind: 'character', recordId: 'son' }));
      expect(cleanup.removeCharacterReferences).toHaveBeenCalledWith('son');
      expect(notices.get(P, 'son')).toBeNull();
      expect(notices.get(P, 'other-copy')).toBe('Keep');

      // Pre-existing namesake (father) does not block Undo; newcomer or restored ID does.
      const sonUndo = undoDelete.register.calls.mostRecent().args[1];
      expect(sonUndo.hasConflict()).toBeFalse();
      (service as any).charactersSubject.next([father, mkChar({ id: 'newcomer', name: 'Juan Guillen' })]);
      expect(sonUndo.hasConflict()).toBeTrue();
      (service as any).charactersSubject.next([father, son]);
      expect(sonUndo.hasConflict()).toBeTrue();

      await service.deleteCharacter('lore-1');
      expect(notices.get(P, 'lore-1')).toBeNull();

      // Draft runs removeDraftReferences only and restores on Undo.
      cleanup.removeCharacterReferences.calls.reset();
      const draftSnap = { ...emptySnap('draft-1'), prompts: { field: 'characters' as const, targetId: 'draft-1', removals: [{ relativePath: 'a.md', promptName: 'a', index: 0 }] } };
      cleanup.removeDraftReferences.and.resolveTo(draftSnap);
      await service.deleteCharacter('draft-1');
      expect(cleanup.removeCharacterReferences).not.toHaveBeenCalled();
      expect(cleanup.removeDraftReferences).toHaveBeenCalledWith('draft-1');
      expect(notices.get(P, 'draft-1')).toBeNull();
      const draftUndo = undoDelete.register.calls.mostRecent().args[1];
      await draftUndo.restoreReferences(draftUndo.referenceSnapshot);
      expect(cleanup.restoreCharacterReferences).toHaveBeenCalledWith(draftSnap);
    });

    it('sanitizes dotted and accented recordIds for staging while preserving real IDs for Undo', async () => {
      for (const [id, expected] of [['jon.snow', 'jon_snow'], ['josé', 'jos_']]) {
        electron.stageForTrash.calls.reset();
        undoDelete.register.calls.reset();
        (service as any).charactersSubject.next([mkChar({ id, relativePath: 'c/c.md' })]);
        await service.deleteCharacter(id);
        expect(electron.stageForTrash).toHaveBeenCalledWith(P, `${C}/c`, jasmine.objectContaining({ recordId: expected }));
        expect(undoDelete.register).toHaveBeenCalledWith('tok-char', jasmine.objectContaining({ recordId: id }));
      }
    });

    it('recovers cleanly from staging failure, post-stage register failure, and failed restoreFromTrash', async () => {
      const notices = TestBed.inject(CharacterDuplicateNoticeService);
      const c = mkChar({ id: 'char-fail', name: 'Fail Me' });
      (service as any).charactersSubject.next([c]);
      notices.remember(P, c.id, 'Original');

      // 1) Staging failure leaves state & notice untouched.
      electron.stageForTrash.and.resolveTo({ success: false, error: 'disk full' });
      await expectAsync(service.deleteCharacter(c.id)).toBeRejected();
      expect(notices.get(P, c.id)).toBe('Original');
      expect(service.getCharactersSnapshot()).toEqual([c]);
      expect(cleanup.removeCharacterReferences).not.toHaveBeenCalled();
      expect(notifications.showError).toHaveBeenCalledWith(`Couldn't delete "Fail Me": disk full. Nothing was changed.`);

      // 2) Post-stage register throws -> restores from trash, restores references, keeps notice.
      electron.stageForTrash.and.resolveTo({ success: true, token: 'tok-char', expiresAt: Date.now() + 15000 });
      undoDelete.register.and.throwError('register boom');
      await expectAsync(service.deleteCharacter(c.id)).toBeRejected();
      expect(electron.restoreFromTrash).toHaveBeenCalledWith('tok-char');
      expect(cleanup.restoreCharacterReferences).toHaveBeenCalled();
      expect(notices.get(P, c.id)).toBe('Original');
      expect(service.getCharactersSnapshot()).toEqual([c]);
      expect(notifications.showError).toHaveBeenCalledWith(`Couldn't delete "Fail Me": register boom. Nothing was changed.`);

      // 3) Post-stage register throws AND restoreFromTrash fails -> offers Undo on 2nd register call.
      electron.restoreFromTrash.and.resolveTo({ success: false, error: 'blocked' });
      let calls = 0;
      undoDelete.register.and.callFake(() => { if (++calls === 1) throw new Error('boom'); });
      await expectAsync(service.deleteCharacter(c.id)).toBeRejected();
      expect(calls).toBe(2);
    });
  });

  describe('duplicateCharacter', () => {
    let files: Map<string, string>;
    let dirs: Set<string>;
    let failCopiesTo: RegExp | null;
    const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
    const diffSince = (before: Map<string, string>) => ({
      added: [...files.keys()].filter(k => !before.has(k)).sort(),
      unchanged: [...before].every(([k, v]) => files.get(k) === v),
    });

    const sourceChar = (): Character => mkChar({
      id: 'src-id', name: 'Mara Vell', aliases: ['Dess'], tags: ['magic-user'], books: ['b1', 'b2'],
      bookCategories: { b1: 'main-character' }, bookTags: { b1: ['magic-user'] },
      thumbnails: { default: '[[characters/mara-vell/portrait.png]]', shared: '[[img/shared.png]]', local: 'face.png' },
      bookThumbnails: { b1: { default: '[[img/shared.png]]' } },
      prompts: [{ name: 'Portrait', positive: 'a witch', negative: '' }],
      content: 'Notes about Mara', relativePath: 'mara-vell/mara-vell.md',
    });

    beforeEach(() => {
      failCopiesTo = null;
      dirs = new Set([P, C, `${C}/@drafts`, `${C}/mara-vell`, `${P}/img`]);
      files = new Map([
        [`${C}/mara-vell/mara-vell.md`, '---\nid: src-id\nname: Mara Vell\n---\nNotes about Mara'],
        [`${C}/mara-vell/mara-vell.lc1.md`, 'Mara in book one'],
        [`${C}/mara-vell/mara-vell.unrelated.md`, 'ignored'],
        [`${C}/mara-vell/portrait.png`, 'PNG-portrait'],
        [`${C}/mara-vell/face.png`, 'PNG-face'],
        [`${P}/img/shared.png`, 'PNG-shared'],
      ]);
      setProject(mkProject({ books: [{ id: 'b1', code: 'LC1', name: 'Book One', color: '#111' }, { id: 'b2', code: 'LC2', name: 'Book Two', color: '#222' }] }));

      electron.fileExists.and.callFake(async p => files.has(p) || dirs.has(p));
      electron.isDirectory.and.callFake(async p => dirs.has(p));
      electron.createDirectory.and.callFake(async p => dirs.has(parentOf(p)) ? (dirs.add(p), { success: true }) : { success: false, error: 'ENOENT' });
      electron.copyFile.and.callFake(async (from, to) => {
        if (failCopiesTo?.test(to)) return { success: false, error: 'EIO' };
        if (!files.has(from) || !dirs.has(parentOf(to))) return { success: false, error: 'ENOENT' };
        files.set(to, files.get(from)!);
        return { success: true };
      });
      electron.writeFileAtomic.and.callFake(async (p, content) =>
        dirs.has(parentOf(p)) ? (files.set(p, content), { success: true }) : { success: false, error: 'ENOENT' }
      );
      electron.deleteDirectoryRecursive.and.callFake(async p => {
        for (const k of [...files.keys()]) if (k.startsWith(`${p}/`)) files.delete(k);
        for (const k of [...dirs]) if (k === p || k.startsWith(`${p}/`)) dirs.delete(k);
        return { success: true };
      });
    });

    it('copies fields, book pages, and isolated portraits without touching originals, and deletes only the copy folder', async () => {
      (service as any).charactersSubject.next([sourceChar()]);
      const before = new Map(files);

      const copy = await service.duplicateCharacter('src-id', 'Mara Vell (copy)');
      const dir = `${C}/mara-vell-copy`;
      expect(copy.id).not.toBe('src-id');
      expect(copy.relativePath).toBe('mara-vell-copy/mara-vell-copy.md');
      expect(copy.created.getTime()).toBeGreaterThan(new Date('2024-01-02T00:00:00Z').getTime());
      expect(copy.thumbnails).toEqual({
        default: '[[characters/mara-vell-copy/img/portrait.png]]',
        shared: '[[characters/mara-vell-copy/img/shared.png]]',
        local: '[[characters/mara-vell-copy/img/face.png]]',
      });
      expect(copy.bookThumbnails).toEqual({ b1: { default: '[[characters/mara-vell-copy/img/shared.png]]' } });
      expect(diffSince(before)).toEqual({
        unchanged: true,
        added: [`${dir}/img/face.png`, `${dir}/img/portrait.png`, `${dir}/img/shared.png`, `${dir}/mara-vell-copy.lc1.md`, `${dir}/mara-vell-copy.md`],
      });
      expect(files.get(`${dir}/mara-vell-copy.lc1.md`)).toBe('Mara in book one');

      // Deleting the copy stages only the copy folder.
      await service.deleteCharacter(copy.id);
      expect(electron.stageForTrash).toHaveBeenCalledOnceWith(P, dir, jasmine.objectContaining({ kind: 'character' }));
      expect(service.getCharactersSnapshot().map(c => c.id)).toEqual(['src-id']);
    });

    it('avoids existing folders, duplicates drafts/Lore into their own collections, and rolls back on copy failure', async () => {
      // Existing folder collision adds suffix without overwriting.
      (service as any).charactersSubject.next([sourceChar()]);
      dirs.add(`${C}/mara-vell-copy`);
      files.set(`${C}/mara-vell-copy/mara-vell-copy.md`, 'occupied');
      const before = new Map(files);
      const suffixed = await service.duplicateCharacter('src-id', 'Mara Vell (copy)');
      expect(suffixed.relativePath.startsWith('mara-vell-copy-')).toBeTrue();
      expect(diffSince(before).unchanged).toBeTrue();

      // Copy failure rolls back the half-made directory completely.
      const beforeFail = new Map(files);
      failCopiesTo = /\/img\/shared\.png$/;
      await expectAsync(service.duplicateCharacter('src-id', 'Mara Fail')).toBeRejectedWithError(/Failed to duplicate character/);
      expect(diffSince(beforeFail)).toEqual({ added: [], unchanged: true });
      expect(dirs.has(`${C}/mara-fail`)).toBeFalse();
      expect(electron.stageForTrash).not.toHaveBeenCalled();

      // Draft -> @drafts, Lore -> Lore.
      failCopiesTo = null;
      const draft = { ...sourceChar(), id: 'draft-id', draft: true, thumbnails: {}, bookThumbnails: {}, relativePath: '@drafts/mara-vell/mara-vell.md', filePath: `${C}/@drafts/mara-vell/mara-vell.md` };
      dirs.add(`${C}/@drafts/mara-vell`);
      files.set(draft.filePath, 'draft');
      const lore = { ...sourceChar(), id: 'lore-id', lore: true, thumbnails: {}, bookThumbnails: {} };
      (service as any).draftsSubject.next([draft]);
      (service as any).loreSubject.next([lore]);

      const draftCopy = await service.duplicateCharacter('draft-id', 'Mara Draft (copy)');
      const loreCopy = await service.duplicateCharacter('lore-id', 'Mara Lore (copy)');
      expect(draftCopy.draft).toBeTrue();
      expect(draftCopy.relativePath).toBe('@drafts/mara-draft-copy/mara-draft-copy.md');
      expect(loreCopy.lore).toBeTrue();
      expect(files.get(loreCopy.filePath)).toContain('lore: true');
    });

    it('drops aliases on copies and avoids alias collisions in copy names across character, lore, and draft', async () => {
      for (const kind of ['character', 'lore', 'draft'] as const) {
        const subject = kind === 'draft' ? 'draftsSubject' : kind === 'lore' ? 'loreSubject' : 'charactersSubject';
        const source = {
          ...sourceChar(), id: `src-${kind}`, thumbnails: {}, bookThumbnails: {},
          aliases: ['Gull', 'mArA vElL (CoPy)', 'mara-vell-copy-2'],
          ...(kind === 'lore' ? { lore: true } : {}),
          ...(kind === 'draft' ? { draft: true } : {}),
        };
        (service as any).charactersSubject.next([]);
        (service as any).loreSubject.next([]);
        (service as any).draftsSubject.next([]);
        (service as any)[subject].next([source]);

        const nextName = nextCopyName(source.name, service.getRecordNames());
        expect(nextName).toBe('Mara Vell (copy 3)');
        const copy = await service.duplicateCharacter(source.id, nextName);
        expect(copy.aliases || []).toEqual([]);
        expect(files.get(copy.filePath)).not.toContain('aliases:');

        const targets = buildWikiLinkTargets([{
          targets: [source, { ...copy, relativePath: `${asciiSlugify(copy.name)}/${asciiSlugify(copy.name)}.md` }],
          folder: 'characters', route: kind === 'draft' ? 'character-draft' : 'character', singular: 'Character',
        }]);
        for (const alias of source.aliases!) expect(targets.resolve(alias).id).toBe(source.id);
      }
    });
  });

  describe('forceReloadCharacters, ID migration, and book page paths/renames', () => {
    it('loads only conventional main files with bookCategories/bookTags/aliases, migrates missing IDs, and retries unreadable folders', async () => {
      electron.fileExists.and.resolveTo(true);

      // Unreadable folder throws and does not mark loaded, so retry succeeds.
      electron.readDirectoryRecursive.and.resolveTo({ success: false, error: 'EACCES: permission denied', files: [] } as any);
      await expectAsync(service.loadCharacters(P)).toBeRejectedWithError(/Failed to load characters: .*Could not read the characters folder .*EACCES/);

      electron.readDirectoryRecursive.and.resolveTo({
        success: true,
        files: [
          { relativePath: 'roger/roger.md', absolutePath: `${C}/roger/roger.md` },
          { relativePath: 'roger/roger.n26.md', absolutePath: `${C}/roger/roger.n26.md` },
          { relativePath: 'roger/notes.md', absolutePath: `${C}/roger/notes.md` },
          { relativePath: '_legacy.md', absolutePath: `${C}/_legacy.md` },
          { relativePath: '@drafts/u/u.md', absolutePath: `${C}/@drafts/u/u.md` },
        ],
      });
      electron.readFile.and.callFake(async p => ({
        success: true,
        content: p.endsWith('roger.md')
          ? '---\nid: roger-id\nname: Roger\ncategory: main-character\naliases:\n  - Rog\nbooks:\n  - b1\n  - b2\nbookCategories:\n  b2: supporting\nbookTags:\n  b2:\n    - cursed\n---\nMain'
          : p.endsWith('_legacy.md')
          ? '---\nname: Legacy\ncategory: main-character\n---\nNo id yet'
          : '---\nid: draft-id\n---\nDraft',
      }));

      await service.loadCharacters(P);
      expect(electron.readFile).toHaveBeenCalledTimes(3); // skips book page and notes.md
      const roger = service.getCharacterById('roger-id')!;
      expect(roger.aliases).toEqual(['Rog']);
      expect(roger.bookCategories).toEqual({ b2: 'supporting' });
      expect(roger.bookTags).toEqual({ b2: ['cursed'] });

      // Legacy file got an assigned & persisted stable ID + remap; roger-id was not rewritten.
      const legacy = service.getCharactersSnapshot().find(c => c.relativePath === '_legacy.md')!;
      expect(legacy.id).toBeTruthy();
      expect(legacy.id).not.toBe('_legacy.md');
      expect(electron.writeFileAtomic).toHaveBeenCalledTimes(1);
      expect(electron.writeFileAtomic.calls.mostRecent().args[0]).toBe(`${C}/_legacy.md`);
      expect(projectService.remapCharacterIds).toHaveBeenCalled();
      expect(plotBoard.remapCharacterIdsAcrossProject).toHaveBeenCalled();

      // Book-page filename uses ASCII-transliterated book code.
      setProject(mkProject({ books: [{ id: 'b26', code: 'Ñ 26', name: 'Book 26', color: '#111' }] }));
      expect(service.getBookPageFilePath(roger, 'b26')).toBe(`${C}/roger/roger.n-26.md`);
    });

    it('plans/applies book page renames across characters and drafts, refuses conflicts, and rolls back mid-rename failures', async () => {
      const files = new Set([
        `${C}/ilse/ilse.lc2.md`, `${C}/mara/mara.lc2.md`,
        `${C}/@drafts/saffi/saffi.lc2.md`, `${C}/mara/mara.lc1.md`,
      ]);
      electron.fileExists.and.callFake(async p => files.has(p));
      electron.moveFile.and.callFake(async (from, to) => {
        if (!files.has(from)) return { success: false, error: 'ENOENT' };
        if (files.has(to)) return { success: false, error: `Exists: ${to}` };
        files.delete(from); files.add(to);
        return { success: true };
      });
      (service as any).charactersSubject.next([mkChar({ id: 'ilse', name: 'ilse', relativePath: 'ilse/ilse.md' }), mkChar({ id: 'mara', name: 'mara', relativePath: 'mara/mara.md' })]);
      (service as any).draftsSubject.next([mkChar({ id: 'saffi', name: 'saffi', draft: true, relativePath: '@drafts/saffi/saffi.md' })]);

      expect(await service.planBookPageRename('lc2', 'lc2')).toEqual([]);
      await expectAsync(service.planBookPageRename('lc2', 'lc1')).toBeRejectedWithError(/mara \(mara\.lc1\.md\)/);
      expect(electron.moveFile).not.toHaveBeenCalled();

      // Mid-rename failure rolls back earlier moves.
      const moves = await service.planBookPageRename('lc2', 'tb');
      const before = [...files].sort();
      let n = 0;
      electron.moveFile.and.callFake(async (from, to) => {
        if (++n === 2) return { success: false, error: 'EACCES' };
        files.delete(from); files.add(to);
        return { success: true };
      });
      await expectAsync(service.applyBookPageRename(moves)).toBeRejectedWithError(/mara.*EACCES/);
      expect([...files].sort()).toEqual(before);

      // Clean apply renames all 3 pages and matches getBookPageFilePath.
      electron.moveFile.and.callFake(async (from, to) => { files.delete(from); files.add(to); return { success: true }; });
      await service.applyBookPageRename(moves);
      expect([...files].sort()).toEqual([
        `${C}/@drafts/saffi/saffi.tb.md`, `${C}/ilse/ilse.tb.md`, `${C}/mara/mara.lc1.md`, `${C}/mara/mara.tb.md`,
      ]);
      setProject(mkProject({ books: [{ id: 'tb-id', code: 'tb', name: 'Tidebreak', color: '#111' }] }));
      expect(files.has(service.getBookPageFilePath(mkChar({ id: 'ilse', relativePath: 'ilse/ilse.md' }), 'tb-id'))).toBeTrue();
    });
  });

  describe('shared portraits', () => {
    const maraChar = (id = 'mara') => mkChar({
      id, name: 'Mara',
      thumbnails: { default: '[[img/general.png]]' },
      bookThumbnails: { b1: { default: '[[img/book-one.png]]' } },
    });

    beforeEach(() => {
      setProject(mkProject({ books: [{ id: 'b1', name: 'Book One', color: '#0F0' }, { id: 'b2', name: 'Book Two', color: '#00F' }] }));
    });

    it('shares general portraits across books without overrides, isolates book-specific portraits, and loads the right file per book', async () => {
      const mara = maraChar();
      (service as any).charactersSubject.next([mara]);

      // Pre-cached book-specific portrait stays isolated from general & other books.
      portraitCache.entries.set(`${P}/img/book-one.png`, 'blob:book-one');
      expect(service.getCachedThumbnail('mara', 'default')).toBeNull();
      expect(service.getCachedThumbnail('mara', 'default', 'b2')).toBeNull();
      expect(service.getCachedThumbnail('mara', 'default', 'b1')).toBe('blob:book-one');
      expect(service.getAllCachedThumbnails('default').has('mara')).toBeFalse();
      expect(service.getAllCachedThumbnails('default', 'b1').get('mara')).toBe('blob:book-one');

      // Loading b2 fetches general portrait and serves both general & b2 without extra loads.
      await service.loadThumbnailsForCharacters([mara], 'default', 'b2');
      expect(portraitCache.loads).toEqual([`${P}/img/general.png`]);
      expect(service.getCachedThumbnail('mara', 'default')).toBe(`blob:${P}/img/general.png`);
      expect(service.getCachedThumbnail('mara', 'default', 'b2')).toBe(`blob:${P}/img/general.png`);
      expect(service.getAllCachedThumbnails('default', 'b2').get('mara')).toBe(`blob:${P}/img/general.png`);
    });

    it('prioritizes new batches and discards stale in-flight loads after character invalidation or project switch', async () => {
      const mara = maraChar('mara');
      const ben = mkChar({ id: 'ben', thumbnails: { default: '[[img/ben.png]]' } });
      (service as any).charactersSubject.next([mara, ben]);
      (service as any).currentProjectPath = P;
      portraitCache.defer = true;

      const p1 = service.loadThumbnailsForCharacters([mara], 'default');
      const p2 = service.loadThumbnailsForCharacters([ben], 'default');
      expect(portraitCache.prioritized).toEqual([[`${P}/img/general.png`], [`${P}/img/ben.png`]]);
      portraitCache.resolvePending(`${P}/img/general.png`, 'blob:general');
      portraitCache.resolvePending(`${P}/img/ben.png`, 'blob:ben');
      await Promise.all([p1, p2]);
      expect(service.getCachedThumbnail('ben')).toBe('blob:ben');

      // Invalidated character load is discarded.
      portraitCache.entries.clear();
      const staleCharLoad = service.loadThumbnailForCharacter(mara);
      service.removeCachedThumbnailsForCharacter('mara');
      portraitCache.resolvePending(`${P}/img/general.png`, 'blob:old', false);
      expect(await staleCharLoad).toBeNull();
      expect(service.getCachedThumbnail('mara')).toBeNull();

      // Project switch discards in-flight load.
      const staleProjectLoad = service.loadThumbnailForCharacter(mara);
      project$.next({ ...mkProject(), path: '/other' });
      portraitCache.resolvePending(`${P}/img/general.png`, 'blob:old', false);
      expect(await staleProjectLoad).toBeNull();
      expect(service.getCachedThumbnail('mara')).toBeNull();
    });

    it('invalidates overwritten same-name portraits but keeps shared old portraits when one character switches files', async () => {
      const mara = mkChar({ id: 'mara', thumbnails: { default: '[[img/shared.png]]' } });
      const ben = mkChar({ id: 'ben', thumbnails: { default: '[[img/shared.png]]' } });
      (service as any).charactersSubject.next([mara, ben]);
      portraitCache.entries.set(`${P}/img/shared.png`, 'blob:old');

      // Switching mara to a different file keeps shared.png cached for ben.
      await service.updateCharacter('mara', { thumbnails: { default: '[[img/new.png]]' }, bookThumbnails: {} });
      expect(portraitCache.invalidated).toEqual([]);
      expect(service.getCachedThumbnail('mara')).toBeNull();
      expect(service.getCachedThumbnail('ben')).toBe('blob:old');

      // Overwriting ben's portrait under the same filename invalidates it in the shared cache.
      const updated = await service.updateCharacter('ben', { thumbnails: { default: '[[img/shared.png]]' }, bookThumbnails: {} });
      expect(portraitCache.invalidated).toEqual([`${P}/img/shared.png`]);
      expect(service.getCachedThumbnail('ben')).toBeNull();
      await service.loadThumbnailForCharacter(updated!, 'default');
      expect(service.getCachedThumbnail('ben')).toBe(`blob:${P}/img/shared.png`);
    });
  });
});
