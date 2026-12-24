import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { Book, Character, Project } from '../../core/interfaces';
import {
  CharacterEditDialogService, CharacterService, MetadataService, NotificationService,
} from '../../core/services';
import { CharacterDuplicateService } from '../../core/services/character-duplicate.service';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { characterFilterTestProviders } from '../../core/services/character-filter.testing';
import { ModalService } from '../../core/services/modal.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { TrashStagingError } from '../../core/trash/trash-record-id';
import { CharacterFilterOptions, resolveCharacterFilterPreset } from '../../core/utils/character-filter.utils';
import { SavedFiltersComponent } from '../../shared/saved-filters/saved-filters.component';
import { CharacterListComponent } from './character-list.component';
import { CharacterListScrollService } from './views/character-list-scroll.service';

const makeChar = (id: string, name: string, extra: Partial<Character> = {}): Character => ({
  id, name, category: 'crew', tags: [], books: [], prompts: [], content: '',
  relativePath: `${id}/${id}.md`, filePath: `/project/characters/${id}/${id}.md`,
  created: new Date(0), modified: new Date(0), ...extra,
});
const keyEvent = (key: string, opts: Partial<KeyboardEvent> & { target?: EventTarget | null } = {}): KeyboardEvent => ({
  key, ctrlKey: false, altKey: false, metaKey: false, preventDefault: jasmine.createSpy(),
  target: opts.target ?? document.createElement('div'), ...opts,
} as unknown as KeyboardEvent);

