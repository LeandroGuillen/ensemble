import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { Character } from '../interfaces/character.interface';
import { Project } from '../interfaces/project.interface';
import { CastService } from './cast.service';
import { CharacterService } from './character.service';
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { PlotBoardService } from './plot-board.service';
import { PortraitCacheService } from './portrait-cache.service';
import { ProjectService } from './project.service';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { UndoDeleteService } from './undo-delete.service';

class FakePortraitCache {
  entries = new Map<string, string>();
  pending = new Map<string, (value: string | null) => void>();
  loads: string[] = [];
  invalidated: string[] = [];
  prioritized: string[][] = [];
  defer = false;

  peek(path: string): string | null {
    return this.entries.get(path) ?? null;
  }

  load(path: string): Promise<string | null> {
    this.loads.push(path);
    const cached = this.entries.get(path);
    if (cached) return Promise.resolve(cached);
    if (this.defer) {
      return new Promise((resolve) => { this.pending.set(path, resolve); });
    }
    const url = `blob:${path}`;
    this.entries.set(path, url);
    return Promise.resolve(url);
  }

  invalidate(path: string): void {
    this.invalidated.push(path);
    this.entries.delete(path);
  }

  prioritize(paths: string[]): void {
    this.prioritized.push(paths);
  }

  resolvePending(path: string, value: string | null, cache = true): void {
    if (cache && value) this.entries.set(path, value);
    const resolve = this.pending.get(path);
    this.pending.delete(path);
    resolve?.(value);
  }
}

