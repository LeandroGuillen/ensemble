import { Injectable } from '@angular/core';
import { BehaviorSubject, catchError, combineLatest, distinctUntilChanged, EMPTY, from, map, Observable, of, shareReplay, switchMap } from 'rxjs';
import type { Character } from '../interfaces/character.interface';
import type { CharacterFilterPreset, CharacterFilters } from '../interfaces/project.interface';
import {
  activeFilterCount, CharacterFilterContext, CharacterFilterOptions, EMPTY_CHARACTER_FILTERS,
  filterCharacters, readCharacterFilters, validCharacterFilterBook,
} from '../utils/character-filter.utils';
import { generateId } from '../utils/id.utils';
import { CastService } from './cast.service';
import { HouseService } from './house.service';
import { LoggingService } from './logging.service';
import { MetadataHelperService } from './metadata-helper.service';
import { PendingEditsService } from './pending-edits.service';
import { ProjectService } from './project.service';
import { PromptService } from './prompt.service';

export type CharacterCollection = 'characters' | 'lore' | 'drawer';

const LEGACY_KEYS = {
  searchTerm: 'characterSearchTerm',
  disabledCategoryIds: 'characterDisabledCategories',
  selectedTags: 'characterSelectedTags',
  selectedCast: 'characterSelectedCast',
  selectedBook: 'characterSelectedBook',
  selectedPictureFilter: 'characterPictureFilter',
  povOnly: 'characterPovOnly',
} as const;
type LegacyFilter = keyof typeof LEGACY_KEYS;

export interface CharacterPresetEditResult {
  selection?: string;
  notice?: string;
}

@Injectable({ providedIn: 'root' })
export class CharacterFilterService {
  private readonly saved = new Map<string, BehaviorSubject<CharacterFilters>>();
  private readonly savingPresets = new Set<string>();
  private readonly legacyFilters = this.readLegacyFilters();
  // Global preferences predate per-project snapshots. Import them for the initial project.
  private firstProjectPath: string | undefined;
  private knownHouseIds: ReadonlySet<string> | undefined;
  private readonly styleChanges = new BehaviorSubject<void>(undefined);

  private readonly project$ = this.projects.currentProject$;
  private readonly projectPath$ = this.project$.pipe(map(project => project?.path), distinctUntilChanged());
  readonly presets$ = this.project$.pipe(map(project => project?.metadata.characterFilterPresets ?? []));