describe('CharacterListComponent', () => {
  const createUnit = (overrides: Record<string, any> = {}): any => Object.assign(Object.create(CharacterListComponent.prototype), {
    collection: 'characters', allCharacters: [], filteredCharacters: [], categories: [], tags: [], books: [], casts: [], houses: [],
    enabledCategoryIds: [], disabledCategoryIds: [], searchTerm: '', selectedBook: '', selectedTags: [],
    selectedCast: '', selectedHouse: '', selectedPictureFilter: '', povOnly: false,
    groupBy: 'none', groupedCharacters: [], groupedByTag: [], groupedByCast: [], groupedByBook: [], selectedCharacterIndex: -1,
    editCharacter: jasmine.createSpy(), createNewCharacter: jasmine.createSpy(),
    toggleViewMode: jasmine.createSpy(), scrollToSelectedCharacter: jasmine.createSpy(),
    recomputePovBadgeState: jasmine.createSpy(), syncCacheFromService: () => undefined,
    loadThumbnailDataUrls: async () => undefined, recomputeGroups: () => undefined, updateCategoryDropListIds: () => undefined,
    ...overrides,
  });

  describe('book scope in URL', () => {
    const project: Project = { path: '/fake/character-book-scope', metadata: {
      projectName: 'Rook', version: '1', categories: [{ id: 'crew', name: 'Crew', color: '' }], tags: [], settings: { defaultCategory: 'crew' },
      books: [{ id: 'wake', name: 'The Wake', color: '' }, { id: 'fog', name: 'The Fog', color: '' }, { id: 'swell', name: 'The Swell', color: '' }],
    } };
    const active = [
      makeChar('wake-crew', 'Wake sailor', { tags: ['ship'], books: ['wake'] }),
      makeChar('fog-crew', 'Fog sailor', { tags: ['ship'], books: ['fog'] }),
      makeChar('fog-guest', 'Fog guest', { tags: ['ship'], books: ['fog'] }),
      makeChar('swell-crew', 'Swell sailor', { tags: ['ship'], books: ['swell'] }),
    ];
    const lore = [makeChar('wake-lore', 'Wake history', { tags: ['ship'], books: ['wake'] }), makeChar('fog-lore', 'Fog history', { tags: ['ship'], books: ['fog'] })];
    const drafts = [makeChar('wake-draft', 'Wake draft', { tags: ['ship'], books: ['wake'] }), makeChar('fog-draft', 'Fog draft', { tags: ['ship'], books: ['fog'] })];
    let harness: RouterTestingHarness;
    let filters: CharacterFilterService;
    let router: Router;
    let previousStorage: Record<string, string>;

    beforeEach(async () => {
      previousStorage = Object.fromEntries(Object.entries(localStorage));
      localStorage.clear();
      TestBed.configureTestingModule({ providers: [
        provideRouter([{ path: 'characters', component: CharacterListComponent }]),
        ...characterFilterTestProviders(new BehaviorSubject<Project | null>(project)),
        { provide: CharacterService, useValue: {
          getCharacters: () => of(active), getLoreFigures: () => of(lore), getDrafts: () => of(drafts),
          loadCharacters: async () => undefined, loadThumbnailsForCharacters: async () => undefined,
          getAllCachedThumbnails: () => new Map(), getCachedThumbnailModTime: () => undefined,
        } },
        ...[CharacterDuplicateService, CharacterEditDialogService, MetadataService, NotificationService, ModalService].map(provide => ({ provide, useValue: {} })),
      ] }).overrideComponent(CharacterListComponent, { set: { template: `
        <app-character-filter [sidebar]="true" [books]="books" [selectedBook]="selectedBook" (bookChange)="onBookChange($event)" />
      ` } });
      filters = TestBed.inject(CharacterFilterService);
      filters.patch('characters', { searchTerm: 'sailor', selectedTags: ['ship'], selectedBook: 'wake' });
      filters.patch('lore', { searchTerm: 'history', selectedBook: 'wake' });
      filters.patch('drawer', { searchTerm: 'draft', selectedBook: 'wake' });
      router = TestBed.inject(Router);
      harness = await RouterTestingHarness.create();
    });

    afterEach(() => { localStorage.clear(); Object.entries(previousStorage).forEach(([k, v]) => localStorage.setItem(k, v)); });
    const open = (url: string) => harness.navigateByUrl(url, CharacterListComponent);
    const ids = (c: CharacterListComponent) => c.filteredCharacters.map(ch => ch.id);

    it('overrides effective book from query, retains scope across collections/counts, and updates via filter/All/clear', async () => {
      const saved = filters.get('characters');
      const component = await open('/characters?book=fog');
      expect(ids(component)).toEqual(['fog-crew']);
      expect(await firstValueFrom(component.collectionCounts$)).toEqual({ characters: 2, lore: 1, drawer: 1 });
      expect(await open('/characters?book=swell')).toBe(component);
      expect(ids(component)).toEqual(['swell-crew']);
      expect(filters.get('characters')).toEqual(saved);
      expect(ids(await open('/characters'))).toEqual(['wake-crew']);
      expect((await open('/characters?book=missing')).selectedBook).toBe('wake');

      await open('/characters?book=fog');
      component.setCollection('lore');
      await harness.fixture.whenStable();
      expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'fog', lore: 'true' });
      expect(ids(component)).toEqual(['fog-lore']);
      component.setCollection('drawer');
      await harness.fixture.whenStable();
      expect(ids(component)).toEqual(['fog-draft']);
      component.setCollection('characters');
      await harness.fixture.whenStable();

      await open('/characters?book=fog&view=prompts');
      component.onBookChange('swell');
      await harness.fixture.whenStable();
      expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'swell', view: 'prompts' });
      component.onBookChange('');
      await harness.fixture.whenStable();
      expect(router.parseUrl(router.url).queryParams).toEqual({ view: 'prompts' });

      await open('/characters?book=fog');
      expect(component.activeFilterCount).toBe(2);
      component.clearFilters();
      await harness.fixture.whenStable();
      expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'fog' });
      expect(component.activeFilterCount).toBe(0);
      expect(ids(component)).toEqual(['fog-guest', 'fog-crew']);

      await open('/characters?book=wake');
      harness.routeNativeElement!.querySelector<HTMLButtonElement>('.section-book .single-select-options button')!.click();
      await harness.fixture.whenStable();
      expect(router.parseUrl(router.url).queryParams).toEqual({});
      expect(component.selectedBook).toBe('');
    });
  });

  it('isolates collection filters, strips legacy view keys, and persists shared view preferences', () => {
    const prefix = 'characterCollectionFilters:/test/lore-filters:';
    const prefKeys = ['characterGroupBy', 'characterSortBy', 'characterSortDirection', 'characterViewMode', 'characterColumns', 'galleryThumbnailSize'];
    const prevPrefs = prefKeys.map(k => localStorage.getItem(k));
    try {
      const project = { path: '/test/lore-filters', metadata: {} } as Project;
      TestBed.configureTestingModule({ providers: characterFilterTestProviders(new BehaviorSubject<Project | null>(project)) });
      const filters = TestBed.inject(CharacterFilterService);
      const component = createUnit({
        currentProject: project, characterFilters: filters, categories: [{ id: 'people' }],
        searchTerm: 'Hero', groupBy: 'category', sortBy: 'name', sortDirection: 'desc', viewMode: 'list', columns: 1, galleryThumbnailSize: 'big',
      });
      const save = () => filters.set(component.collection, component.captureFilters());
      const restore = () => component.restoreCollectionFilters(filters.get(component.collection));

      save();
      component.collection = 'lore'; restore();
      expect(component.searchTerm).toBe('');
      component.searchTerm = 'Founder'; save();
      component.collection = 'characters'; restore();
      expect(component.searchTerm).toBe('Hero');

      localStorage.setItem(prefix + 'lore', JSON.stringify({ searchTerm: 'Founder', groupBy: 'none', viewMode: 'grid' }));
      component.collection = 'lore'; restore();
      expect(component.groupBy).toBe('category');
      expect(component.viewMode).toBe('list');
      save();
      expect(JSON.parse(localStorage.getItem(prefix + 'lore')!).viewMode).toBeUndefined();

      component.preferences = new PreferencesService();
      component.applyFilters = jasmine.createSpy();
      component.setGroupBy('tag');
      component.setViewMode('gallery');
      component.setColumns(2);
      component.setGalleryThumbnailSize('small');
      component.collection = 'drawer'; restore();
      expect(component.groupBy).toBe('tag');
      const next = new PreferencesService();
      expect(next.getViewMode()).toBe('gallery');
      expect(next.getColumns()).toBe(2);
    } finally {
      ['characters', 'lore', 'drawer'].forEach(c => localStorage.removeItem(prefix + c));
      prefKeys.forEach((k, i) => prevPrefs[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, prevPrefs[i]!));
    }
  });

  it('filters/groups/presets book-specific tags and toggles current-book quick filter', () => {
    const tags = [{ id: 'noble', name: 'Noble', color: '#eee' }, { id: 'tide', name: 'Tide Touched', color: '#088' }, { id: 'main-only', name: 'Main Only', color: '#777' }];
    const books: Book[] = [{ id: 'tidebreak', name: 'Tidebreak', color: '' }];
    const ilse = makeChar('ilse', 'Ilse', { category: '', tags: ['noble', 'main-only'], books: ['tidebreak'], bookTags: { tidebreak: ['tide', 'noble'] } });
    const saffi = makeChar('saffi', 'Saffi', { category: '', tags: ['tide'], books: ['tidebreak'] });
    const bookOnly = makeChar('book-only', 'Book Only', { category: '', tags: [], books: ['tidebreak'], bookTags: { tidebreak: ['noble'] } });
    const component = createUnit({
      allCharacters: [saffi, ilse, bookOnly], books, tags,
      metadataHelper: { getCategoryName: () => '', getCategoryColor: () => '#eee', getBookName: () => 'Tidebreak', getTagName: (id: string) => tags.find(t => t.id === id)!.name },
    });
    component.characterFilters = { set: (_c: string, f: any) => { component.restoreCollectionFilters(f); component.applyFilters(); } };

    component.selectedBook = 'tidebreak';
    component.selectedTags = ['tide'];
    expect(component.filterCharacters(component.allCharacters)).toEqual([saffi, ilse]);
    component.selectedTags = ['main-only'];
    expect(component.filterCharacters(component.allCharacters)).toEqual([]);
    component.selectedBook = '';
    expect(component.filterCharacters(component.allCharacters)).toEqual([ilse]);

    component.selectedTags = [];
    component.selectedBook = 'tidebreak';
    component.searchTerm = 'tide touched';
    expect(component.filterCharacters(component.allCharacters)).toEqual([saffi, ilse]);
    component.filteredCharacters = [ilse, bookOnly];
    expect(component.computeGroupedByTag()).toEqual([{ tagId: 'noble', characters: [ilse, bookOnly] }, { tagId: 'tide', characters: [ilse] }]);

    const { filters } = resolveCharacterFilterPreset(
      { id: 'p1', name: 'Tidebreak', filters: { selectedBook: 'tidebreak', selectedTags: ['tide'] } as any },
      { categories: [], tags, casts: [], houses: [], books },
    );
    component.characterFilters.set('characters', filters!);
    expect(component.filteredCharacters).toEqual([saffi, ilse]);

    const quick = createUnit({ currentBook: { id: 'a', name: 'Ashes of Vell', code: 'sr2', color: '#e5a855' } as Book });
    const onBookChange = spyOn(quick, 'onBookChange').and.callFake((id: string) => { quick.selectedBook = id; });
    expect(quick.currentBookLabel).toBe('sr2');
    expect(quick.currentBookName).toBe('sr2 — Ashes of Vell');
    quick.selectedBook = 'other';
    quick.toggleCurrentBookFilter();
    expect(quick.selectedBook).toBe('a');
    quick.toggleCurrentBookFilter();
    expect(quick.selectedBook).toBe('');
    quick.currentBook = null;
    onBookChange.calls.reset();
    quick.toggleCurrentBookFilter();
    expect(onBookChange).not.toHaveBeenCalled();
  });

  it('handles flat, dialog-suppressed, grouped, and multi-group occurrence keyboard navigation', () => {
    const alba = { id: 'alba', name: 'Alba' };
    const bruno = { id: 'bruno', name: 'Bruno' };
    const carla = { id: 'carla', name: 'Carla' };
    const component = createUnit({ filteredCharacters: [alba, bruno] });

    component.handleKeyboardEvent(keyEvent('ArrowDown'));
    component.handleKeyboardEvent(keyEvent('ArrowDown'));
    component.handleKeyboardEvent(keyEvent('ArrowUp'));
    component.handleKeyboardEvent(keyEvent('Enter'));
    expect(component.editCharacter).toHaveBeenCalledWith(alba);
    component.handleKeyboardEvent(keyEvent('N'));
    component.handleKeyboardEvent(keyEvent('l'));
    expect(component.createNewCharacter).toHaveBeenCalledTimes(1);
    expect(component.toggleViewMode).toHaveBeenCalledTimes(1);

    component.handleKeyboardEvent(keyEvent('n', { ctrlKey: true }));
    component.handleKeyboardEvent(keyEvent('n', { target: document.createElement('input') }));
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    document.body.appendChild(overlay);
    try { component.handleKeyboardEvent(keyEvent('n')); } finally { overlay.remove(); }
    expect(component.createNewCharacter).toHaveBeenCalledTimes(1);
    component.handleKeyboardEvent(keyEvent('n'));
    expect(component.createNewCharacter).toHaveBeenCalledTimes(2);

    const tagGroups = [{ tagId: 'brave', characters: [alba, bruno] }, { tagId: 'sly', characters: [bruno, carla] }];
    Object.assign(component, { groupBy: 'tag', groupedByTag: tagGroups, selectedCharacterIndex: -1 });
    expect(component.getGroupNavOffset(1)).toBe(2);
    for (const expectedId of ['alba', 'bruno', 'bruno', 'carla']) {
      component.handleKeyboardEvent(keyEvent('ArrowDown'));
      let hits = 0; let offset = 0;
      for (const g of tagGroups) { g.characters.forEach((_, i) => { if (component.isNavOccurrenceHighlighted(offset, i)) hits++; }); offset += g.characters.length; }
      expect(hits).toBe(1);
      expect(component.selectedCharacterId).toBe(expectedId);
    }
    component.handleKeyboardEvent(keyEvent('ArrowDown'));
    expect(component.selectedCharacterIndex).toBe(0);
    Object.assign(component, { groupBy: 'cast', groupedByCast: [{ castId: 'c1', characters: [alba] }, { castId: 'c2', characters: [bruno] }] });
    expect(component.getNavigationCharacters().map((c: any) => c.id)).toEqual(['alba', 'bruno']);
  });

  it('routes stale category/tag metadata into Uncategorized/Untagged and handles category/collection/book drops', async () => {
    const mara = makeChar('mara', 'mara', { category: 'main', tags: ['magic'] });
    const ilse = makeChar('ilse', 'ilse', { category: 'antagonist', tags: ['magic'] });
    const saffi = makeChar('saffi', 'saffi', { category: 'supporting', tags: ['deleted'] });
    const orin = makeChar('orin', 'orin', { category: '', tags: ['deleted', 'magic'] });
    const tova = makeChar('tova', 'tova', { category: 'main', tags: [], bookCategories: { b1: 'antagonist' } });
    const updateCharacter = jasmine.createSpy('updateCharacter').and.callFake(async (id: string) => ({ id, name: id }));
    const notification = jasmine.createSpyObj('NotificationService', ['showError', 'showSuccess']);
    const component = createUnit({
      filteredCharacters: [mara, ilse, saffi, orin, tova],
      categories: [{ id: 'main', name: 'Main' }, { id: 'supporting', name: 'Supporting' }], tags: [{ id: 'magic', name: 'Magic' }],
      groupBy: 'category', isUpdatingCategory: false, characterService: { updateCharacter }, notificationService: notification,
      logger: jasmine.createSpyObj('Logger', ['error']), metadataHelper: { getCategoryName: (id: string) => id, getBookName: (id: string) => id },
      collectionDropTarget: () => null,
    });

    expect(component.computeGroupedCharacters().find((g: any) => g.categoryId === 'uncategorized').characters.map((c: Character) => c.id)).toEqual(['ilse', 'orin']);
    expect(component.computeGroupedByTag().find((g: any) => g.tagId === 'untagged').characters.map((c: Character) => c.id)).toEqual(['saffi', 'tova']);
    component.selectedBook = 'b1';
    expect(component.computeGroupedCharacters().find((g: any) => g.categoryId === 'uncategorized').characters.map((c: Character) => c.id)).toContain('tova');
    component.filteredCharacters = [mara];
    expect(component.computeGroupedCharacters().map((g: any) => g.categoryId)).toEqual(['main']);
    component.selectedBook = '';
    expect(component.computeGroupedCharacters().map((g: any) => g.categoryId)).toEqual(['main', 'uncategorized']);
    component.collection = 'lore';
    expect(component.computeGroupedCharacters().map((g: any) => g.categoryId)).toEqual(['main']);

    const same = {};
    await component.onCategoryDrop({ item: { data: ilse }, container: same, previousContainer: same } as any, 'uncategorized');
    expect(updateCharacter).not.toHaveBeenCalled();

    component.collectionDropTarget = () => 'lore';
    await component.onCategoryDrop({ item: { data: ilse }, container: {}, previousContainer: {} } as any, 'main');
    expect(updateCharacter).toHaveBeenCalledWith('ilse', { lore: true });

    updateCharacter.calls.reset();
    component.collectionDropTarget = () => 'characters';
    await component.onCategoryDrop({ item: { data: { ...orin, lore: true } }, container: {}, previousContainer: {} } as any, 'main');
    expect(updateCharacter).toHaveBeenCalledWith('orin', { lore: false, category: 'uncategorized' });

    updateCharacter.calls.reset();
    component.collectionDropTarget = () => null;
    component.selectedBook = 'b1';
    expect(component.isCategoryDragDropEnabled()).toBeTrue();
    const vera = makeChar('vera', 'vera', { category: 'main', books: ['b1'], bookCategories: { b0: 'main' } });
    await component.onCategoryDrop({ item: { data: vera }, container: {}, previousContainer: {} } as any, 'supporting');
    await component.onCategoryDrop({ item: { data: { ...vera, bookCategories: { b0: 'main', b1: 'supporting' } } }, container: {}, previousContainer: {} } as any, 'main');
    expect(updateCharacter.calls.allArgs()).toEqual([['vera', { bookCategories: { b0: 'main', b1: 'supporting' } }], ['vera', { bookCategories: { b0: 'main' } }]]);
    updateCharacter.calls.reset();
    await component.onCategoryDrop({ item: { data: vera }, container: {}, previousContainer: {} } as any, 'uncategorized');
    await component.onCategoryDrop({ item: { data: makeChar('nell', 'nell', { category: 'main', books: [] }) }, container: {}, previousContainer: {} } as any, 'supporting');
    expect(updateCharacter).not.toHaveBeenCalled();
    expect(notification.showError).toHaveBeenCalledTimes(2);
  });

  it('resolves book pictures with stale-load guard, restores progressive scroll, and handles delete errors', async () => {
    const casimir = makeChar('casimir', 'Casimir', {
      thumbnails: { realistic: 'images/main.png', illustrated: 'images/drawing.png' }, bookThumbnails: { first: { realistic: 'images/first.png' } },
    });
    const readImage = jasmine.createSpy().and.callFake(async (p: string) => `data:${p}`);
    const entries = new Map<string, string>();
    const service: any = Object.assign(Object.create(CharacterService.prototype), {
      thumbnailDataUrls: new Map(), thumbnailModificationTimes: new Map(), thumbnailPaths: new Map(),
      thumbnailEpoch: 0, thumbnailVersionSeq: 0, thumbnailCharacterVersions: new Map(), thumbnailPathVersions: new Map(),
      charactersSubject: new BehaviorSubject([casimir]), loreSubject: new BehaviorSubject([]), draftsSubject: new BehaviorSubject([]),
      projectService: { getCurrentProject: () => ({ path: '/project' }), getDefaultCharacterStyle: () => 'realistic' },
      electronService: { getImageAsDataUrl: readImage }, logger: { error: jasmine.createSpy() },
      portraitCache: {
        load: (p: string) => entries.has(p) ? Promise.resolve(entries.get(p)) : Promise.resolve(readImage(p)).then((u: string) => { if (u) entries.set(p, u); return u; }),
        peek: (p: string) => entries.get(p) ?? null, invalidate: (p: string) => entries.delete(p), prioritize: () => undefined,
      },
    });
    const pic = createUnit({
      characterService: service, selectedCharacterStyle: 'realistic', selectedBook: 'first', allCharacters: [casimir],
      thumbnailDataUrls: new Map(), thumbnailModificationTimes: new Map(), cdr: { detectChanges: jasmine.createSpy() }, applyFilters: jasmine.createSpy(),
      loadThumbnailDataUrls: (CharacterListComponent.prototype as any).loadThumbnailDataUrls,
      syncCacheFromService: (CharacterListComponent.prototype as any).syncCacheFromService,
    });
    pic.characterFilters = { patch: (_c: string, { selectedBook }: { selectedBook: string }) => { pic.selectedBook = selectedBook; pic.refreshBookFilters(); } };

    await pic.loadThumbnailDataUrls([casimir]);
    expect(pic.getCharacterThumbnailDataUrl(casimir)).toBe('data:/project/images/first.png');
    pic.selectedCharacterStyle = 'sketch';
    await pic.loadThumbnailDataUrls([casimir]);
    expect(pic.getCharacterThumbnailDataUrl(casimir)).toBeNull();

    let finishFirst!: (v: string) => void;
    entries.clear();
    service.thumbnailDataUrls.clear();
    service.thumbnailPaths.clear();
    service.thumbnailModificationTimes.clear();
    pic.selectedCharacterStyle = 'realistic';
    readImage.and.callFake((p: string) => p.endsWith('/first.png') ? new Promise<string>(r => { finishFirst = r; }) : Promise.resolve(`data:${p}`));
    const firstLoad = pic.loadThumbnailDataUrls([casimir]);
    pic.onBookChange('second');
    expect(pic.getCharacterThumbnailDataUrl(casimir)).toBeNull();
    await pic.loadThumbnailDataUrls([casimir]);
    finishFirst('data:late');
    await firstLoad;
    expect(pic.getCharacterThumbnailDataUrl(casimir)).toBe('data:/project/images/main.png');
    localStorage.removeItem('characterSelectedBook');

    const el = document.createElement('div');
    let top = 0; let max = 0;
    Object.defineProperty(el, 'scrollTop', { get: () => top, set: v => (top = Math.min(v, max)) });
    const scroll = createUnit({ scrollableContentRef: { nativeElement: el }, scrollState: new CharacterListScrollService(), currentProject: { path: '/a' }, pendingNavScroll: -1, restoringScroll: null });
    const key = scroll.scrollStateKey();
    scroll.scrollState.positions.set(key, 1200);
    scroll.ngAfterViewInit();
    max = 600; scroll.restoreScroll(); expect(top).toBe(600);
    max = 1600; scroll.restoreScroll(); expect(top).toBe(1200);
    scroll.pendingNavScroll = 42;
    const card = document.createElement('div');
    card.className = 'character-item'; card.dataset['navIndex'] = '42'; card.scrollIntoView = jasmine.createSpy();
    el.append(card);
    scroll.scrollPendingSelection();
    expect(card.scrollIntoView).toHaveBeenCalled();

    const deleteCharacter = jasmine.createSpy('deleteCharacter');
    const notification = jasmine.createSpyObj('NotificationService', ['showSuccess', 'showError']);
    const del = createUnit({ characterService: { deleteCharacter }, notificationService: notification, modalService: { confirm: jasmine.createSpy().and.resolveTo(true) }, logger: jasmine.createSpyObj('Logger', ['error']) });
    const ev = { stopPropagation: jasmine.createSpy() } as any;
    deleteCharacter.and.rejectWith(new Error('No project'));
    await del.deleteCharacter(casimir, ev);
    expect(notification.showError).toHaveBeenCalledOnceWith('No project');
    notification.showError.calls.reset();
    deleteCharacter.and.rejectWith(new TrashStagingError('already toasted'));
    await del.deleteCharacter(casimir, ev);
    expect(notification.showError).not.toHaveBeenCalled();
  });

  it('saves, applies, updates, renames, deletes filter presets and handles removed criteria', async () => {
    const previousStorage = Object.fromEntries(Object.entries(localStorage));
    localStorage.clear();
    try {
      const project: Project = { path: '/test/presets', metadata: {
        projectName: 'Rook', version: '1', categories: [], tags: [{ id: 'magic', name: 'Magic', color: '#111' }],
        books: [{ id: 'book-2', name: 'Second book', color: '#222' }], characterFilterPresets: [], settings: { defaultCategory: 'guest' },
      } as any };
      const options: CharacterFilterOptions = { categories: [], tags: project.metadata.tags, books: project.metadata.books!, casts: [], houses: [] };
      TestBed.configureTestingModule({ imports: [SavedFiltersComponent], providers: [...characterFilterTestProviders(new BehaviorSubject<Project | null>(project))] });
      const filters = TestBed.inject(CharacterFilterService);
      const fixture: ComponentFixture<SavedFiltersComponent> = TestBed.createComponent(SavedFiltersComponent);
      const component = fixture.componentInstance;
      fixture.componentRef.setInput('collection', 'characters');
      fixture.componentRef.setInput('options', options);
      const presets = () => project.metadata.characterFilterPresets ?? [];
      const render = async () => { fixture.detectChanges(); await fixture.whenStable(); await new Promise(r => setTimeout(r)); fixture.detectChanges(); };

      filters.patch('characters', { selectedBook: 'book-2', selectedTags: ['magic'] });
      await render();
      await component.save();
      expect(presets()[0].name).toBe('Magic, Second book');
      component.editName.set('Book 2 magic');
      await component.commitRename(presets()[0]);

      filters.patch('characters', { selectedTags: [], selectedBook: '', selectedPromptFilter: 'with' });
      await render();
      await component.save();
      component.editName.set('Has prompts');
      await component.commitRename(presets()[1]);

      component.apply(presets()[0]);
      expect(filters.get('characters').selectedBook).toBe('book-2');
      filters.patch('characters', { selectedTags: ['magic', 'temp'] });
      component.apply(presets()[1]);
      expect(presets()[0].filters.selectedTags).toEqual(['magic']);
      await component.remove(presets()[1]);
      expect(presets().map(p => p.name)).toEqual(['Book 2 magic']);

      fixture.componentRef.setInput('options', { ...options, books: [] });
      fixture.detectChanges();
      filters.patch('characters', { selectedBook: 'other', selectedPromptFilter: 'with' });
      component.apply(presets()[0]);
      expect(component.notice()).toContain('Book "Second book"');
      expect(filters.get('characters').selectedTags).toEqual(['magic']);

      fixture.componentRef.setInput('options', { ...options, books: [], tags: [] });
      fixture.detectChanges();
      filters.patch('characters', { selectedPromptFilter: 'with', selectedTags: [] });
      component.apply(presets()[0]);
      expect(component.notice()).toContain('Current filters were kept.');
      expect(filters.get('characters').selectedPromptFilter).toBe('with');
    } finally { localStorage.clear(); Object.entries(previousStorage).forEach(([k, v]) => localStorage.setItem(k, v)); }
  });
});