describe('CharacterService shared portraits', () => {
  let service: CharacterService;
  let electron: jasmine.SpyObj<ElectronService>;
  let project$: BehaviorSubject<Project | null>;
  let cache: FakePortraitCache;
  const project: Project = {
    path: '/project',
    metadata: {
      projectName: 'Test',
      version: '1.0.0',
      categories: [{ id: 'main', name: 'Main', color: '#f00' }],
      tags: [],
      casts: [],
      books: [
        { id: 'b1', name: 'Book One', color: '#0f0' },
        { id: 'b2', name: 'Book Two', color: '#00f' },
      ],
      settings: { defaultCategory: 'main' },
    },
  };

  function character(id = 'mara'): Character {
    return {
      id,
      name: 'Mara',
      category: 'main',
      tags: [],
      books: [],
      prompts: [],
      content: '',
      created: new Date('2025-01-01T00:00:00Z'),
      modified: new Date('2025-01-02T00:00:00Z'),
      relativePath: `${id}/${id}.md`,
      filePath: `/project/characters/${id}/${id}.md`,
      thumbnails: { default: '[[img/general.png]]' },
      bookThumbnails: { b1: { default: '[[img/book-one.png]]' } },
    };
  }

  beforeEach(() => {
    project$ = new BehaviorSubject<Project | null>(project);
    cache = new FakePortraitCache();
    electron = jasmine.createSpyObj('ElectronService', [
      'writeFileAtomic',
      'fileExists',
      'moveDirectory',
      'getFileStats',
    ]);
    electron.writeFileAtomic.and.resolveTo({ success: true });
    electron.fileExists.and.resolveTo(false);
    electron.moveDirectory.and.resolveTo({ success: true });

    const projectService = jasmine.createSpyObj('ProjectService', [
      'getCurrentProject',
      'getCharactersFolderPath',
      'getDefaultCharacterStyle',
      'getCharacterStyles',
    ], { currentProject$: project$.asObservable() });
    projectService.getCurrentProject.and.returnValue(project);
    projectService.getCharactersFolderPath.and.returnValue('/project/characters');
    projectService.getDefaultCharacterStyle.and.returnValue('default');
    projectService.getCharacterStyles.and.returnValue([{ id: 'default', name: 'Default' }]);

    const fileWatcher = jasmine.createSpyObj('FileWatcherService', [], {
      fileChanges$: new Subject(),
    });
    const cleanup = jasmine.createSpyObj('ReferenceCleanupService', [
      'rememberPromptLinkName',
      'removeDraftReferences',
      'removeCharacterReferences',
    ]);
    cleanup.rememberPromptLinkName.and.resolveTo();
    cleanup.removeDraftReferences.and.resolveTo({ characterId: '', bookPovs: { characterId: '', removals: [] }, casts: { characterId: '', removals: [] }, houses: { characterId: '', removals: [] }, pinboards: { characterId: '', removals: [] }, plotThreads: { characterId: '', removals: [] } });
    cleanup.removeCharacterReferences.and.resolveTo({ characterId: '', bookPovs: { characterId: '', removals: [] }, casts: { characterId: '', removals: [] }, houses: { characterId: '', removals: [] }, pinboards: { characterId: '', removals: [] }, plotThreads: { characterId: '', removals: [] } });

    TestBed.configureTestingModule({
      providers: [
        CharacterService,
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: projectService },
        { provide: FileWatcherService, useValue: fileWatcher },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error', 'warn']) },
        { provide: PlotBoardService, useValue: jasmine.createSpyObj('PlotBoardService', ['remapCharacterIdsAcrossProject']) },
        { provide: CastService, useValue: jasmine.createSpyObj('CastService', ['remapCharacterIds']) },
        { provide: ReferenceCleanupService, useValue: cleanup },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
        { provide: UndoDeleteService, useValue: jasmine.createSpyObj('UndoDeleteService', ['register', 'dismissAll']) },
        { provide: PortraitCacheService, useValue: cache },
      ],
    });
    service = TestBed.inject(CharacterService);
  });

  it('returns a portrait already cached for another book without loading it again', () => {
    (service as any).charactersSubject.next([character()]);
    cache.entries.set('/project/img/general.png', 'blob:general');

    expect(service.getCachedThumbnail('mara', 'default')).toBe('blob:general');
    expect(service.getCachedThumbnail('mara', 'default', 'b2')).toBe('blob:general');
    expect(cache.loads).toEqual([]);
    expect(service.getAllCachedThumbnails('default').get('mara')).toBe('blob:general');
    expect(service.getAllCachedThumbnails('default', 'b2').get('mara')).toBe('blob:general');
    expect(cache.loads).toEqual([]);
  });

  it('keeps a book-specific portrait out of the general view and other books', () => {
    (service as any).charactersSubject.next([character()]);
    cache.entries.set('/project/img/book-one.png', 'blob:book-one');

    expect(service.getCachedThumbnail('mara', 'default')).toBeNull();
    expect(service.getCachedThumbnail('mara', 'default', 'b2')).toBeNull();
    expect(service.getCachedThumbnail('mara', 'default', 'b1')).toBe('blob:book-one');
    expect(service.getAllCachedThumbnails('default').has('mara')).toBeFalse();
    expect(service.getAllCachedThumbnails('default', 'b2').has('mara')).toBeFalse();
    expect(service.getAllCachedThumbnails('default', 'b1').get('mara')).toBe('blob:book-one');
  });

  it('loads the general file for a book without its own picture and its own file for a book with one', async () => {
    const mara = character();
    (service as any).charactersSubject.next([mara]);

    await service.loadThumbnailsForCharacters([mara], 'default', 'b2');
    expect(cache.loads).toEqual(['/project/img/general.png']);
    expect(service.getCachedThumbnail('mara', 'default')).toBe('blob:/project/img/general.png');
    expect(service.getCachedThumbnail('mara', 'default', 'b2')).toBe('blob:/project/img/general.png');

    await service.loadThumbnailsForCharacters([mara], 'default', 'b1');
    expect(cache.loads).toEqual(['/project/img/general.png', '/project/img/book-one.png']);
    expect(service.getCachedThumbnail('mara', 'default', 'b1')).toBe('blob:/project/img/book-one.png');
    expect(service.getCachedThumbnail('mara', 'default')).toBe('blob:/project/img/general.png');
    expect(service.getCachedThumbnail('mara', 'default', 'b2')).toBe('blob:/project/img/general.png');
  });

  it('prioritizes each new batch of requested portraits', async () => {
    const mara = character('mara');
    const ben = character('ben');
    ben.thumbnails = { default: '[[img/ben.png]]' };
    ben.bookThumbnails = undefined;
    cache.defer = true;
    (service as any).charactersSubject.next([mara, ben]);

    const first = service.loadThumbnailsForCharacters([mara], 'default');
    const second = service.loadThumbnailsForCharacters([ben], 'default');

    expect(cache.prioritized).toEqual([
      ['/project/img/general.png'],
      ['/project/img/ben.png'],
    ]);
    expect(cache.loads).toEqual(['/project/img/general.png', '/project/img/ben.png']);
    cache.resolvePending('/project/img/general.png', 'blob:general');
    cache.resolvePending('/project/img/ben.png', 'blob:ben');
    await Promise.all([first, second]);
    expect(service.getCachedThumbnail('mara')).toBe('blob:general');
    expect(service.getCachedThumbnail('ben')).toBe('blob:ben');
  });

  it('does not bring back a portrait load invalidated for that character', async () => {
    const mara = character();
    (service as any).charactersSubject.next([mara]);
    cache.defer = true;
    const loading = service.loadThumbnailForCharacter(mara);

    service.removeCachedThumbnailsForCharacter(mara.id);
    cache.resolvePending('/project/img/general.png', 'blob:old', false);

    expect(await loading).toBeNull();
    expect(service.getCachedThumbnail(mara.id)).toBeNull();
  });

  it('does not bring back a portrait load after the project changed', async () => {
    const mara = character();
    (service as any).charactersSubject.next([mara]);
    (service as any).currentProjectPath = '/project';
    cache.defer = true;
    const loading = service.loadThumbnailForCharacter(mara);

    project$.next({ ...project, path: '/other' });
    cache.resolvePending('/project/img/general.png', 'blob:old', false);

    expect(await loading).toBeNull();
    expect(service.getCachedThumbnail(mara.id)).toBeNull();
  });

  it('refreshes an overwritten picture under the same name for every consumer', async () => {
    const mara = character();
    (service as any).charactersSubject.next([mara]);
    cache.entries.set('/project/img/general.png', 'blob:old');
    expect(service.getCachedThumbnail('mara')).toBe('blob:old');

    const updated = await service.updateCharacter('mara', {
      thumbnails: { default: '[[img/general.png]]' },
      bookThumbnails: {},
    });

    expect(updated).not.toBeNull();
    expect(cache.invalidated).toEqual(['/project/img/general.png']);
    expect(service.getCachedThumbnail('mara')).toBeNull();

    await service.loadThumbnailForCharacter(updated!, 'default');
    expect(service.getCachedThumbnail('mara')).toBe('blob:/project/img/general.png');
  });

  it('keeps a shared old picture available when a character switches to another file', async () => {
    const mara = character('mara');
    const ben = character('ben');
    mara.thumbnails = { default: '[[img/old.png]]' };
    mara.bookThumbnails = undefined;
    ben.thumbnails = { default: '[[img/old.png]]' };
    ben.bookThumbnails = undefined;
    (service as any).charactersSubject.next([mara, ben]);
    cache.entries.set('/project/img/old.png', 'blob:old');
    expect(service.getCachedThumbnail('mara')).toBe('blob:old');
    expect(service.getCachedThumbnail('ben')).toBe('blob:old');

    const updated = await service.updateCharacter('mara', {
      thumbnails: { default: '[[img/new.png]]' },
      bookThumbnails: {},
    });

    expect(updated).not.toBeNull();
    expect(cache.invalidated).toEqual([]);
    expect(cache.peek('/project/img/old.png')).toBe('blob:old');
    expect(service.getCachedThumbnail('mara')).toBeNull();
    expect(service.getCachedThumbnail('ben')).toBe('blob:old');
  });
});
