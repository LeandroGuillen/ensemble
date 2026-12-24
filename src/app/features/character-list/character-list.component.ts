import { AsyncPipe, NgTemplateOutlet } from '@angular/common';
import { ViewTabDirective, ViewTabsComponent } from '../../shared/view-tabs/view-tabs.component';
import { peopleCollection } from '../../shared/scope-filter/filter-collection';
import { SagaZoomService } from '../../core/services/saga-zoom.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { CharacterRenderScheduler } from './views/character-render-scheduler.service';
import { CharacterListScrollService } from './views/character-list-scroll.service';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';

import { animate, state, style, transition, trigger } from '@angular/animations';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, inject, Injector, OnInit, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CharacterFilterPreset, CharacterFilters } from '../../core/interfaces/project.interface';
import {
  CharacterCollection, CharacterFilterService, CharacterPresetEditResult,
} from '../../core/services/character-filter.service';
import { House } from '../../core/interfaces/house.interface';
import { CharacterDuplicateService } from '../../core/services/character-duplicate.service';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { combineLatest, distinctUntilChanged, map, Observable, switchMap } from 'rxjs';
import { Book, Cast, Category, Character, CharacterFormData, CharacterStyle, Project, Tag } from '../../core/interfaces';
import { CharacterEditDialogService, CharacterService, LoggingService, MetadataService, NotificationService, ProjectService } from '../../core/services';
import { MetadataHelperService, UNCATEGORIZED_CATEGORY_ID } from '../../core/services/metadata-helper.service';
import { ModalService } from '../../core/services/modal.service';
import { CharacterViewMode, PreferencesService } from '../../core/services/preferences.service';
import {
  resolveEffectiveCategory,
  resolveEffectiveTags,
} from '../../core/utils/character-category.utils';
import {
  activeFilterCount, characterPovIds, filterCharacters, resolveCharacterFilterPreset, validCharacterFilterBook,
} from '../../core/utils/character-filter.utils';
import { NAVIGATION_SCOPE_PARAM } from '../../core/utils/navigation-scope.utils';
import { getCharacterDisplayName } from '../../core/utils/character-display.utils';
import {
  isBlockingDialogOpen,
  isEditableKeyboardTarget,
  moveListSelection,
  plainLetterKey,
  isInteractiveKeyboardTarget,
} from '../../core/utils/list-keyboard.utils';
import { getBookDisplayName, getBookSpineLabel } from '../../core/utils/book-display.utils';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { resolvePinnedBooks } from '../../core/services/pinned-books.service';
import { deleteFailureMessage } from '../../core/trash/trash-record-id';
import { buildCharacterDeleteMessage } from '../character-detail/character-delete-message.utils';
import { CharacterFilterComponent } from '../../shared/character-filter/character-filter.component';
import { ModalFrameComponent } from '../../shared/modal-frame/modal-frame.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import {
    CharacterCompactViewComponent,
    CharacterGalleryViewComponent,
    CharacterGridViewComponent,
    CharacterListViewComponent,
} from './views';
@Component({
    selector: 'app-character-list',
    imports: [ProjectReadOnlyDirective,
    DragDropModule,
    FormsModule,
    AsyncPipe,
    NgTemplateOutlet,
    ViewTabsComponent,
    ViewTabDirective,
    PageHeaderComponent,
    CharacterFilterComponent,
    CharacterGridViewComponent,
    CharacterListViewComponent,
    CharacterCompactViewComponent,
    CharacterGalleryViewComponent,
    ModalFrameComponent
],
    templateUrl: './character-list.component.html',
    styleUrls: ['./character-list.component.scss'],
    animations: [
      trigger('characterFiltersSidebar', [
        state('open', style({ width: '260px' })),
        state('closed', style({ width: '0', overflow: 'hidden' })),
        transition('open <=> closed', [
          animate('240ms cubic-bezier(0.25, 0.46, 0.45, 0.94)'),
        ]),
      ]),
    ]
})
export class CharacterListComponent implements OnInit {
  private readonly sagaZoom = inject(SagaZoomService);
  private readonly renderScheduler = inject(CharacterRenderScheduler);
  private readonly scrollState = inject(CharacterListScrollService);
  private restoringScroll: number | null = null;
  private pendingNavScroll = -1;

  private scrollStateKey(): string {
    return JSON.stringify([this.currentProject?.path, this.collection, this.viewMode,
      this.groupBy, this.sortBy, this.sortDirection, this.searchTerm, this.disabledCategoryIds,
      this.selectedTags, this.selectedCast, this.selectedHouse, this.selectedBook,
      this.selectedPictureFilter, this.selectedPromptFilter, this.povOnly,
      this.columns, this.selectedCharacterStyle, this.galleryThumbnailSize]);
  }

  cancelScrollRestore(): void { this.restoringScroll = null; }

  private restoreScroll(): void {
    const el = this.scrollableContentRef?.nativeElement;
    if (!el || this.restoringScroll === null) return;
    el.scrollTop = this.restoringScroll;
    if (el.scrollTop >= this.restoringScroll) this.restoringScroll = null;
  }

  ngAfterViewInit(): void {
    this.restoringScroll = this.scrollState.positions.get(this.scrollStateKey()) ?? null;
    this.restoreScroll();
  }

  private readonly toasts = inject(NotificationService);
  readonly navigationLayout = inject(NavigationLayoutService);
  private readonly injector = inject(Injector);
  private recordSelection?: RecordSelectionService;
  selectedRecordId: string | null = null;

  get recordPanel(): boolean {
    return this.collection === 'characters' && this.navigationLayout.layout === 'shelf';
  }
  /** The last load failed: hide the (empty) list; the toast offers Retry. */
  loadFailed = false;
  @ViewChild('scrollableContent', { static: false })
  private scrollableContentRef: ElementRef<HTMLDivElement> | null = null;

  private readonly dragAutoScrollThresholdPx = 120;
  private readonly dragAutoScrollMaxStepPx = 18;

  private readonly destroyRef = inject(DestroyRef);
  private readonly characterDuplicate = inject(CharacterDuplicateService);

  characters$: Observable<Character[]>;
  drafts$: Observable<Character[]>;
  private readonly lore$: Observable<Character[]>;
  readonly collectionCounts$: Observable<Record<CharacterCollection, number>>;
  categories: Category[] = [];
  tags: Tag[] = [];
  casts: Cast[] = [];
  houses: House[] = [];
  selectedHouse = "";
  books: Book[] = [];
  currentProject: Project | null = null;

  searchTerm = '';
  enabledCategoryIds: string[] = [];
  private disabledCategoryIds: string[] = [];
  selectedTags: string[] = [];
  selectedCast = '';
  selectedBook = '';
  /** The sidebar's current book (first pinned), for the quick filter; null when none is pinned. */
  currentBook: Book | null = null;
  selectedPictureFilter: '' | 'with' | 'without' = '';
  /** '' = all, 'with' / 'without' = has / lacks a linked prompt file. */
  selectedPromptFilter: '' | 'with' | 'without' = '';
  /** IDs of characters linked from at least one prompt file. */
  private promptLinkedIds: ReadonlySet<string> = new Set<string>();
  povOnly = false;
  /** Character IDs that should show a PoV badge under current book context. */
  povCharacterIdSet = new Set<string>();
  /** Badge color for PoV pills (book color when a book is selected, else accent). */
  povBadgeColor = 'var(--color-accent-primary)';
  selectedCharacterIds: string[] = [];
  showCastNameForm = false;
  newCastName = '';

