import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { Character, Project } from '../../core/interfaces';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { characterFilterTestProviders } from '../../core/services/character-filter.testing';
import {
  CharacterEditDialogService, CharacterService, MetadataService, NotificationService,
} from '../../core/services';
import { CharacterDuplicateService } from '../../core/services/character-duplicate.service';
import { ModalService } from '../../core/services/modal.service';
import { CharacterListComponent } from './character-list.component';

describe('Characters book scope in the URL', () => {
  const project: Project = { path: '/fake/character-book-scope', metadata: {
    projectName: 'Rook', version: '1', categories: [{ id: 'crew', name: 'Crew', color: '' }], tags: [], settings: { defaultCategory: 'crew' },
    books: [{ id: 'wake', name: 'The Wake', color: '' }, { id: 'fog', name: 'The Fog', color: '' }, { id: 'swell', name: 'The Swell', color: '' }],
  } };
  const record = (id: string, name: string, book: string): Character => ({
    id, name, category: 'crew', tags: ['ship'], books: [book], prompts: [], content: '',
    relativePath: '', filePath: '', created: new Date(0), modified: new Date(0),
  });
  const active = [record('wake-crew', 'Wake sailor', 'wake'), record('fog-crew', 'Fog sailor', 'fog'),
    record('fog-guest', 'Fog guest', 'fog'), record('swell-crew', 'Swell sailor', 'swell')];
  const lore = [record('wake-lore', 'Wake history', 'wake'), record('fog-lore', 'Fog history', 'fog')];
  const drafts = [record('wake-draft', 'Wake draft', 'wake'), record('fog-draft', 'Fog draft', 'fog')];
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
      { provide: CharacterDuplicateService, useValue: {} },
      { provide: CharacterEditDialogService, useValue: {} },
      { provide: MetadataService, useValue: {} },
      { provide: NotificationService, useValue: {} },
      { provide: ModalService, useValue: {} },
    ] }).overrideComponent(CharacterListComponent, { set: { template: `
      <app-character-filter [sidebar]="true" [books]="books" [selectedBook]="selectedBook"
        (bookChange)="onBookChange($event)" />
    ` } });
    filters = TestBed.inject(CharacterFilterService);
    filters.patch('characters', { searchTerm: 'sailor', selectedTags: ['ship'], selectedBook: 'wake' });
    filters.patch('lore', { searchTerm: 'history', selectedBook: 'wake' });
    filters.patch('drawer', { searchTerm: 'draft', selectedBook: 'wake' });
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    localStorage.clear();
    Object.entries(previousStorage).forEach(([key, value]) => localStorage.setItem(key, value));
  });

  async function open(url: string) {
    return harness.navigateByUrl(url, CharacterListComponent);
  }

  const ids = (component: CharacterListComponent) => component.filteredCharacters.map(character => character.id);

  it('overrides only the effective book across route changes and restores the saved book when unscoped', async () => {
    const saved = filters.get('characters');
    const component = await open('/characters?book=fog');
    expect(component.selectedBook).toBe('fog');
    expect(ids(component)).toEqual(['fog-crew']);
    expect(await open('/characters?book=swell')).toBe(component);
    expect(ids(component)).toEqual(['swell-crew']);
    expect(component.searchTerm).toBe('sailor');
    expect(component.selectedTags).toEqual(['ship']);
    expect(filters.get('characters')).toEqual(saved);
    expect(JSON.parse(localStorage.getItem(`characterCollectionFilters:${project.path}:characters`)!)).toEqual(saved);
    expect(localStorage.getItem('characterSelectedBook')).toBe('wake');
    expect(ids(await open('/characters'))).toEqual(['wake-crew']);
  });

  it('updates or removes the parameter through the Book filter and preserves other query parameters', async () => {
    const component = await open('/characters?book=fog&view=prompts');
    component.onBookChange('swell');
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'swell', view: 'prompts' });
    expect(ids(component)).toEqual(['swell-crew']);
    component.onBookChange('');
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toEqual({ view: 'prompts' });
    expect(filters.get('characters').selectedBook).toBe('');
    expect(ids(component)).toEqual(['fog-crew', 'swell-crew', 'wake-crew']);
    component.onBookChange('fog');
    expect(filters.get('characters').selectedBook).toBe('fog');
    expect(router.parseUrl(router.url).queryParams['book']).toBeUndefined();
  });

  it('shows everyone when clicking All, even with a saved book', async () => {
    const component = await open('/characters?book=wake');
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('.section-book .single-select-options button')!.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(router.parseUrl(router.url).queryParams).toEqual({});
    expect(component.selectedBook).toBe('');
    expect(harness.routeNativeElement!.querySelector('.section-book button[aria-pressed="true"]')?.textContent)
      .toContain('All');
  });

  it('stays in the book when filters are cleared, and does not count the book as a filter', async () => {
    const component = await open('/characters?book=fog');
    expect(component.activeFilterCount).toBe(2);
    component.clearFilters();
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'fog' });
    expect(component.activeFilterCount).toBe(0);
    expect(ids(component)).toEqual(['fog-guest', 'fog-crew']);
    expect(filters.get('characters').selectedBook).toBe('');
  });

  it('retains scope when switching to Lore, Drawer and back while using each collection’s saved filters', async () => {
    const component = await open('/characters?book=fog');
    component.setCollection('lore');
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'fog', lore: 'true' });
    expect(component.searchTerm).toBe('history');
    expect(ids(component)).toEqual(['fog-lore']);
    component.setCollection('drawer');
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'fog', drawer: 'true' });
    expect(component.searchTerm).toBe('draft');
    expect(ids(component)).toEqual(['fog-draft']);
    expect(filters.get('lore').selectedBook).toBe('wake');
    expect(filters.get('drawer').selectedBook).toBe('wake');
    component.setCollection('characters');
    await harness.fixture.whenStable();
    expect(router.parseUrl(router.url).queryParams).toEqual({ book: 'fog' });
    expect(ids(component)).toEqual(['fog-crew']);
  });

  it('counts each collection in the book before applying its saved filters', async () => {
    const component = await open('/characters?book=fog');
    expect(await firstValueFrom(component.collectionCounts$)).toEqual({ characters: 2, lore: 1, drawer: 1 });
    expect(ids(component)).toEqual(['fog-crew']);
    await open('/characters?book=swell&lore=true');
    expect(await firstValueFrom(component.collectionCounts$)).toEqual({ characters: 1, lore: 0, drawer: 0 });
    await open('/characters');
    expect(await firstValueFrom(component.collectionCounts$)).toEqual({ characters: 4, lore: 2, drawer: 2 });
  });

  it('ignores an unknown book ID in the query', async () => {
    const component = await open('/characters?book=missing');
    expect(component.selectedBook).toBe('wake');
    expect(ids(component)).toEqual(['wake-crew']);
  });
});