  readonly options$: Observable<CharacterFilterOptions> = combineLatest([
    this.project$, this.casts.casts$, this.houses.houses$,
  ]).pipe(
    map(([project, casts, houses]) => ({
      categories: project?.metadata.categories ?? [],
      tags: project?.metadata.tags ?? [],
      books: project?.metadata.books ?? [],
      casts,
      houses,
    })),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  readonly promptLinkedIds$: Observable<ReadonlySet<string>> = this.prompts.prompts$.pipe(
    map(files => new Set(files.flatMap(file => file.characters))),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  constructor(
    private readonly projects: ProjectService,
    private readonly casts: CastService,
    private readonly houses: HouseService,
    private readonly prompts: PromptService,
    private readonly names: MetadataHelperService,
    private readonly pendingEdits: PendingEditsService,
    private readonly logger: LoggingService,
  ) {
    this.projectPath$.subscribe(path => {
      if (!path) return;
      this.firstProjectPath ??= path;
      void this.casts.loadCasts(path);
      void this.prompts.ensureLoaded();
    });
    this.projectPath$.pipe(
      switchMap(path => {
        this.knownHouseIds = undefined;
        if (!path) return EMPTY;
        return from(this.houses.loadHouses()).pipe(
          switchMap(() => this.houses.houses$),
          map(houses => ({ path, houses })),
          catchError(error => {
            this.logger.error('Failed to load houses', error);
            return EMPTY;
          }),
        );
      }),
    ).subscribe(({ path, houses }) => {
      if (this.projects.getCurrentProject()?.path !== path) return;
      this.knownHouseIds = new Set(houses.map(house => house.id));
      for (const collection of ['characters', 'lore', 'drawer'] as const) {
        const filters = this.saved.get(this.storageKey(path, collection))?.value;
        if (filters?.selectedHouse && !this.knownHouseIds.has(filters.selectedHouse)) {
          this.set(collection, { ...filters, selectedHouse: '' });
        }
      }
    });
  }

  get(collection: CharacterCollection): CharacterFilters {
    const path = this.projects.getCurrentProject()?.path;
    return readCharacterFilters(path ? this.state(path, collection).value : EMPTY_CHARACTER_FILTERS);
  }

  filters$(collection: CharacterCollection): Observable<CharacterFilters> {
    return this.projectPath$.pipe(
      switchMap(path => path ? this.state(path, collection) : of(EMPTY_CHARACTER_FILTERS)),
      map(readCharacterFilters),
    );
  }

  set(collection: CharacterCollection, filters: CharacterFilters): void {
    const path = this.projects.getCurrentProject()?.path;
    if (!path) return;
    const next = readCharacterFilters(filters);
    if (collection === 'drawer') next.povOnly = false;
    const state = this.state(path, collection);
    localStorage.setItem(this.storageKey(path, collection), JSON.stringify(next));
    state.next(next);
  }

  patch(collection: CharacterCollection, changes: Partial<CharacterFilters>): void {
    const next = { ...this.get(collection), ...changes };
    // The old global keys still seed Characters for users without a snapshot.
    for (const key of Object.keys(LEGACY_KEYS) as LegacyFilter[]) {
      if (!Object.hasOwn(changes, key) || (collection === 'drawer' && key === 'povOnly')) continue;
      const value = next[key];
      const remove = key === 'disabledCategoryIds' && !next.disabledCategoryIds.length ||
        key === 'selectedPictureFilter' && !next.selectedPictureFilter ||
        key === 'povOnly' && !next.povOnly;
      if (remove) localStorage.removeItem(LEGACY_KEYS[key]);
      else localStorage.setItem(LEGACY_KEYS[key], Array.isArray(value) ? JSON.stringify(value) : String(value));
    }
    this.set(collection, next);
  }

  clear(collection: CharacterCollection, keepBook = false): void {
    const selectedBook = keepBook ? this.get(collection).selectedBook : '';
    for (const key of Object.keys(LEGACY_KEYS) as LegacyFilter[]) {
      if (key !== 'selectedBook' || !keepBook) localStorage.removeItem(LEGACY_KEYS[key]);
    }
    this.set(collection, { ...EMPTY_CHARACTER_FILTERS, selectedBook });
  }

  get activeStyle(): string {
    const saved = this.projects.getLastCharacterListStyle();
    const styles = this.projects.getCharacterStyles();
    return (saved && styles.some(style => style.id === saved) ? saved : this.projects.getDefaultCharacterStyle())
      || styles[0]?.id || '';
  }

  async setActiveStyle(styleId: string): Promise<void> {
    const save = this.projects.saveLastCharacterListStyle(styleId);
    this.styleChanges.next();
    await save;
  }

  context$(collection: CharacterCollection): Observable<CharacterFilterContext> {
    return combineLatest([this.options$, this.promptLinkedIds$, this.styleChanges]).pipe(
      map(([options, promptLinkedIds]) => ({
        ...options,
        promptLinkedIds,
        categoryName: id => this.names.getCategoryName(id),
        tagName: id => this.names.getTagName(id),
        bookName: id => this.names.getBookName(id),
        activeStyle: this.activeStyle,
        drawerMode: collection === 'drawer',
      })),
    );
  }

  /** Pass a page's book scope here to override its saved book without changing storage. */
  matches$(
    characters$: Observable<readonly Character[]>,
    collection: CharacterCollection = 'characters',
    bookId$: Observable<string | null> = of(null),
  ): Observable<Character[]> {
    return combineLatest([characters$, this.filters$(collection), this.context$(collection), bookId$]).pipe(
      map(([characters, saved, context, bookId]) => {
        const selectedBook = validCharacterFilterBook(bookId, context.books) || saved.selectedBook;
        return filterCharacters(characters, { ...saved, selectedBook }, context);
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
  }

  matchingIds$(
    characters$: Observable<readonly Character[]>,
    collection: CharacterCollection = 'characters',
    bookId$: Observable<string | null> = of(null),
  ): Observable<ReadonlySet<string>> {
    return this.matches$(characters$, collection, bookId$).pipe(
      map(characters => new Set(characters.map(character => character.id))),
    );
  }

  savePreset(name: string, filters: CharacterFilters, options: CharacterFilterOptions): Promise<CharacterPresetEditResult> {
    return this.writePreset(name, filters, options);
  }

  updatePreset(id: string, filters: CharacterFilters, options: CharacterFilterOptions): Promise<CharacterPresetEditResult> {
    const preset = this.currentPresets.find(item => item.id === id);
    return preset ? this.writePreset(preset.name, filters, options, id) : Promise.resolve({});
  }

  async renamePreset(id: string, name: string): Promise<CharacterPresetEditResult> {
    const presets = this.currentPresets;
    const preset = presets.find(item => item.id === id);
    name = name.trim();
    if (!preset || !name || name === preset.name) return {};
    if (this.nameInUse(name, id)) return { notice: 'A saved filter already uses that name.' };
    return this.persistPresets(presets.map(item => item.id === id ? { ...item, name } : item), id);
  }

  async deletePreset(id: string): Promise<CharacterPresetEditResult> {
    const presets = this.currentPresets;
    if (!presets.some(item => item.id === id)) return {};
    return this.persistPresets(presets.filter(item => item.id !== id), '');
  }

  private get currentPresets(): CharacterFilterPreset[] {
    return this.projects.getCurrentProject()?.metadata.characterFilterPresets ?? [];
  }

  private nameInUse(name: string, exceptId?: string): boolean {
    return this.currentPresets.some(preset => preset.id !== exceptId && preset.name.toLowerCase() === name.toLowerCase());
  }

  private async writePreset(
    name: string, filters: CharacterFilters, options: CharacterFilterOptions, id?: string,
  ): Promise<CharacterPresetEditResult> {
    name = name.trim();
    if (!name || !activeFilterCount(filters)) return {};
    if (this.nameInUse(name, id)) return { notice: 'A saved filter already uses that name.' };
    const references: [string, string[], { id: string; name: string }[]][] = [
      ['Category', filters.disabledCategoryIds, options.categories],
      ['Tag', filters.selectedTags, options.tags],
      ['Book', [filters.selectedBook], options.books],
      ['Cast', [filters.selectedCast], options.casts],
      ['House', [filters.selectedHouse], options.houses],
    ];
    const criterionLabels: Record<string, string> = {};
    for (const [kind, ids, choices] of references) {
      for (const choice of choices) {
        if (ids.includes(choice.id)) criterionLabels[`${kind}:${choice.id}`] = choice.name;
      }
    }
    const preset = { id: id ?? generateId(), name, filters: readCharacterFilters(filters), criterionLabels };
    const presets = id ? this.currentPresets.map(item => item.id === id ? preset : item) : [...this.currentPresets, preset];
    return this.persistPresets(presets, preset.id);
  }

  private async persistPresets(presets: CharacterFilterPreset[], selection: string): Promise<CharacterPresetEditResult> {
    const project = this.projects.getCurrentProject();
    if (!project || project.readOnly || this.savingPresets.has(project.path)) return {};
    this.savingPresets.add(project.path);
    try {
      const save = this.projects.updateMetadata({ characterFilterPresets: presets });
      this.pendingEdits.track(save);
      await save;
      return this.projects.getCurrentProject()?.path === project.path ? { selection } : {};
    } finally {
      this.savingPresets.delete(project.path);
    }
  }

  private storageKey(path: string, collection: CharacterCollection): string {
    return `characterCollectionFilters:${path}:${collection}`;
  }

  private state(path: string, collection: CharacterCollection): BehaviorSubject<CharacterFilters> {
    const key = this.storageKey(path, collection);
    const existing = this.saved.get(key);
    if (existing) return existing;
    const stored = localStorage.getItem(key);
    const useLegacy = stored === null && collection === 'characters' && path === this.firstProjectPath;
    const filters = readCharacterFilters(useLegacy ? this.legacyFilters : stored);
    if (collection === 'drawer') filters.povOnly = false;
    const missingHouse = filters.selectedHouse && this.knownHouseIds && !this.knownHouseIds.has(filters.selectedHouse);
    if (missingHouse) filters.selectedHouse = '';
    if (missingHouse || (useLegacy && activeFilterCount(filters))) localStorage.setItem(key, JSON.stringify(filters));
    const state = new BehaviorSubject(filters);
    this.saved.set(key, state);
    return state;
  }

  private readLegacyFilters(): CharacterFilters {
    localStorage.removeItem('characterSelectedCategory');
    const raw: Record<string, unknown> = {};
    for (const key of Object.keys(LEGACY_KEYS) as LegacyFilter[]) {
      const value = localStorage.getItem(LEGACY_KEYS[key]);
      if (key === 'disabledCategoryIds' || key === 'selectedTags') {
        try { raw[key] = value && JSON.parse(value); } catch { /* Ignore invalid preferences. */ }
      } else {
        raw[key] = key === 'povOnly' ? value === 'true' : value;
      }
    }
    return readCharacterFilters(raw);
  }
}