  allCharacters: Character[] = [];
  activeCharacters: Character[] = [];
  draftCharacters: Character[] = [];
  loreFigures: Character[] = [];
  filteredCharacters: Character[] = [];
  collection: CharacterCollection = 'characters';
  get drawerMode(): boolean { return this.collection === 'drawer'; }
  get loreMode(): boolean { return this.collection === 'lore'; }
  private collectionInitialized = false;
  bookParamPresent = false;
  private displayedProjectPath: string | undefined;
  private displayedSavedFilters: CharacterFilters | undefined;
  selectedPresetId = '';
  presetName = '';
  savingPresets = false;
  presetNotice = '';

  get savedFilters(): CharacterFilterPreset[] {
    return this.currentProject?.metadata.characterFilterPresets ?? [];
  }

  get selectedPreset(): CharacterFilterPreset | undefined {
    return this.savedFilters.find(preset => preset.id === this.selectedPresetId);
  }
  // Use service cache - sync from service on init and after loading
  thumbnailDataUrls: Map<string, string> = new Map();
  thumbnailModificationTimes: Map<string, string> = new Map();
  isLoading = false;
  viewMode: CharacterViewMode = 'grid'; // Toggle between grid (cards), list, compact, and gallery view
  columns: 1 | 2 = 2; // Column count for views
  sortBy: 'name' | 'category' = 'name';
  sortDirection: 'asc' | 'desc' = 'asc';
  groupBy: 'none' | 'category' | 'tag' | 'cast' | 'book' = 'none';
  selectedCharacterIndex = -1; // Track selected character for keyboard navigation
  filterExpanded = false; // Track filter expanded state
  filtersSidebarOpen = true;
  galleryThumbnailSize: 'big' | 'medium' | 'small' = 'big'; // Gallery thumbnail size
  characterStyles: CharacterStyle[] = [];
  selectedCharacterStyle = '';
  activeDropCategoryId: string | null = null;
  isUpdatingCategory = false;
  categoryDropListIds: string[] = [];
  isDraggingCharacter = false;
  private groupedCharacters: Array<{ categoryId: string; characters: Character[] }> = [];
  private groupedByTag: Array<{ tagId: string; characters: Character[] }> = [];
  private groupedByCast: Array<{ castId: string; characters: Character[] }> = [];
  private groupedByBook: Array<{ bookId: string; characters: Character[] }> = [];

  constructor(
    private characterService: CharacterService,
    private route: ActivatedRoute,
    private router: Router,
    private projectService: ProjectService,
    private metadataService: MetadataService,
    private characterFilters: CharacterFilterService,
    public metadataHelper: MetadataHelperService,
    private modalService: ModalService,
    private preferences: PreferencesService,
    private characterEditDialog: CharacterEditDialogService,
    private cdr: ChangeDetectorRef,
    private logger: LoggingService,
    private notificationService: NotificationService
  ) {
    this.characters$ = this.characterService.getCharacters();
    this.drafts$ = this.characterService.getDrafts();
    this.lore$ = this.characterService.getLoreFigures();
    const countBook$ = combineLatest([
      this.route.queryParamMap, this.projectService.currentProject$, this.navigationLayout.layout$,
    ]).pipe(
      map(([params, project, layout]) => layout === 'shelf'
        ? validCharacterFilterBook(params.get(NAVIGATION_SCOPE_PARAM), project?.metadata.books ?? [])
        : ''),
      distinctUntilChanged(),
    );
    this.collectionCounts$ = combineLatest([this.characters$, this.lore$, this.drafts$, countBook$]).pipe(
      map(([characters, lore, drawer, book]) => {
        const count = (people: Character[]) => book
          ? people.filter(person => person.books?.includes(book)).length
          : people.length;
        return { characters: count(characters), lore: count(lore), drawer: count(drawer) };
      }),
    );
  }

  ngOnInit(): void {
    this.navigationLayout.layout$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(layout => {
      if (layout === 'shelf' && !this.recordSelection) {
        this.recordSelection = this.injector.get(RecordSelectionService);
        this.recordSelection.selected$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(record => {
          this.selectedRecordId = record?.kind === 'character' ? record.id : null;
          this.cdr.markForCheck();
        });
      }
      this.publishRecords();
    });
    this.destroyRef.onDestroy(() => this.recordSelection?.setList([]));
    this.renderScheduler.rendered$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.restoreScroll();
      this.scrollPendingSelection();
    });
    this.destroyRef.onDestroy(() => {
      this.renderScheduler.resume();
      const el = this.scrollableContentRef?.nativeElement;
      if (el) this.scrollState.positions.set(this.scrollStateKey(), this.restoringScroll ?? el.scrollTop);
    });
    const savedSidebarState = localStorage.getItem('characterFiltersSidebarOpen');
    if (savedSidebarState !== null) {
      this.filtersSidebarOpen = savedSidebarState === 'true';
    }

    // Load saved view mode preference
    this.viewMode = this.preferences.getViewMode();

    // Load saved columns preference
    this.columns = this.preferences.getColumns();

    // Load saved sort preferences
    const savedSortBy = this.preferences.getSortBy();
    if (savedSortBy) {
      this.sortBy = savedSortBy;
    }
    const savedSortDirection = localStorage.getItem('characterSortDirection') as 'asc' | 'desc';
    if (savedSortDirection) {
      this.sortDirection = savedSortDirection;
    }

    // Load saved groupBy preference
    const savedGroupBy = localStorage.getItem('characterGroupBy') as
      | 'none'
      | 'category'
      | 'tag'
      | 'cast'
      | 'book'
      | null;
    if (
      savedGroupBy === 'none' ||
      savedGroupBy === 'category' ||
      savedGroupBy === 'tag' ||
      savedGroupBy === 'cast' ||
      savedGroupBy === 'book'
    ) {
      this.groupBy = savedGroupBy;
    }

    // Load saved gallery thumbnail size preference
    this.galleryThumbnailSize = this.preferences.getGalleryThumbnailSize();

    this.projectService.currentProject$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(project => {
      if (this.currentProject?.path !== project?.path) this.selectPreset('');
      this.currentProject = project;
      this.currentBook = resolvePinnedBooks(project)[0] ?? null;
      if (project) {
        this.filterExpanded = project.metadata.lastSession?.lastCharacterListFilterExpanded ?? false;
        this.characterStyles = this.projectService.getCharacterStyles();
        void this.loadCharacters();
      }
    });

    // Subscribe to character changes and apply filters
    this.characters$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((characters) => {
      this.activeCharacters = characters;
      this.updateDisplayedCollection();
    });

    this.drafts$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((drafts) => {
      this.draftCharacters = drafts;
      this.updateDisplayedCollection();
    });
    this.lore$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(figures => {
      this.loreFigures = figures;
      this.updateDisplayedCollection();
    });
    this.route.queryParamMap.pipe(
      switchMap(params => {
        const collection = peopleCollection(params);
        return combineLatest([this.characterFilters.filters$(collection), this.characterFilters.context$(collection)]).pipe(
          map(([filters, context]) => ({ params, collection, filters, context })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ params, collection, filters, context }) => {
      const collectionChanged = !this.collectionInitialized || collection !== this.collection;
      const projectChanged = this.displayedProjectPath !== this.currentProject?.path;
      const styleChanged = context.activeStyle !== this.selectedCharacterStyle;
      const filtersChanged = filters !== this.displayedSavedFilters;
      const castChanged = this.casts !== context.casts;
      const houseChanged = this.houses !== context.houses;
      const promptFilterChanged = !!filters.selectedPromptFilter && this.promptLinkedIds !== context.promptLinkedIds;
      const metadataChanged = this.categories !== context.categories || this.tags !== context.tags || this.books !== context.books;
      this.displayedSavedFilters = filters;
      this.displayedProjectPath = this.currentProject?.path;
      this.collection = collection;
      this.collectionInitialized = true;
      this.bookParamPresent = params.has(NAVIGATION_SCOPE_PARAM);
      if (collectionChanged && params.get('view') === 'prompts') this.viewMode = 'prompts';
      this.categories = context.categories;
      this.tags = context.tags;
      this.casts = context.casts;
      this.houses = context.houses;
      this.books = context.books;
      this.promptLinkedIds = context.promptLinkedIds;
      this.selectedCharacterStyle = context.activeStyle;
      const book = validCharacterFilterBook(params.get(NAVIGATION_SCOPE_PARAM), this.books);
      const effectiveFilters = book ? { ...filters, selectedBook: book } : filters;
      const bookChanged = effectiveFilters.selectedBook !== this.selectedBook;
      this.restoreCollectionFilters(effectiveFilters);
      if (collectionChanged || projectChanged) this.updateDisplayedCollection();
      else if (bookChanged || styleChanged) this.refreshBookFilters();
      else if (filtersChanged || houseChanged || promptFilterChanged || metadataChanged || (castChanged && filters.selectedCast)) {
        this.applyFilters(filtersChanged || houseChanged || promptFilterChanged);
      } else if (castChanged) {
        this.recomputeGroups();
      }
      this.cdr.markForCheck();
    });
  }

  private updateDisplayedCollection(): void {
    this.allCharacters = this.drawerMode ? this.draftCharacters : this.loreMode ? this.loreFigures : this.activeCharacters;
    this.filteredCharacters = this.filterAndSortCharacters(this.allCharacters);
    this.selectedCharacterIds = [];
    this.recomputeGroups();
    this.updateCategoryDropListIds();
    this.syncCacheFromService();
    void this.loadThumbnailDataUrls(this.allCharacters);
  }

  setCollection(collection: CharacterCollection): void {
    if (this.collection === collection) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { drawer: collection === 'drawer' ? 'true' : null, lore: collection === 'lore' ? 'true' : null },
      queryParamsHandling: 'merge', replaceUrl: true,
    });
  }

  private captureFilters(): CharacterFilters {
    return {
      searchTerm: this.searchTerm,
      disabledCategoryIds: this.disabledCategoryIds,
      selectedTags: this.selectedTags,
      selectedCast: this.selectedCast,
      selectedHouse: this.selectedHouse,
      selectedBook: this.selectedBook,
      selectedPictureFilter: this.selectedPictureFilter,
      selectedPromptFilter: this.selectedPromptFilter,
      povOnly: this.povOnly,
    };
  }

  private restoreCollectionFilters(filters: CharacterFilters): void {
    this.searchTerm = filters.searchTerm;
    this.disabledCategoryIds = filters.disabledCategoryIds.filter(id => this.categories.some(category => category.id === id));
    this.enabledCategoryIds = this.categories.filter(category => !this.disabledCategoryIds.includes(category.id)).map(category => category.id);
    this.selectedTags = [...filters.selectedTags];
    this.selectedCast = filters.selectedCast;
    this.selectedHouse = filters.selectedHouse;
    this.selectedBook = filters.selectedBook;
    this.selectedPictureFilter = filters.selectedPictureFilter;
    this.selectedPromptFilter = filters.selectedPromptFilter;
    this.povOnly = !this.drawerMode && filters.povOnly;
    this.recomputePovBadgeState();
  }

  selectPreset(id: string): void {
    this.selectedPresetId = id;
    this.presetName = this.selectedPreset?.name ?? '';
    this.presetNotice = '';
  }

  applyPreset(): void {
    const preset = this.selectedPreset;
    if (!preset || this.collection !== 'characters') return;
    const { filters, notice } = resolveCharacterFilterPreset(preset, this);
    this.presetNotice = notice;
    if (!filters) return;
    if (this.bookParamPresent) filters.selectedBook = this.characterFilters.get(this.collection).selectedBook;
    this.characterFilters.set(this.collection, filters);
  }

  async savePreset(): Promise<void> {
    await this.editPresets(() => this.characterFilters.savePreset(this.presetName, this.captureFilters(), this));
  }

  async renamePreset(): Promise<void> {
    if (!this.selectedPreset) return;
    await this.editPresets(() => this.characterFilters.renamePreset(this.selectedPresetId, this.presetName));
  }

  async deletePreset(): Promise<void> {
    const preset = this.selectedPreset;
    const projectPath = this.currentProject?.path;
    if (!preset || !projectPath || this.currentProject?.readOnly || this.savingPresets) return;
    const confirmed = await this.modalService.confirm(`Delete "${preset.name}"?`, 'Delete saved filter', {
      confirmText: 'Delete', danger: true,
    });
    if (!confirmed || this.currentProject?.path !== projectPath) return;
    await this.editPresets(() => this.characterFilters.deletePreset(preset.id));
  }

  private async editPresets(edit: () => Promise<CharacterPresetEditResult>): Promise<void> {
    const project = this.currentProject;
    if (!project || project.readOnly || this.savingPresets || this.collection !== 'characters') return;
    this.savingPresets = true;
    this.presetNotice = '';
    try {
      const { selection, notice } = await edit();
      if (this.currentProject?.path !== project.path) return;
      if (selection !== undefined) this.selectPreset(selection);
      if (notice) this.presetNotice = notice;
    } catch (error) {
      this.toasts.showError(`Failed to save filters: ${error}`);
    } finally {
      this.savingPresets = false;
      this.cdr.markForCheck();
    }
  }

  /**
   * Characters in on-screen order for keyboard navigation.
   * When grouped, walks groups top-to-bottom so Up/Down match the layout
   * (not the flat filteredCharacters index each group wrongly compared before).
   */
  getNavigationCharacters(): Character[] {
    if (this.groupBy === 'none') {
      return this.filteredCharacters;
    }
    if (this.groupBy === 'category') {
      return this.groupedCharacters.flatMap((group) => group.characters);
    }
    if (this.groupBy === 'tag') {
      return this.groupedByTag.flatMap((group) => group.characters);
    }
    if (this.groupBy === 'cast') {
      return this.groupedByCast.flatMap((group) => group.characters);
    }
    if (this.groupBy === 'book') {
      return this.groupedByBook.flatMap((group) => group.characters);
    }
    return this.filteredCharacters;
  }

  /**
   * Id of the keyboard-highlighted character (for Enter / tests).
   * Views must NOT use this for .selected — a character in two Tag/Cast/Book
   * groups would highlight every copy; use selectedNavIndex + navIndexOffset.
   */
  get selectedCharacterId(): string | null {
    const list = this.getNavigationCharacters();
    if (this.selectedCharacterIndex < 0 || this.selectedCharacterIndex >= list.length) {
      return null;
    }
    return list[this.selectedCharacterIndex]?.id ?? null;
  }

  /** Sum of characters in groups before `groupIndex` for the current groupBy mode. */
  getGroupNavOffset(groupIndex: number): number {
    const groups = this.getActiveNavigationGroups();
    let offset = 0;
    for (let i = 0; i < groupIndex && i < groups.length; i++) {
      offset += groups[i].characters.length;
    }
    return offset;
  }

  /** True when the card at navIndexOffset+localIndex is the single keyboard highlight. */
  isNavOccurrenceHighlighted(navIndexOffset: number, localIndex: number): boolean {
    return (
      this.selectedCharacterIndex >= 0 &&
      this.selectedCharacterIndex === navIndexOffset + localIndex
    );
  }

  private getActiveNavigationGroups(): Array<{ characters: Character[] }> {
    if (this.groupBy === 'category') {
      return this.groupedCharacters;
    }
    if (this.groupBy === 'tag') {
      return this.groupedByTag;
    }
    if (this.groupBy === 'cast') {
      return this.groupedByCast;
    }
    if (this.groupBy === 'book') {
      return this.groupedByBook;
    }
    return [{ characters: this.filteredCharacters }];
  }

  @HostListener('document:keydown', ['$event'])
  handleKeyboardEvent(event: KeyboardEvent): void {
    if (this.sagaZoom?.blocksPageShortcut(event)) return;
    // A dialog over the list owns the keyboard until it closes.
    if (isBlockingDialogOpen()) {
      return;
    }
    if (event.key === 'Escape' && this.navigationLayout.layout === 'classic' && this.filtersOverlayOpen && !event.defaultPrevented) {
      event.preventDefault();
      this.closeFiltersOverlay();
      return;
    }
    if (isEditableKeyboardTarget(event.target)) {
      return;
    }

    const navList = this.getNavigationCharacters();

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (navList.length === 0) {
        return;
      }
      this.selectedCharacterIndex = moveListSelection(
        this.selectedCharacterIndex,
        event.key === 'ArrowDown' ? 'down' : 'up',
        navList.length
      );
      this.scrollToSelectedCharacter();
      return;
    }

    if (event.key === 'Enter' && this.selectedCharacterIndex >= 0 && !isInteractiveKeyboardTarget(event.target)) {
      event.preventDefault();
      const selectedCharacter = navList[this.selectedCharacterIndex];
      if (selectedCharacter) {
        this.editCharacter(selectedCharacter);
      }
      return;
    }

    const letter = plainLetterKey(event);
    if (letter === 'n') {
      event.preventDefault();
      this.createNewCharacter();
      return;
    }
    if (letter === 'l') {
      event.preventDefault();
      this.toggleViewMode();
      return;
    }
  }

  @HostListener('document:pointermove', ['$event'])
  onDocumentPointerMove(event: PointerEvent): void {
    if (!this.isCategoryDragDropEnabled() || !this.isDraggingCharacter) {
      return;
    }

    const el = this.scrollableContentRef?.nativeElement;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const y = event.clientY;

    // Only auto-scroll when the pointer is within the scroll container vertical bounds
    if (y < rect.top || y > rect.bottom) return;

    const distanceToTop = y - rect.top;
    const distanceToBottom = rect.bottom - y;

    const threshold = this.dragAutoScrollThresholdPx;
    let direction = 0;
    let intensity = 0;

    if (distanceToTop >= 0 && distanceToTop < threshold) {
      direction = -1;
      intensity = (threshold - distanceToTop) / threshold;
    } else if (distanceToBottom >= 0 && distanceToBottom < threshold) {
      direction = 1;
      intensity = (threshold - distanceToBottom) / threshold;
    } else {
      return;
    }

    const step = Math.max(2, Math.round(this.dragAutoScrollMaxStepPx * intensity));
    el.scrollTop += direction * step;
  }

  private scrollToSelectedCharacter(): void {
    if (this.selectedCharacterIndex < 0) return;

    this.cancelScrollRestore();
    this.pendingNavScroll = this.selectedCharacterIndex;
    // Inputs such as the selected occurrence update in the next change detection.
    setTimeout(() => this.scrollPendingSelection(), 0);
  }

  private scrollPendingSelection(): void {
    if (this.pendingNavScroll < 0) return;
    const element = this.scrollableContentRef?.nativeElement.querySelector<HTMLElement>(
      `.character-item[data-nav-index="${this.pendingNavScroll}"]`
    );
    if (!element) return; // The scheduler will retry as the list grows.
    this.pendingNavScroll = -1;
    element.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async loadCharacters(): Promise<void> {
    if (!this.currentProject) return;

    try {
      this.isLoading = true;
      this.publishRecords();
      await this.characterService.loadCharacters(this.currentProject.path);
      this.loadFailed = false;
    } catch (error) {
      this.loadFailed = true;
      // CharacterService already prefixes "Failed to load characters".
      this.toasts.showError(error instanceof Error ? error.message : `Failed to load characters: ${error}`, 0, {
        label: 'Retry',
        run: () => this.loadCharacters(),
      });
      this.logger.error('Failed to load characters:', error);
    } finally {
      this.isLoading = false;
      this.publishRecords();
    }
  }

  async refreshCharacters(): Promise<void> {
    if (!this.currentProject) return;

    try {
      this.isLoading = true;
      this.publishRecords();
      await this.characterService.forceReloadCharacters();
    } catch (error) {
      this.toasts.showError(`Failed to refresh characters: ${error}`);
      this.logger.error('Failed to refresh characters:', error);
    } finally {
      this.isLoading = false;
      this.publishRecords();
    }
  }

  createNewCharacter(): void {
    if (this.drawerMode) {
      this.characterEditDialog.openCreateDraft();
    } else if (this.loreMode) {
      this.characterEditDialog.openCreateLore();
    } else {
      this.characterEditDialog.openCreate();
    }
  }

  editCharacter(character: Character): void {
    if (!character || !character.id) {
      this.logger.error('Character or character.id is missing:', character);
      return;
    }
    if (character.draft) {
      this.characterEditDialog.openEditDraft(character.id);
    } else {
      this.characterEditDialog.openEdit(character.id);
    }
  }

  async deleteCharacter(character: Character, event: Event): Promise<void> {
    event.stopPropagation();

    const displayName = this.getCharacterDisplayName(character);
    const confirmMessage = await buildCharacterDeleteMessage(displayName, character.id, !!character.draft, {
      characterService: this.characterService,
      logger: this.logger,
    });
    if (
      await this.modalService.confirm(
        confirmMessage,
        character.draft ? 'Delete draft' : 'Delete character',
        { confirmText: 'Delete', danger: true }
      )
    ) {
      try {
        await this.characterService.deleteCharacter(character.id);
        // Undo toast is shown by UndoDeleteService.register.
      } catch (error) {
        this.logger.error("Failed to delete character:", error);
        const message = deleteFailureMessage(error, 'character');
        if (message) this.notificationService.showError(message);
      }
    }
  }

  onSearchChange(): void {
    this.characterFilters.patch(this.collection, { searchTerm: this.searchTerm });
  }

  onCategoriesSelectionChange(enabledIds: string[]): void {
    const disabledCategoryIds = this.categories
      .filter(category => !enabledIds.includes(category.id))
      .map(category => category.id);
    this.characterFilters.patch(this.collection, { disabledCategoryIds });
  }

  onHouseChange(selectedHouse: string): void {
    this.characterFilters.patch(this.collection, { selectedHouse });
  }

  onCastChange(): void {
    this.characterFilters.patch(this.collection, { selectedCast: this.selectedCast });
  }

  /** True while the list shows only the sidebar's current (first pinned) book. */
  get currentBookFilterOn(): boolean {
    return !!this.currentBook && this.selectedBook === this.currentBook.id;
  }

  get currentBookName(): string {
    return this.currentBook ? getBookDisplayName(this.currentBook) : '';
  }

  /** Code when the book has one, otherwise its title. */
  get currentBookLabel(): string {
    return this.currentBook ? getBookSpineLabel(this.currentBook) : '';
  }

  /** Quick filter: same Book filter as the Filters panel, set to the current book. */
  toggleCurrentBookFilter(): void {
    if (!this.currentBook) return;
    this.onBookChange(this.currentBookFilterOn ? '' : this.currentBook.id);
  }

  onBookChange(selectedBook: string): void {
    // "All" means everyone: drop the saved book too, or it would replace the one leaving the URL.
    if (!this.bookParamPresent || !selectedBook) this.characterFilters.patch(this.collection, { selectedBook });
    if (this.bookParamPresent) this.navigateToBookFilter(selectedBook);
  }

  private navigateToBookFilter(book: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [NAVIGATION_SCOPE_PARAM]: book || null },
      queryParamsHandling: 'merge', replaceUrl: true,
    });
  }

  private refreshBookFilters(): void {
    this.syncCacheFromService();
    void this.loadThumbnailDataUrls(this.allCharacters);
    this.applyFilters();
  }

  onPictureFilterChange(): void {
    this.characterFilters.patch(this.collection, { selectedPictureFilter: this.selectedPictureFilter });
  }

  onPromptFilterChange(): void {
    this.characterFilters.patch(this.collection, { selectedPromptFilter: this.selectedPromptFilter });
  }

  onPovOnlyChange(povOnly: boolean): void {
    this.characterFilters.patch(this.collection, { povOnly });
  }

  /** Below this width the filter panel floats over the list instead of taking a column. */
  static readonly FILTER_OVERLAY_MAX_WIDTH = 1100;
  narrowFilters = typeof window !== 'undefined' && window.innerWidth < CharacterListComponent.FILTER_OVERLAY_MAX_WIDTH;
  /** Narrow windows only: filter drawer open over the list (temporary, never saved). */
  filtersOverlayOpen = false;

  /** Whether the filter panel is showing, in either layout. */
  get filtersVisible(): boolean {
    return this.navigationLayout.layout === 'classic' &&
      (this.narrowFilters ? this.filtersOverlayOpen : this.filtersSidebarOpen);
  }

  /** Number of filters narrowing the list (search, hidden categories, tags, cast, House, book, PoV, pictures). */
  get activeFilterCount(): number {
    const filters = this.captureFilters();
    return activeFilterCount(this.bookParamPresent ? { ...filters, selectedBook: '' } : filters, this.drawerMode);
  }

  get filterToggleLabel(): string {
    const n = this.activeFilterCount;
    const action = this.filtersVisible ? 'Hide filters' : 'Show filters';
    return n === 0 ? action : `${action} (${n} active)`;
  }

  @HostListener('window:resize')
  onWindowResizeForFilters(): void {
    const narrow = window.innerWidth < CharacterListComponent.FILTER_OVERLAY_MAX_WIDTH;
    if (narrow !== this.narrowFilters) {
      this.narrowFilters = narrow;
      this.filtersOverlayOpen = false;
    }
  }

  toggleFiltersSidebar(): void {
    if (this.narrowFilters) {
      this.filtersOverlayOpen = !this.filtersOverlayOpen;
      if (this.filtersOverlayOpen) {
        setTimeout(() => {
          (document.querySelector('#character-filters-sidebar input') as HTMLElement | null)?.focus();
        }, 0);
      }
      return;
    }
    this.filtersSidebarOpen = !this.filtersSidebarOpen;
    localStorage.setItem('characterFiltersSidebarOpen', String(this.filtersSidebarOpen));
  }

  closeFiltersOverlay(returnFocus = true): void {
    if (!this.filtersOverlayOpen) return;
    this.filtersOverlayOpen = false;
    if (returnFocus) {
      setTimeout(() => {
        const toggles = Array.from(document.querySelectorAll<HTMLElement>('.header-filter-toggle'));
        toggles.find(el => el.offsetParent !== null)?.focus();
      }, 0);
    }
  }

  clearFilters(): void {
    // A book in the URL is where the writer is, not a filter: clearing stays in it.
    this.characterFilters.clear(this.collection);
  }

  private applyFilters(resetSelection = true): void {
    this.filteredCharacters = this.filterAndSortCharacters(this.allCharacters);
    this.recomputeGroups();
    this.updateCategoryDropListIds();
    if (resetSelection) this.selectedCharacterIndex = -1;
  }

  private filterAndSortCharacters(characters: Character[]): Character[] {
    return this.sortCharacters(this.filterCharacters(characters));
  }

  private filterCharacters(characters: Character[]): Character[] {
    return filterCharacters(characters, this.captureFilters(), {
      categories: this.categories,
      tags: this.tags,
      books: this.books,
      casts: this.casts,
      houses: this.houses,
      categoryName: id => this.metadataHelper.getCategoryName(id),
      tagName: id => this.metadataHelper.getTagName(id),
      bookName: id => this.metadataHelper.getBookName(id),
      activeStyle: this.selectedCharacterStyle,
      drawerMode: this.drawerMode,
      promptLinkedIds: this.promptLinkedIds,
    });
  }

  /** Whether a character is PoV under the current book filter context. */
  isCharacterPov(characterId: string): boolean {
    return this.povCharacterIdSet.has(characterId);
  }

  private recomputePovBadgeState(): void {
    const book = this.books.find(item => item.id === this.selectedBook);
    this.povBadgeColor = book?.color || 'var(--color-accent-primary)';
    this.povCharacterIdSet = characterPovIds(this.books, this.selectedBook);
  }

  onTagsSelectionChange(selectedTags: string[]): void {
    this.characterFilters.patch(this.collection, { selectedTags });
  }

  // Wrapper methods for child view components
  // These delegate to MetadataHelperService
  getCategoryName(categoryId: string): string {
    return this.metadataHelper.getCategoryName(categoryId);
  }

  getCategoryColor(categoryId: string): string {
    return this.metadataHelper.getCategoryColor(categoryId);
  }

  getCategoryTooltip(categoryId: string): string {
    return this.metadataHelper.getCategoryTooltip(categoryId);
  }

  getTagName(tagId: string): string {
    return this.metadataHelper.getTagName(tagId);
  }

  getTagColor(tagId: string): string {
    return this.metadataHelper.getTagColor(tagId);
  }

  getBookName(bookId: string): string {
    return this.metadataHelper.getBookName(bookId);
  }

  getBookColor(bookId: string): string {
    return this.metadataHelper.getBookColor(bookId);
  }

  getCharacterThumbnailDataUrl(character: Character): string | null {
    return this.thumbnailDataUrls.get(character.id) || null;
  }

  /**
   * Syncs local cache Maps from service cache (for child component Inputs)
   */
  private syncCacheFromService(): void {
    this.thumbnailDataUrls = this.characterService.getAllCachedThumbnails(
      this.selectedCharacterStyle,
      this.selectedBook || undefined
    );
    this.thumbnailModificationTimes.clear();
    this.allCharacters.forEach(char => {
      const modTime = this.characterService.getCachedThumbnailModTime(
        char.id,
        this.selectedCharacterStyle,
        this.selectedBook || undefined
      );
      if (modTime) {
        this.thumbnailModificationTimes.set(char.id, modTime);
      }
    });
  }

  private async loadThumbnailDataUrls(characters: Character[]): Promise<void> {
    await this.characterService.loadThumbnailsForCharacters(
      characters,
      this.selectedCharacterStyle,
      this.selectedBook || undefined
    );
    this.syncCacheFromService();
    this.cdr.detectChanges();
  }

  async setCharacterStyle(styleId: string): Promise<void> {
    if (!styleId || styleId === this.selectedCharacterStyle) {
      return;
    }
    await this.characterFilters.setActiveStyle(styleId);
  }

  hasDisabledCategories(): boolean {
    return this.disabledCategoryIds.length > 0;
  }

  toggleViewMode(): void {
    if (this.viewMode === 'grid') {
      this.viewMode = 'list';
    } else if (this.viewMode === 'list') {
      this.viewMode = 'compact';
    } else if (this.viewMode === 'compact') {
      this.viewMode = 'gallery';
    } else if (this.viewMode === 'gallery') {
      this.viewMode = 'prompts';
    } else {
      this.viewMode = 'grid';
    }
    this.preferences.setViewMode(this.viewMode);
  }

  setViewMode(mode: CharacterViewMode): void {
    this.viewMode = mode;
    this.preferences.setViewMode(this.viewMode);
  }

  setColumns(count: 1 | 2): void {
    this.columns = count;
    localStorage.setItem('characterColumns', count.toString());
  }

  setGalleryThumbnailSize(size: 'big' | 'medium' | 'small'): void {
    this.galleryThumbnailSize = size;
    this.preferences.setGalleryThumbnailSize(size);
  }

  setGalleryThumbnailSizeFromSlider(value: string): void {
    const sizes: Array<'small' | 'medium' | 'big'> = ['small', 'medium', 'big'];
    this.setGalleryThumbnailSize(sizes[Number(value)]);
  }

  adjustGalleryThumbnailSize(direction: -1 | 1): void {
    const sizes: Array<'small' | 'medium' | 'big'> = ['small', 'medium', 'big'];
    const nextIndex = Math.max(0, Math.min(2, sizes.indexOf(this.galleryThumbnailSize) + direction));
    this.setGalleryThumbnailSize(sizes[nextIndex]);
  }

  // Multi-select functionality
  toggleCharacterSelection(characterId: string): void {
    const index = this.selectedCharacterIds.indexOf(characterId);
    if (index > -1) {
      this.selectedCharacterIds.splice(index, 1);
    } else {
      this.selectedCharacterIds.push(characterId);
    }
  }

  showCastNameFormDialog(): void {
    if (this.selectedCharacterIds.length === 0) {
      this.toasts.showError('Please select at least one character to create a cast.');
      return;
    }
    this.showCastNameForm = true;
    this.newCastName = '';
  }

  cancelCastForm(): void {
    this.showCastNameForm = false;
    this.newCastName = '';
  }

  async saveSelectionAsCast(): Promise<void> {
    if (!this.newCastName || this.newCastName.trim() === '') {
      this.toasts.showError('Please enter a name for the cast.');
      return;
    }

    try {
      await this.metadataService.addCast({
        name: this.newCastName.trim(),
        characterIds: [...this.selectedCharacterIds],
      });

      // Clear selection and form after saving
      this.selectedCharacterIds = [];
      this.showCastNameForm = false;
      this.newCastName = '';

      // Reload casts
      this.casts = this.metadataService.getCasts();
    } catch (error) {
      this.toasts.showError(`Failed to create cast: ${error}`);
      this.logger.error('Failed to create cast:', error);
    }
  }

  setSortBy(sortBy: 'name' | 'category'): void {
    if (this.sortBy === sortBy) {
      // Toggle direction if clicking the same sort
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      // Default to ascending for new sort
      this.sortBy = sortBy;
      this.sortDirection = 'asc';
    }

    localStorage.setItem('characterSortBy', this.sortBy);
    localStorage.setItem('characterSortDirection', this.sortDirection);
    this.applyFilters();
  }

  setGroupBy(groupBy: 'none' | 'category' | 'tag' | 'cast' | 'book'): void {
    this.groupBy = groupBy;
    this.publishRecords();
    localStorage.setItem('characterGroupBy', this.groupBy);
    this.activeDropCategoryId = null;
    this.updateCategoryDropListIds();
  }

  isCategoryDragDropEnabled(): boolean {
    // With a Book filter active, a drop sets that book's category override.
    return this.groupBy === 'category' && !this.isUpdatingCategory;
  }

  getCategoryDropListId(categoryId: string): string {
    return `category-drop-${encodeURIComponent(categoryId)}`;
  }

  getConnectedCategoryDropListIds(): string[] {
    return this.categoryDropListIds;
  }

  private sortCharacters(characters: Character[]): Character[] {
    const sorted = [...characters];

    if (this.sortBy === 'name') {
      sorted.sort((a, b) => {
        const comparison = this.getCharacterDisplayName(a).localeCompare(this.getCharacterDisplayName(b));
        return this.sortDirection === 'asc' ? comparison : -comparison;
      });
    } else if (this.sortBy === 'category') {
      // Sort by category position in the categories array (effective when book filter set)
      sorted.sort((a, b) => {
        const aCategoryIndex = this.categories.findIndex(
          (cat) => cat.id === resolveEffectiveCategory(a, this.selectedBook)
        );
        const bCategoryIndex = this.categories.findIndex(
          (cat) => cat.id === resolveEffectiveCategory(b, this.selectedBook)
        );

        // If category not found, put at end
        const aIndex = aCategoryIndex === -1 ? 9999 : aCategoryIndex;
        const bIndex = bCategoryIndex === -1 ? 9999 : bCategoryIndex;

        // Primary sort by category order
        const categoryComparison = aIndex - bIndex;

        if (categoryComparison !== 0) {
          return this.sortDirection === 'asc' ? categoryComparison : -categoryComparison;
        }

        // Secondary sort by name within same category
        return this.getCharacterDisplayName(a).localeCompare(this.getCharacterDisplayName(b));
      });
    }

    return sorted;
  }

  getCharacterDisplayName(character: Character): string {
    return getCharacterDisplayName(character);
  }

  // Methods for view components
  selectRecord(character: Character): void {
    this.recordSelection?.select({ kind: 'character', id: character.id });
  }

  private publishRecords(): void {
    if (!this.recordSelection) return;
    const ids = this.recordPanel && !this.isLoading && !this.loadFailed
      ? new Set(this.getNavigationCharacters().map(character => character.id)) : [];
    this.recordSelection.setList([...ids].map(id => ({ kind: 'character', id })));
  }

  onViewCharacterClick(character: Character): void {
    this.editCharacter(character);
  }

  onViewCharacterDelete(event: { character: Character; event: Event }): void {
    this.deleteCharacter(event.character, event.event);
  }

  onViewCharacterDuplicate(character: Character): void {
    void this.characterDuplicate.duplicate(character);
  }

  onViewCharacterSelectionToggle(characterId: string): void {
    this.toggleCharacterSelection(characterId);
  }

  getGroupedCharacters(): Array<{
    categoryId: string;
    characters: Character[];
  }> {
    return this.groupedCharacters;
  }

  private recomputeGroups(): void {
    this.groupedCharacters = this.computeGroupedCharacters();
    this.groupedByTag = this.computeGroupedByTag();
    this.groupedByCast = this.computeGroupedByCast();
    this.groupedByBook = this.computeGroupedByBook();
    this.publishRecords();
  }

  private computeGroupedCharacters(): Array<{
    categoryId: string;
    characters: Character[];
  }> {
    const grouped = new Map<string, Character[]>();
    const knownCategoryIds = new Set(this.categories.map((category) => category.id));

    // Group characters by effective category (book override when book filter set).
    // A category id missing from metadata (e.g. deleted in Settings) goes to
    // Uncategorized, so stale metadata never hides a character from the list.
    for (const character of this.filteredCharacters) {
      const effective = resolveEffectiveCategory(character, this.selectedBook);
      const categoryId =
        effective && knownCategoryIds.has(effective) ? effective : 'uncategorized';
      if (!grouped.has(categoryId)) {
        grouped.set(categoryId, []);
      }
      grouped.get(categoryId)!.push(character);
    }

    // Sort groups by category order in metadata and convert to array
    const result: Array<{ categoryId: string; characters: Character[] }> = [];

    // First add categories in the order they appear in metadata
    for (const category of this.categories) {
      if (grouped.has(category.id)) {
        result.push({
          categoryId: category.id,
          characters: grouped.get(category.id)!,
        });
      }
    }

    // Then Uncategorized. In Characters it is always shown (even empty) so a
    // character can be dropped there to clear its category; not with a Book
    // filter, where a drop sets a per-book category and cannot clear it.
    if (!knownCategoryIds.has(UNCATEGORIZED_CATEGORY_ID)
      && (grouped.has(UNCATEGORIZED_CATEGORY_ID) || (this.collection === 'characters' && !this.selectedBook))) {
      result.push({
        categoryId: UNCATEGORIZED_CATEGORY_ID,
        characters: grouped.get(UNCATEGORIZED_CATEGORY_ID) ?? [],
      });
    }

    return result;
  }

  private updateCategoryDropListIds(): void {
    this.categoryDropListIds = this.groupedCharacters.map((group) =>
      this.getCategoryDropListId(group.categoryId)
    );
  }

  // --- Drag to Drawer / Lore ---

  drawerDropHighlighted = false;
  loreDropHighlighted = false;
  charactersDropHighlighted = false;

  @ViewChild('drawerToggle')
  private drawerToggle?: ElementRef<HTMLElement>;

  @ViewChild('loreToggle')
  private loreToggle?: ElementRef<HTMLElement>;

  @ViewChild('charactersToggle')
  private charactersToggle?: ElementRef<HTMLElement>;

  /** Live hover highlight on the collection toggles while a character is being dragged. */
  @HostListener('document:mousemove', ['$event'])
  onDocumentMouseMoveWhileDragging(event: MouseEvent): void {
    if (!this.isDraggingCharacter) return;
    const target = this.collectionDropTargetAt(event.clientX, event.clientY);
    const overDrawer = target === 'drawer';
    const overLore = target === 'lore';
    const overCharacters = target === 'characters';
    if (overDrawer !== this.drawerDropHighlighted || overLore !== this.loreDropHighlighted
      || overCharacters !== this.charactersDropHighlighted) {
      this.drawerDropHighlighted = overDrawer;
      this.loreDropHighlighted = overLore;
      this.charactersDropHighlighted = overCharacters;
      this.cdr.markForCheck();
    }
  }

  private clearCollectionDropHighlights(): void {
    this.drawerDropHighlighted = false;
    this.loreDropHighlighted = false;
    this.charactersDropHighlighted = false;
  }

  getCharacterPaneDropListId(): string {
    return 'character-pane-drop-list';
  }

  private isPointerOver(el: HTMLElement | undefined, clientX: number, clientY: number): boolean {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }

  /** Which collection toggle (if any) accepts a drop at this point; the current collection never does. */
  private collectionDropTargetAt(clientX: number, clientY: number): 'drawer' | 'lore' | 'characters' | null {
    if (!this.drawerMode && this.isPointerOver(this.drawerToggle?.nativeElement, clientX, clientY)) {
      return 'drawer';
    }
    if (!this.loreMode && !this.drawerMode && this.isPointerOver(this.loreToggle?.nativeElement, clientX, clientY)) {
      return 'lore';
    }
    if (this.loreMode && this.isPointerOver(this.charactersToggle?.nativeElement, clientX, clientY)) {
      return 'characters';
    }
    return null;
  }

  private collectionDropTarget(event: CdkDragDrop<Character[]>): 'drawer' | 'lore' | 'characters' | null {
    const point = event.dropPoint;
    return point ? this.collectionDropTargetAt(point.x, point.y) : null;
  }

  /** Moves the dragged character when dropped on a collection toggle; returns whether it was handled. */
  private async handleCollectionDrop(event: CdkDragDrop<Character[]>): Promise<boolean> {
    const target = this.collectionDropTarget(event);
    if (target === 'drawer') {
      await this.moveDraggedCharacterToDrawer(event);
    } else if (target === 'lore') {
      await this.moveDraggedCharacterToLore(event);
    } else if (target === 'characters') {
      await this.moveDraggedLoreFigureToCharacters(event);
    }
    return target !== null;
  }

  async onPaneDrop(event: CdkDragDrop<Character[]>): Promise<void> {
    this.clearCollectionDropHighlights();
    this.cdr.markForCheck();
    await this.handleCollectionDrop(event);
  }

  private async moveDraggedCharacterToDrawer(event: CdkDragDrop<Character[]>): Promise<void> {
    const draggedCharacter = event.item.data as Character | undefined;
    if (!draggedCharacter || this.drawerMode) {
      return;
    }

    const displayName = this.getCharacterDisplayName(draggedCharacter);
    try {
      await this.characterService.moveToDraft(draggedCharacter.id);
      this.notificationService.showSuccess(`"${displayName || 'Unnamed draft'}" moved to the Drawer.`);
    } catch (error) {
      this.notificationService.showError(
        error instanceof Error ? error.message : `Failed to move character to the Drawer: ${error}`
      );
      this.logger.error('Move to draft error:', error);
      this.cdr.markForCheck();
    }
  }

  private async moveDraggedCharacterToLore(event: CdkDragDrop<Character[]>): Promise<void> {
    const draggedCharacter = event.item.data as Character | undefined;
    if (!draggedCharacter || draggedCharacter.lore || draggedCharacter.draft) {
      return;
    }

    const displayName = this.getCharacterDisplayName(draggedCharacter);
    try {
      const updated = await this.characterService.updateCharacter(draggedCharacter.id, { lore: true });
      if (!updated) {
        this.notificationService.showError('Could not move character to Lore.');
        return;
      }
      this.notificationService.showSuccess(`"${displayName}" moved to Lore.`);
    } catch (error) {
      this.notificationService.showError(
        error instanceof Error ? error.message : `Failed to move character to Lore: ${error}`
      );
      this.logger.error('Move to Lore error:', error);
      this.cdr.markForCheck();
    }
  }

  /** Lore figure → Characters; keeps its category when it still exists, otherwise Uncategorized. */
  private async moveDraggedLoreFigureToCharacters(event: CdkDragDrop<Character[]>): Promise<void> {
    const draggedCharacter = event.item.data as Character | undefined;
    if (!draggedCharacter?.lore) {
      return;
    }

    const knownCategory = this.categories.some((category) => category.id === draggedCharacter.category);
    const category = knownCategory ? draggedCharacter.category : UNCATEGORIZED_CATEGORY_ID;
    const displayName = this.getCharacterDisplayName(draggedCharacter);
    try {
      const updated = await this.characterService.updateCharacter(draggedCharacter.id, { lore: false, category });
      if (!updated) {
        this.notificationService.showError('Could not move Lore figure to Characters.');
        return;
      }
      this.notificationService.showSuccess(
        `"${displayName}" moved to Characters (${this.metadataHelper.getCategoryName(category)}).`
      );
    } catch (error) {
      this.notificationService.showError(
        error instanceof Error ? error.message : `Failed to move Lore figure to Characters: ${error}`
      );
      this.logger.error('Move to Characters error:', error);
      this.cdr.markForCheck();
    }
  }


  async onCategoryDrop(event: CdkDragDrop<Character[]>, targetCategoryId: string): Promise<void> {
    this.activeDropCategoryId = null;
    this.clearCollectionDropHighlights();
    if (await this.handleCollectionDrop(event)) {
      return;
    }
    if (!this.isCategoryDragDropEnabled()) {
      return;
    }

    const draggedCharacter = event.item.data as Character | undefined;
    if (!draggedCharacter) {
      return;
    }

    // Dropped back into its own group: nothing to change. Also keeps a stale
    // category id (shown under Uncategorized) from being rewritten on disk.
    const bookId = this.selectedBook;
    if (resolveEffectiveCategory(draggedCharacter, bookId) === targetCategoryId
      || event.previousContainer === event.container) {
      return;
    }

    // With a Book filter the groups show each character's category in that book,
    // so the drop sets (or clears) the book's category override.
    let change: Partial<CharacterFormData> = { category: targetCategoryId };
    if (bookId) {
      const bookName = this.metadataHelper.getBookName(bookId);
      if (!(draggedCharacter.books ?? []).includes(bookId)) {
        this.notificationService.showError(
          `"${draggedCharacter.name}" is not in ${bookName}; add the book to the character first.`
        );
        return;
      }
      if (!this.categories.some((category) => category.id === targetCategoryId)) {
        this.notificationService.showError(
          `A character can't be Uncategorized in just one book. Clear the Book filter to remove its category.`
        );
        return;
      }
      const bookCategories = { ...(draggedCharacter.bookCategories ?? {}) };
      if (targetCategoryId === draggedCharacter.category) {
        delete bookCategories[bookId];
      } else {
        bookCategories[bookId] = targetCategoryId;
      }
      change = { bookCategories };
    }

    try {
      this.isUpdatingCategory = true;
      const updated = await this.characterService.updateCharacter(draggedCharacter.id, change);

      if (!updated) {
        this.notificationService.showError('Could not move character to the selected category.');
        return;
      }

      const targetCategoryName = this.metadataHelper.getCategoryName(targetCategoryId);
      const scope = bookId ? ` in ${this.metadataHelper.getBookName(bookId)}` : '';
      this.notificationService.showSuccess(`Moved "${updated.name}" to ${targetCategoryName}${scope}.`);
    } catch (error) {
      this.logger.error('Failed to move character to category:', error);
      this.notificationService.showError('Failed to move character. Please try again.');
    } finally {
      this.isUpdatingCategory = false;
      this.updateCategoryDropListIds();
    }
  }

  getGroupedByTag(): Array<{ tagId: string; characters: Character[] }> {
    return this.groupedByTag;
  }

  getGroupedByCast(): Array<{ castId: string; characters: Character[] }> {
    return this.groupedByCast;
  }

  getGroupedByBook(): Array<{ bookId: string; characters: Character[] }> {
    return this.groupedByBook;
  }

  private computeGroupedByTag(): Array<{ tagId: string; characters: Character[] }> {
    const grouped = new Map<string, Character[]>();
    const knownTagIds = new Set(this.tags.map((tag) => tag.id));

    // Group characters by tag (characters can appear in multiple groups).
    // Tag ids missing from metadata (e.g. deleted in Settings) are ignored; a
    // character left with no known tag goes to Untagged instead of vanishing.
    for (const character of this.filteredCharacters) {
      const knownTags = (resolveEffectiveTags(character, this.selectedBook) ?? [])
        .filter((tagId) => knownTagIds.has(tagId));
      if (knownTags.length > 0) {
        for (const tagId of knownTags) {
          if (!grouped.has(tagId)) {
            grouped.set(tagId, []);
          }
          grouped.get(tagId)!.push(character);
        }
      } else {
        // Characters with no tags
        if (!grouped.has('untagged')) {
          grouped.set('untagged', []);
        }
        grouped.get('untagged')!.push(character);
      }
    }

    // Sort groups by tag order in metadata and convert to array
    const result: Array<{ tagId: string; characters: Character[] }> = [];

    // First add tags in the order they appear in metadata
    for (const tag of this.tags) {
      if (grouped.has(tag.id)) {
        result.push({
          tagId: tag.id,
          characters: grouped.get(tag.id)!,
        });
      }
    }

    // Then add any untagged characters
    if (grouped.has('untagged')) {
      result.push({
        tagId: 'untagged',
        characters: grouped.get('untagged')!,
      });
    }

    return result;
  }

  private computeGroupedByCast(): Array<{ castId: string; characters: Character[] }> {
    const grouped = new Map<string, Character[]>();
    const characterCastIds = new Map<string, string[]>();

    for (const cast of this.casts) {
      for (const characterId of cast.characterIds) {
        const existing = characterCastIds.get(characterId) || [];
        existing.push(cast.id);
        characterCastIds.set(characterId, existing);
      }
    }

    // Group characters by cast (characters can appear in multiple groups)
    for (const character of this.filteredCharacters) {
      const castIds = characterCastIds.get(character.id) || [];
      if (castIds.length > 0) {
        for (const castId of castIds) {
          if (!grouped.has(castId)) {
            grouped.set(castId, []);
          }
          grouped.get(castId)!.push(character);
        }
      } else {
        if (!grouped.has('no-cast')) {
          grouped.set('no-cast', []);
        }
        grouped.get('no-cast')!.push(character);
      }
    }

    const result: Array<{ castId: string; characters: Character[] }> = [];

    for (const cast of this.casts) {
      if (grouped.has(cast.id)) {
        result.push({
          castId: cast.id,
          characters: grouped.get(cast.id)!,
        });
      }
    }

    if (grouped.has('no-cast')) {
      result.push({
        castId: 'no-cast',
        characters: grouped.get('no-cast')!,
      });
    }

    return result;
  }

  private computeGroupedByBook(): Array<{ bookId: string; characters: Character[] }> {
    const grouped = new Map<string, Character[]>();

    // Group characters by book (characters can appear in multiple groups)
    for (const character of this.filteredCharacters) {
      if (character.books && character.books.length > 0) {
        for (const bookId of character.books) {
          if (!grouped.has(bookId)) {
            grouped.set(bookId, []);
          }
          grouped.get(bookId)!.push(character);
        }
      } else {
        if (!grouped.has('no-book')) {
          grouped.set('no-book', []);
        }
        grouped.get('no-book')!.push(character);
      }
    }

    const result: Array<{ bookId: string; characters: Character[] }> = [];

    for (const book of this.books) {
      if (grouped.has(book.id)) {
        result.push({
          bookId: book.id,
          characters: grouped.get(book.id)!,
        });
      }
    }

    if (grouped.has('no-book')) {
      result.push({
        bookId: 'no-book',
        characters: grouped.get('no-book')!,
      });
    }

    return result;
  }

  onAnyCharacterDragStarted(): void {
    this.renderScheduler.pause();
    this.isDraggingCharacter = true;
  }

  onAnyCharacterDragEnded(): void {
    setTimeout(() => {
      this.isDraggingCharacter = false;
      this.renderScheduler.resume();
      this.clearCollectionDropHighlights();
      this.activeDropCategoryId = null;
      this.cdr.markForCheck();
    }, 0);
  }

  onCategoryDragEntered(categoryId: string): void {
    if (!this.isCategoryDragDropEnabled() || !this.isDraggingCharacter) {
      return;
    }
    this.activeDropCategoryId = categoryId;
  }

  onCategoryDragExited(categoryId: string): void {
    if (this.activeDropCategoryId === categoryId) {
      this.activeDropCategoryId = null;
    }
  }
}
