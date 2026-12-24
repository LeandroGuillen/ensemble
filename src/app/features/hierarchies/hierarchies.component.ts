import { ViewTabDirective, ViewTabsComponent } from '../../shared/view-tabs/view-tabs.component';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { SagaZoomService } from '../../core/services/saga-zoom.service';
import {
  ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, OnInit, ViewChild, inject,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Character } from '../../core/interfaces/character.interface';
import { Project } from '../../core/interfaces/project.interface';
import { CharacterService } from '../../core/services/character.service';
import { ColorPaletteService } from '../../core/services/color-palette.service';
import { HierarchyService, HierarchyState } from '../../core/services/hierarchy.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import {
  HierarchyCollectionKind, HierarchyData, HierarchyLayout, HierarchyLink, HierarchyLinkKind,
  HierarchyMembership, HierarchyNode, HierarchyTier, PositionedHierarchyNode, ResolvedNodeColor,
  addChildFromProgenitor, addLink, addTier, autoOrderNodes, computeHierarchyLayout,
  defaultHierarchyMembership, getLineageHighlight, hierarchyMembership, includeHierarchyCharacter,
  isHierarchyMember, moveNode, placeNode, removeLink, removeNode, removeTier, reorderTier,
  resolveNodeColor, setHierarchyMembership, updateLink, updateNode, updateTier,
} from '../../core/utils/hierarchy.utils';
import { isBlockingDialogOpen, isEditableKeyboardTarget } from '../../core/utils/list-keyboard.utils';
import { markdownExcerpt } from '../../core/utils/markdown-excerpt.utils';
import { CharacterPortraitCardComponent } from '../../shared/character-portrait-card/character-portrait-card.component';
import { ModalFrameComponent } from '../../shared/modal-frame/modal-frame.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';

type Modal = 'create' | 'rename' | 'membership' | 'delete' | 'add-tier' | 'edit-tier' | 'delete-tier' | 'child';
type MembershipField = 'tags' | 'categories' | 'books';
type MemberOverride = 'automatic' | 'include' | 'exclude';
type HandleSide = 'top' | 'right' | 'bottom' | 'left';
type Point = { x: number; y: number };
type PointerDrag = { pointerId: number; start: Point; current: Point; origin: Point; nodeId?: string; moved: boolean };
type LinkDrag = {
  pointerId: number; sourceId: string; side: HandleSide;
  startClient: Point; startWorld: Point; currentWorld: Point; moved: boolean; targetId: string | null;
};
type DropTarget = { tierId: string; order: number; x: number; y: number; height: number };
type LinkView = { link: HierarchyLink; path: string; midpoint: Point; color: string; labelWidth: number };
type Relation = { link: HierarchyLink; characterId: string };

const TIER_HEADER_WIDTH = 144;
const VIEW_PADDING = 20;
const CARD_CLICK_DELAY = 220;
let nextCanvasId = 0;

@Component({
  selector: 'app-hierarchies',
  imports: [ViewTabsComponent, ViewTabDirective, RouterLink, FormsModule, NgTemplateOutlet, CharacterPortraitCardComponent, ModalFrameComponent, PageHeaderComponent, ProjectReadOnlyDirective],
  templateUrl: './hierarchies.component.html',
  styleUrl: './hierarchies.component.scss',
})
export class HierarchiesComponent implements OnInit {
  private readonly sagaZoom = inject(SagaZoomService);
  private readonly service = inject(HierarchyService);
  private readonly characterService = inject(CharacterService);
  private readonly projectService = inject(ProjectService);
  private readonly paletteService = inject(ColorPaletteService);
  private readonly notifications = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly navigationLayout = inject(NavigationLayoutService);
  bookId: string | null = null;

  readonly canvasId = `hierarchy-canvas-${++nextCanvasId}`;
  readonly headerWidth = TIER_HEADER_WIDTH;
  readonly handleSides: HandleSide[] = ['top', 'right', 'bottom', 'left'];
  readonly collections: { id: HierarchyCollectionKind; label: string }[] = [
    { id: 'lore', label: 'Lore' }, { id: 'characters', label: 'Characters' },
  ];
  readonly excerpt = markdownExcerpt;

  state: HierarchyState | null = null;
  project: Project | null = null;
  characters: Character[] = [];
  characterMap = new Map<string, Character>();
  members: Character[] = [];
  unplaced: Character[] = [];
  layout: HierarchyLayout | null = null;
  nodeColors = new Map<string, ResolvedNodeColor>();
  linkViews: LinkView[] = [];
  selectedNodeId: string | null = null;
  selectedLinkId: string | null = null;
  editingLinkId: string | null = null;
  inlineLinkLabel = '';
  lineage: ReturnType<typeof getLineageHighlight> | null = null;
  connect: { from: string; kind: HierarchyLinkKind } | null = null;
  showLateral = true;
  trayOpen = false;
  traySearch = '';
  trayDragId: string | null = null;
  trayDropHover = false;
  search = '';
  searchOpen = false;
  busy = false;

  modal: Modal | null = null;
  modalError = '';
  nameDraft = '';
  membershipDraft = defaultHierarchyMembership();
  memberSearch = '';
  tierDraft: HierarchyTier | null = null;
  destinationTierId = '';
  progenitorId = '';
  childLinkSide: HandleSide = 'bottom';
  childTierId = '';
  childRole = '';
  childLinkLabel = '';
  childSearch = '';
  private createdChild: Character | null = null;

  view = { x: VIEW_PADDING, y: VIEW_PADDING, scale: 1 };
  drag: PointerDrag | null = null;
  linkDrag: LinkDrag | null = null;
  dropTarget: DropTarget | null = null;
  private wantedHierarchyId: string | null = null;
  private currentCanvas?: SVGSVGElement;
  private resizeObserver?: ResizeObserver;
  private pendingFit = true;
  private viewport = { width: 0, height: 0 };
  private searchMatchId: string | null = null;
  private centerAfterResizeId: string | null = null;
  private cardClickTimer?: ReturnType<typeof setTimeout>;
  private inlineEditStartedAt = 0;
  private thumbnailRequest = 0;

  @ViewChild('options') private optionsMenu?: ElementRef<HTMLDetailsElement>;
  @ViewChild('trayPanel') private trayPanel?: ElementRef<HTMLElement>;
  @ViewChild('unplacedButton') private unplacedButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('inlineLinkInput') private inlineLinkInput?: ElementRef<HTMLInputElement>;

  @ViewChild('canvas') set canvas(ref: ElementRef<SVGSVGElement> | undefined) {
    const element = ref?.nativeElement;
    if (element === this.currentCanvas) return;
    this.resizeObserver?.disconnect();
    this.currentCanvas = element;
    this.viewport = { width: 0, height: 0 };
    if (!this.currentCanvas) return;
    this.pendingFit = true;
    this.resizeObserver = new ResizeObserver(() => {
      const canvas = this.currentCanvas;
      if (!canvas || this.destroyRef.destroyed) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      if (this.pendingFit) {
        this.fitView();
      } else if (this.centerAfterResizeId) {
        this.centerCard(this.centerAfterResizeId);
      }
      this.viewport = { width, height };
      this.cdr.markForCheck();
    });
    this.resizeObserver.observe(this.currentCanvas);
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      this.resizeObserver?.disconnect();
      this.cancelCardClick();
    });
    this.projectService.currentProject$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(project => {
      const changed = project?.path !== this.project?.path;
      const styleChanged = project?.metadata.settings.defaultCharacterStyle !== this.project?.metadata.settings.defaultCharacterStyle;
      this.project = project;
      if (changed) {
        this.resetContext();
        this.rebuild();
        if (project) this.reload();
      }
      if (changed || styleChanged) void this.loadThumbnails();
      this.cdr.markForCheck();
    });
    this.service.state$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(state => {
      const changed = state?.activeHierarchyId !== this.state?.activeHierarchyId;
      this.state = state;
      if (changed) this.resetContext();
      this.rebuild();
      this.cdr.markForCheck();
      this.applyRouteSelection();
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.bookId = params.get('book');
      this.wantedHierarchyId = params.get('id');
      this.applyRouteSelection();
    });
    this.characterService.getReferenceCharacters().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(characters => {
      this.characters = characters;
      this.characterMap = new Map(characters.map(character => [character.id, character]));
      this.rebuild();
      void this.loadThumbnails();
      this.cdr.markForCheck();
    });
    this.paletteService.palette$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.cdr.markForCheck());
  }

  get hierarchy(): HierarchyData | null { return this.state?.activeHierarchy?.hierarchy ?? null; }
  get readOnly(): boolean { return !!(this.state?.readOnly || this.state?.error || this.project?.readOnly); }
  get editable(): boolean { return !!this.state && !this.readOnly && !this.busy; }
  get colors(): string[] { return [...new Set(this.paletteService.getAllColors())]; }
  get tiers(): HierarchyTier[] { return this.hierarchy?.tiers ?? []; }
  get bandWidth(): number {
    const layoutWidth = this.layout?.width ?? 0;
    const fittedWidth = this.viewport.width > 0 ? Math.max(0, this.viewport.width - 2 * VIEW_PADDING) : 0;
    return Math.max(layoutWidth, fittedWidth);
  }
  get viewTransform(): string {
    return `translate(${this.view.x} ${this.view.y}) scale(${this.view.scale})`;
  }
  get selectedNode(): HierarchyNode | undefined { return this.layout?.nodeMap.get(this.selectedNodeId ?? '')?.node; }
  get selectedLink(): HierarchyLink | undefined { return this.hierarchy?.links.find(link => link.id === this.selectedLinkId); }
  get filteredUnplaced(): Character[] { return this.unplaced.filter(character => this.matches(character, this.traySearch)); }
  get searchMatches(): PositionedHierarchyNode[] {
    const query = this.search.trim();
    return query ? (this.layout?.nodes ?? []).filter(({ node }) =>
      this.matches(this.characterMap.get(node.characterId), query, node.role)) : [];
  }
  get membershipOptions(): { field: MembershipField; title: string; choices: { id: string; name: string }[] }[] {
    const metadata = this.project?.metadata;
    return [
      { field: 'tags', title: 'Tags', choices: metadata?.tags ?? [] },
      { field: 'categories', title: 'Categories', choices: metadata?.categories ?? [] },
      { field: 'books', title: 'Books', choices: metadata?.books.map(book => ({ id: book.id, name: getBookDisplayName(book) })) ?? [] },
    ];
  }
  get draftMemberCount(): number {
    const preview: HierarchyData = {
      tiers: [], nodes: [], links: [], notes: '', ...this.hierarchy, membership: this.membershipDraft,
    };
    return this.characters.filter(character => isHierarchyMember(preview, character)).length;
  }
  get overrideCandidates(): Character[] {
    return this.characters.filter(character => this.matches(character, this.memberSearch));
  }
  get childCandidates(): Character[] {
    const placed = new Set(this.hierarchy?.nodes.map(node => node.characterId));
    const unplacedIds = new Set(this.unplaced.map(character => character.id));
    const other = this.characters.filter(character => !placed.has(character.id) && !unplacedIds.has(character.id));
    return [...this.unplaced, ...other].filter(character => this.matches(character, this.childSearch));
  }
  get canCreateChild(): boolean {
    return !!this.childSearch.trim();
  }
  reload(force = false): void {
    void this.service.load(force).catch(error => this.notifications.showError(String(error)));
  }

  switchHierarchy(id: string): void {
    this.service.selectHierarchy(id);
    this.writeRoute(id);
  }

  private applyRouteSelection(): void {
    const id = this.wantedHierarchyId;
    if (!id || !this.state?.hierarchies.some(entry => entry.id === id)) return;
    this.wantedHierarchyId = null;
    if (id !== this.state.activeHierarchyId) this.service.selectHierarchy(id);
  }

  private writeRoute(id: string | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { id }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private resetContext(): void {
    this.clearSelection();
    this.modal = null;
    this.drag = null;
    this.linkDrag = null;
    this.dropTarget = null;
    this.search = '';
    this.searchOpen = false;
    this.searchMatchId = null;
    this.traySearch = '';
    this.trayDragId = null;
    this.trayDropHover = false;
    this.pendingFit = true;
    this.view = { x: VIEW_PADDING, y: VIEW_PADDING, scale: 1 };
  }

  private rebuild(): void {
    const hierarchy = this.hierarchy;
    if (!hierarchy) {
      this.members = [];
      this.unplaced = [];
      this.layout = null;
      this.linkViews = [];
      return;
    }

    this.members = this.characters.filter(character => isHierarchyMember(hierarchy, character));
    const placed = new Set(hierarchy.nodes.map(node => node.characterId));
    this.unplaced = this.members.filter(character => !placed.has(character.id));
    const visibleIds = new Set(this.members.map(character => character.id));
    this.layout = computeHierarchyLayout(hierarchy, visibleIds);
    this.nodeColors = new Map();
    for (const { node } of this.layout.nodes) {
      this.nodeColors.set(node.characterId, resolveNodeColor(hierarchy, node.characterId));
    }
    this.linkViews = [];
    for (const link of hierarchy.links) {
      const from = this.layout.nodeMap.get(link.from);
      const to = this.layout.nodeMap.get(link.to);
      if (from && to) this.linkViews.push(this.makeLinkView(link, from, to));
    }
    if ((this.selectedNodeId && !this.layout.nodeMap.has(this.selectedNodeId)) ||
        (this.selectedLinkId && !this.linkViews.some(({ link }) => link.id === this.selectedLinkId))) {
      this.clearSelection();
    }
    this.lineage = this.selectedNodeId ? getLineageHighlight(hierarchy, this.selectedNodeId) : null;
    if (this.pendingFit && this.currentCanvas && this.layout?.tiers.length) this.fitView();
  }

  private async loadThumbnails(): Promise<void> {
    const request = ++this.thumbnailRequest;
    try {
      await this.characterService.loadThumbnailsForCharacters(this.characters);
    } catch {
      // The portrait fallback also covers thumbnails that could not be loaded.
    } finally {
      if (request === this.thumbnailRequest && !this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  thumbnail(id: string): string | null { return this.characterService.getCachedThumbnail(id); }
  characterName(id: string): string { return this.characterMap.get(id)?.name ?? 'Missing character'; }
  characterHref(id: string): string { return '/character/' + encodeURIComponent(id); }
  placeholderColor(id: string): string {
    const character = this.characterMap.get(id);
    if (character?.tags?.length) {
      const tag = this.project?.metadata.tags.find(entry => entry.id === character.tags[0]);
      if (tag?.color) return tag.color;
    }
    return this.cssColor(this.nodeColors.get(id)?.color, '#6b7280');
  }

  private matches(character: Character | undefined, term: string, role = ''): boolean {
    const query = term.trim().toLocaleLowerCase();
    return !query || [character?.name ?? '', ...(character?.aliases ?? []), role]
      .some(value => value.toLocaleLowerCase().includes(query));
  }

  private async save(action: () => Promise<boolean>, fallback: string): Promise<boolean> {
    if (!this.editable) return false;
    this.busy = true;
    this.modalError = '';
    try {
      if (await action()) return true;
      this.reportError(this.service.lastError || fallback);
    } catch (error) {
      this.reportError(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
    return false;
  }

  private reportError(message: string): void {
    if (this.modal) this.modalError = message;
    else this.notifications.showError(message);
  }

  private apply(edit: (hierarchy: HierarchyData) => HierarchyData, fallback = 'Could not save hierarchy changes.'): Promise<boolean> {
    const hierarchy = this.hierarchy;
    if (!hierarchy) return Promise.resolve(false);
    return this.save(() => {
      const next = edit(hierarchy);
      return next === hierarchy ? Promise.resolve(true) : this.service.apply(next);
    }, fallback);
  }

  undo(): Promise<boolean> {
    if (!this.state?.canUndo) return Promise.resolve(false);
    return this.save(async () => {
      const id = this.state?.activeHierarchyId;
      const ok = await this.service.undo();
      if (ok && id !== this.state?.activeHierarchyId) this.writeRoute(this.state?.activeHierarchyId ?? null);
      return ok;
    }, 'Could not undo hierarchy changes.');
  }
  redo(): Promise<boolean> {
    if (!this.state?.canRedo) return Promise.resolve(false);
    return this.save(async () => {
      const id = this.state?.activeHierarchyId;
      const ok = await this.service.redo();
      if (ok && id !== this.state?.activeHierarchyId) this.writeRoute(this.state?.activeHierarchyId ?? null);
      return ok;
    }, 'Could not redo hierarchy changes.');
  }

  @HostListener('document:pointerdown', ['$event'])
  handleDocumentPointerDown(event: PointerEvent): void {
    const menu = this.optionsMenu?.nativeElement;
    if (menu?.open && !menu.contains(event.target as Node | null)) {
      menu.open = false;
    }
  }

  @HostListener('document:keydown', ['$event'])
  handleKey(event: KeyboardEvent): void {
    if (this.sagaZoom?.blocksPageShortcut(event)) return;
    if (event.defaultPrevented || this.modal || isBlockingDialogOpen()) return;
    if (event.key === 'Escape') {
      if (this.optionsMenu?.nativeElement.open) this.optionsMenu.nativeElement.open = false;
      else if (this.connect) this.connect = null;
      else if (this.searchOpen) this.searchOpen = false;
      else if (this.selectedNodeId || this.selectedLinkId) this.clearSelection();
      else return;
      event.preventDefault();
    } else if (
      (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z' &&
      !isEditableKeyboardTarget(event.target) && this.editable
    ) {
      if (event.shiftKey ? !this.state?.canRedo : !this.state?.canUndo) return;
      event.preventDefault();
      void (event.shiftKey ? this.redo() : this.undo());
    }
  }

  openModal(modal: Modal): void {
    if (this.busy || (modal !== 'membership' && !this.editable)) return;
    this.cancelCardClick();
    this.modalError = '';
    this.modal = modal;
    this.searchOpen = false;
    if (modal === 'create') {
      this.nameDraft = '';
      this.membershipDraft = defaultHierarchyMembership();
    } else if (modal === 'rename') {
      this.nameDraft = this.state?.activeHierarchy?.name ?? '';
    } else if (modal === 'membership' && this.hierarchy) {
      this.membershipDraft = hierarchyMembership(this.hierarchy);
      this.memberSearch = '';
    }
  }

  closeModal(): void {
    if (!this.busy) this.modal = null;
  }

  async saveHierarchyName(): Promise<void> {
    const name = this.nameDraft.trim();
    if (!name) return;
    const id = this.state?.activeHierarchyId;
    const mode = this.modal;
    if (await this.save(async () => {
      if (mode === 'rename') return !!id && await this.service.renameHierarchy(id, name);
      const entry = await this.service.createHierarchy(name, { membership: this.membershipDraft });
      if (entry) this.switchHierarchy(entry.id);
      return !!entry;
    }, 'Could not save the hierarchy.')) this.closeModal();
  }

  async duplicateHierarchy(): Promise<void> {
    const id = this.state?.activeHierarchyId;
    if (id) await this.save(async () => {
      const entry = await this.service.duplicateHierarchy(id);
      if (entry) this.switchHierarchy(entry.id);
      return !!entry;
    }, 'Could not duplicate the hierarchy.');
  }

  async deleteHierarchy(): Promise<void> {
    const id = this.state?.activeHierarchyId;
    if (id && await this.save(() => this.service.deleteHierarchy(id), 'Could not delete the hierarchy.')) {
      this.writeRoute(this.state?.activeHierarchyId ?? null);
      this.closeModal();
    }
  }

  toggleCollection(id: HierarchyCollectionKind): void {
    const collections = this.membershipDraft.collections;
    this.membershipDraft = { ...this.membershipDraft, collections: collections.includes(id)
      ? collections.filter(value => value !== id) : [...collections, id] };
  }

  toggleMembershipField(field: MembershipField, id: string): void {
    const values = this.membershipDraft[field];
    this.membershipDraft = { ...this.membershipDraft, [field]: values.includes(id)
      ? values.filter(value => value !== id) : [...values, id] };
  }

  missingRuleChoices(field: MembershipField, choices: { id: string }[]): string[] {
    return this.membershipDraft[field].filter(id => !choices.some(choice => choice.id === id));
  }

  memberOverride(id: string): MemberOverride {
    if (this.membershipDraft.exclude.includes(id)) return 'exclude';
    return this.membershipDraft.include.includes(id) ? 'include' : 'automatic';
  }

  setMemberOverride(id: string, override: MemberOverride): void {
    this.membershipDraft = {
      ...this.membershipDraft,
      include: [...this.membershipDraft.include.filter(value => value !== id), ...(override === 'include' ? [id] : [])],
      exclude: [...this.membershipDraft.exclude.filter(value => value !== id), ...(override === 'exclude' ? [id] : [])],
    };
  }

  async saveMembership(): Promise<void> {
    if (await this.apply(hierarchy => setHierarchyMembership(hierarchy, this.membershipDraft))) this.closeModal();
  }

  openTier(tier?: HierarchyTier): void {
    if (!this.editable) return;
    this.tierDraft = tier ? { ...tier } : null;
    this.nameDraft = tier?.name ?? '';
    this.openModal(tier ? 'edit-tier' : 'add-tier');
  }

  async saveTier(): Promise<void> {
    const name = this.nameDraft.trim();
    const tier = this.tierDraft;
    if (!name) return;
    let addedId = '';
    if (await this.apply(hierarchy => {
      if (tier) return updateTier(hierarchy, tier.id, { name, color: tier.color ?? '' });
      const added = addTier(hierarchy, name);
      addedId = added.tier.id;
      return added.hierarchy;
    })) {
      if (addedId && this.tiers.length === 1) {
        this.fitView();
      }
      this.closeModal();
    }
  }

  shiftTier(tierId: string, direction: -1 | 1): Promise<boolean> {
    return this.apply(hierarchy => reorderTier(hierarchy, tierId, direction));
  }

  openDeleteTier(tier: HierarchyTier): void {
    this.tierDraft = { ...tier };
    this.destinationTierId = '';
    this.openModal('delete-tier');
  }

  async deleteTier(): Promise<void> {
    const tier = this.tierDraft;
    if (tier && await this.apply(hierarchy => {
      const destination = this.destinationTierId || null;
      const next = !destination && hierarchy.nodes.some(node => node.tierId === tier.id)
        ? this.preservePlacedMembership(hierarchy) : hierarchy;
      return removeTier(next, tier.id, destination);
    })) this.closeModal();
  }

  tierIndex(id: string): number { return this.tiers.findIndex(tier => tier.id === id); }

  tierCardCount(id: string): number {
    return this.hierarchy?.nodes.filter(node => node.tierId === id).length ?? 0;
  }

  placeAllUnplaced(): Promise<boolean> {
    const firstTierId = this.tiers[0]?.id;
    const candidates = this.unplaced;
    if (!firstTierId || !candidates.length) return Promise.resolve(false);
    return this.apply(hierarchy => candidates.reduce((next, member) => placeNode(next, member.id, firstTierId), hierarchy));
  }

  trayDragStart(event: DragEvent, character: Character): void {
    if (!this.editable || !this.tiers.length) {
      event.preventDefault();
      return;
    }
    this.trayDragId = character.id;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', character.id);
    }
  }

  trayDragEnd(): void {
    this.trayDragId = null;
    this.dropTarget = null;
  }

  stageDragOver(event: DragEvent): void {
    if (!this.trayDragId || !this.editable || !this.tiers.length) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.dropTarget = this.computeDropTarget(event.clientX, event.clientY);
  }

  stageDragLeave(event: DragEvent, stage: HTMLElement): void {
    if (!this.trayDragId) return;
    if (!stage.contains(event.relatedTarget as Node | null)) {
      this.dropTarget = null;
    }
  }

  stageDrop(event: DragEvent): void {
    const id = this.trayDragId ?? event.dataTransfer?.getData('text/plain') ?? null;
    if (!id || !this.editable || !this.tiers.length) return;
    event.preventDefault();
    const target = this.dropTarget ?? this.computeDropTarget(event.clientX, event.clientY);
    this.trayDragId = null;
    this.dropTarget = null;
    if (!target || !this.unplaced.some(character => character.id === id)) return;
    void this.apply(hierarchy => placeNode(hierarchy, id, target.tierId, { order: target.order }));
  }

  editRole(node: HierarchyNode, input: HTMLInputElement): void {
    const role = input.value.trim();
    input.value = role;
    if (role !== (node.role ?? '')) {
      void this.apply(hierarchy => updateNode(hierarchy, node.characterId, { role })).then(ok => {
        if (!ok) input.value = node.role ?? '';
      });
    }
  }

  editNodeTier(node: HierarchyNode, tierId: string): Promise<boolean> {
    return this.apply(hierarchy => moveNode(hierarchy, node.characterId, tierId));
  }

  editNodeColor(nodeId: string, color: string | null): Promise<boolean> {
    return this.apply(hierarchy => updateNode(hierarchy, nodeId, { color }));
  }

  removeCard(nodeId: string, exclude = false): Promise<boolean> {
    return this.apply(hierarchy => removeNode(this.preservePlacedMembership(hierarchy), nodeId, exclude));
  }

  private preservePlacedMembership(hierarchy: HierarchyData): HierarchyData {
    if (hierarchy.membership) return hierarchy;
    return setHierarchyMembership(hierarchy, {
      ...defaultHierarchyMembership(), collections: [], include: hierarchy.nodes.map(node => node.characterId),
    });
  }

  orderCards(): Promise<boolean> {
    return this.apply(hierarchy => autoOrderNodes(hierarchy, new Set(this.layout?.nodeMap.keys())));
  }

  toggleLateral(): void {
    this.showLateral = !this.showLateral;
    if (!this.showLateral && this.selectedLink?.kind === 'lateral') this.clearSelection();
  }

  editLink(link: HierarchyLink, patch: Parameters<typeof updateLink>[2]): Promise<boolean> {
    return this.apply(hierarchy => {
      const next = updateLink(hierarchy, link.id, patch);
      if (next === hierarchy) throw new Error('A link of this kind already connects those cards in that direction.');
      return next;
    });
  }

  async changeLinkKind(link: HierarchyLink, input: HTMLSelectElement): Promise<void> {
    const kind = input.value === 'lateral' ? 'lateral' : 'hierarchy';
    if (kind === link.kind) return;
    if (!(await this.editLink(link, { kind }))) input.value = link.kind;
    else if (kind === 'lateral') this.showLateral = true;
  }

  editLinkLabel(link: HierarchyLink, input: HTMLInputElement): void {
    const label = input.value.trim();
    input.value = label;
    if (label !== (link.label ?? '')) {
      void this.editLink(link, { label }).then(ok => {
        if (!ok) input.value = link.label ?? '';
      });
    }
  }

  deleteLink(id: string): Promise<boolean> {
    return this.apply(hierarchy => removeLink(hierarchy, id));
  }

  relations(id: string, type: 'progenitors' | 'descendants' | 'lateral'): Relation[] {
    const links = this.hierarchy?.links ?? [];
    if (type === 'lateral') return links.filter(link => link.kind === 'lateral' && (link.from === id || link.to === id))
      .map(link => ({ link, characterId: link.from === id ? link.to : link.from }));
    return links.filter(link => link.kind === 'hierarchy' && (type === 'progenitors' ? link.to === id : link.from === id))
      .map(link => ({ link, characterId: type === 'progenitors' ? link.from : link.to }));
  }

  clearSelection(): void {
    this.cancelCardClick();
    this.selectedNodeId = this.selectedLinkId = this.editingLinkId = this.centerAfterResizeId = null;
    this.lineage = null;
    this.connect = null;
    this.cdr.markForCheck();
  }

  selectNode(id: string, center = false): void {
    this.cancelCardClick();
    if (!this.layout?.nodeMap.has(id) || !this.hierarchy) return;
    if (this.connect) {
      void this.connectTo(id);
      return;
    }
    this.selectedNodeId = id;
    this.selectedLinkId = null;
    this.lineage = getLineageHighlight(this.hierarchy, id);
    this.centerAfterResizeId = center ? id : null;
    if (center) this.centerCard(id);
    this.cdr.markForCheck();
  }

  selectLink(id: string): void {
    if (this.editingLinkId === id) return;
    this.clearSelection();
    this.selectedLinkId = id;
  }

  startInlineLinkEdit(event: MouseEvent, link: HierarchyLink): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.editable) return;
    this.clearSelection();
    this.selectedLinkId = link.id;
    this.editingLinkId = link.id;
    this.inlineLinkLabel = link.label ?? '';
    this.inlineEditStartedAt = Date.now();
    this.cdr.detectChanges();
    const focusInput = (): void => {
      if (this.destroyRef.destroyed || this.editingLinkId !== link.id) return;
      const input = this.inlineLinkInput?.nativeElement;
      if (input) {
        input.focus({ preventScroll: true });
        input.select();
      }
    };
    focusInput();
    requestAnimationFrame(focusInput);
    setTimeout(focusInput, 0);
  }

  commitInlineLinkEdit(link: HierarchyLink, fromBlur = false): void {
    if (this.editingLinkId !== link.id) return;
    if (fromBlur && Date.now() - this.inlineEditStartedAt < 120) {
      this.inlineLinkInput?.nativeElement.focus({ preventScroll: true });
      return;
    }
    const label = this.inlineLinkLabel.trim();
    this.editingLinkId = null;
    if (label !== (link.label ?? '')) {
      void this.editLink(link, { label });
    }
  }

  cancelInlineLinkEdit(event?: Event): void {
    event?.stopPropagation();
    event?.preventDefault();
    this.editingLinkId = null;
  }

  private cancelCardClick(): void {
    clearTimeout(this.cardClickTimer);
    this.cardClickTimer = undefined;
  }

  clickCard(event: MouseEvent, id: string): void {
    this.cancelCardClick();
    if (this.connect || event.detail === 0) {
      this.selectNode(id);
    } else if (event.detail === 1) {
      // The inspector changes the canvas width. Give double-click a chance to use the same card first.
      this.cardClickTimer = setTimeout(() => this.selectNode(id), CARD_CLICK_DELAY);
    }
  }

  doubleClickCard(id: string): void {
    this.cancelCardClick();
    this.openCharacter(id);
  }

  openCharacter(id: string): void {
    if (this.connect || !this.characterMap.has(id)) return;
    void this.router.navigate(['/character', id]);
  }

  beginConnect(from: string, kind: HierarchyLinkKind): void {
    if (!this.editable) return;
    if (kind === 'lateral') this.showLateral = true;
    this.connect = { from, kind };
  }

  private async connectTo(to: string): Promise<void> {
    const connect = this.connect;
    if (!connect || connect.from === to) return;
    let createdId = '';
    if (await this.apply(hierarchy => {
      const { hierarchy: next, link } = addLink(hierarchy, { ...connect, to });
      if (!link) throw new Error('A link of this kind already connects those cards.');
      createdId = link.id;
      return next;
    })) this.selectLink(createdId);
  }

  openChild(id: string): void {
    this.openConnectedCard(id, 'bottom');
  }

  openConnectedCard(id: string, side: HandleSide, preferredTierId?: string): void {
    if (!this.editable) return;
    const node = this.layout?.nodeMap.get(id)?.node;
    if (!node) return;
    this.progenitorId = id;
    this.childLinkSide = side;
    const currentIndex = this.tiers.findIndex(tier => tier.id === node.tierId);
    if (preferredTierId && this.tiers.some(tier => tier.id === preferredTierId)) {
      this.childTierId = preferredTierId;
    } else if (side === 'bottom') {
      this.childTierId = this.tiers[currentIndex + 1]?.id ?? '';
    } else if (side === 'top') {
      this.childTierId = this.tiers[Math.max(0, currentIndex - 1)]?.id ?? '';
    } else {
      this.childTierId = node.tierId;
    }
    this.childRole = this.childLinkLabel = this.childSearch = '';
    this.createdChild = null;
    this.openModal('child');
  }

  private childIsLore(progenitor?: Character): boolean {
    const membership = this.hierarchy ? hierarchyMembership(this.hierarchy) : defaultHierarchyMembership();
    return (membership.collections.includes('lore') && !membership.collections.includes('characters')) || (progenitor?.lore ?? true);
  }

  async addChild(existing?: Character): Promise<void> {
    const hierarchy = this.hierarchy;
    const hierarchyId = this.state?.activeHierarchyId;
    const projectPath = this.project?.path;
    const progenitorId = this.progenitorId;
    const side = this.childLinkSide;
    if (!hierarchy || !progenitorId || (!existing && !this.createdChild && !this.canCreateChild)) return;
    let child = existing ?? this.createdChild;
    if (await this.save(async () => {
      if (!child) {
        const rules = hierarchyMembership(hierarchy);
        const lore = this.childIsLore(this.characterMap.get(progenitorId));
        const metadata = this.project?.metadata;
        child = await this.characterService.createCharacter({
          name: this.childSearch.trim(),
          lore,
          tags: [...rules.tags],
          category: rules.categories[0] || (!lore ? metadata?.settings.defaultCategory || metadata?.categories[0]?.id || '' : ''),
          books: [...rules.books],
          content: '',
        });
      }
      if (this.destroyRef.destroyed || this.project?.path !== projectPath || this.state?.activeHierarchyId !== hierarchyId || this.readOnly) {
        return false;
      }
      if (!existing) this.createdChild = child;
      const current = this.hierarchy;
      const progenitor = current?.nodes.find(node => node.characterId === progenitorId);
      if (!current || !progenitor) return false;
      if (current.nodes.some(node => node.characterId === child?.id)) {
        throw new Error('This character already has a card. Drag an arrow onto it to connect.');
      }
      let next = current.membership && !isHierarchyMember(current, child)
        ? includeHierarchyCharacter(current, child.id) : current;
      let targetTierId = this.childTierId;
      if (!targetTierId) {
        const added = addTier(next, `Tier ${next.tiers.length + 1}`, { afterTierId: progenitor.tierId });
        next = added.hierarchy;
        targetTierId = added.tier.id;
      }
      const role = this.childRole.trim();
      const linkLabel = this.childLinkLabel.trim();
      if (side === 'bottom') {
        const result = addChildFromProgenitor(next, progenitorId, child.id, {
          targetTierId,
          role,
          linkLabel,
        });
        return this.service.apply(result.hierarchy);
      }
      const sameTierOrder = targetTierId === progenitor.tierId && (side === 'left' || side === 'right')
        ? (side === 'left' ? progenitor.order : progenitor.order + 1)
        : undefined;
      next = placeNode(next, child.id, targetTierId, {
        ...(sameTierOrder !== undefined ? { order: sameTierOrder } : {}),
        ...(role ? { role } : {}),
      });
      const linkInput = side === 'top'
        ? { from: child.id, to: progenitorId, kind: 'hierarchy' as const, label: linkLabel }
        : { from: progenitorId, to: child.id, kind: 'lateral' as const, label: linkLabel };
      const linked = addLink(next, linkInput);
      if (side === 'left' || side === 'right') this.showLateral = true;
      return this.service.apply(linked.hierarchy);
    }, 'Could not add the connected card to this hierarchy.')) {
      this.closeModal();
      if (child) this.selectNode(child.id, true);
    }
  }

  get pendingChild(): Character | null { return this.createdChild; }

  setSearch(query: string): void {
    this.search = query;
    this.searchOpen = true;
    this.searchMatchId = this.searchMatches[0]?.node.characterId ?? null;
    this.centerAfterResizeId = this.searchMatchId;
    if (this.searchMatchId) this.centerCard(this.searchMatchId);
  }

  closeSearchOnBlur(event: FocusEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) this.searchOpen = false;
  }

  chooseSearch(id = this.searchMatches[0]?.node.characterId): void {
    if (!id) return;
    this.search = this.characterName(id);
    this.searchMatchId = id;
    this.searchOpen = false;
    this.selectNode(id, true);
  }

  searchHit(id: string): boolean { return this.searchMatchId === id; }

  lineageRole(id: string): string | null {
    const lineage = this.lineage;
    if (!lineage) return null;
    if (lineage.focusId === id) return 'focus';
    if (lineage.ancestors.has(id)) return 'ancestor';
    if (lineage.descendants.has(id)) return 'descendant';
    if (this.showLateral && lineage.lateral.has(id)) return 'lateral';
    return 'unrelated';
  }

  cssColor(color: string | null | undefined, fallback = ''): string {
    return color && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : fallback;
  }

  pickerColor(color: string | undefined | null): string {
    const safe = this.cssColor(color);
    if (safe.length === 4) return '#' + [...safe.slice(1)].map(digit => digit.repeat(2)).join('');
    return safe || '#808080';
  }

  setColor(target: 'node' | 'link' | 'tier', id: string, color: string): void {
    const safe = this.cssColor(color);
    if (!this.editable || !safe) return;
    if (target === 'tier' && this.tierDraft?.id === id) this.tierDraft.color = safe;
    else if (target === 'node') void this.editNodeColor(id, safe);
    else if (target === 'link' && this.selectedLink?.id === id) void this.editLink(this.selectedLink, { color: safe });
  }

  colorLabel(resolved: ResolvedNodeColor | undefined): string {
    switch (resolved?.source) {
      case 'own': return 'Own color';
      case 'inherited': return `Inherited from ${this.characterName(resolved.inheritedFromId ?? '')}`;
      case 'tier': return 'Tier color';
      default: return 'Default';
    }
  }

  private makeLinkView(link: HierarchyLink, from: PositionedHierarchyNode, to: PositionedHierarchyNode): LinkView {
    let start: Point;
    let end: Point;
    let first: Point;
    let second: Point;
    if (link.kind === 'hierarchy') {
      start = { x: from.x + from.width / 2, y: from.y + from.height };
      end = { x: to.x + to.width / 2, y: to.y - 3 };
      const bend = Math.max(24, Math.abs(end.y - start.y) * 0.5);
      first = { x: start.x, y: start.y + bend };
      second = { x: end.x, y: end.y - bend };
    } else {
      const direction = from.x > to.x ? -1 : 1;
      if (from.tierIndex === to.tierIndex) {
        start = { x: from.x + from.width / 2, y: from.y };
        end = { x: to.x + to.width / 2, y: to.y };
        const rise = Math.min(72, 28 + Math.abs(end.x - start.x) * 0.13);
        first = { x: start.x + direction * 18, y: start.y - rise };
        second = { x: end.x - direction * 18, y: end.y - rise };
      } else {
        const sameColumn = Math.abs(from.x - to.x) < from.width;
        start = { x: from.x + (direction === 1 ? from.width : 0), y: from.y + from.height / 2 };
        end = { x: to.x + (direction === -1 || sameColumn ? to.width : 0), y: to.y + to.height / 2 };
        const bend = Math.max(28, Math.min(100, Math.abs(end.x - start.x) * 0.55));
        first = { x: start.x + direction * bend, y: start.y };
        second = { x: end.x + (sameColumn ? 1 : -direction) * bend, y: end.y };
      }
    }
    return {
      link,
      path: `M ${start.x} ${start.y} C ${first.x} ${first.y} ${second.x} ${second.y} ${end.x} ${end.y}`,
      midpoint: {
        x: (start.x + end.x + 3 * (first.x + second.x)) / 8,
        y: (start.y + end.y + 3 * (first.y + second.y)) / 8,
      },
      color: this.cssColor(link.color, link.kind === 'hierarchy'
        ? this.cssColor(this.nodeColors.get(link.from)?.color, 'var(--color-text-muted)') : 'var(--color-text-muted)'),
      labelWidth: Math.min(194, 20 + Array.from(link.label ?? '').length * 7),
    };
  }

  fitView(): void {
    const bounds = this.currentCanvas?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height || !this.layout?.tiers.length) return;
    this.viewport = { width: bounds.width, height: bounds.height };
    const width = this.bandWidth || this.layout.width;
    const height = this.layout.height;
    const scale = Math.max(0.06, Math.min(1, (bounds.width - 2 * VIEW_PADDING) / width, (bounds.height - 2 * VIEW_PADDING) / height));
    const x = Math.max(VIEW_PADDING, (bounds.width - width * scale) / 2);
    this.view = { x, y: VIEW_PADDING, scale };
    this.pendingFit = false;
    this.centerAfterResizeId = null;
  }

  private centerCard(id: string): void {
    const card = this.layout?.nodeMap.get(id);
    const bounds = this.currentCanvas?.getBoundingClientRect();
    if (!card || !bounds?.width || !bounds.height) return;
    const scale = Math.max(0.65, this.view.scale);
    this.view = {
      x: bounds.width / 2 - (card.x + card.width / 2) * scale,
      y: bounds.height / 2 - (card.y + card.height / 2) * scale,
      scale,
    };
  }

  zoomBy(factor: number, anchor?: Point): void {
    const bounds = this.currentCanvas?.getBoundingClientRect();
    if (!bounds) return;
    const point = anchor ?? { x: bounds.width / 2, y: bounds.height / 2 };
    const scale = Math.max(0.06, Math.min(3, this.view.scale * factor));
    const ratio = scale / this.view.scale;
    this.view = { x: point.x - (point.x - this.view.x) * ratio, y: point.y - (point.y - this.view.y) * ratio, scale };
    this.centerAfterResizeId = null;
  }

  @HostListener('wheel', ['$event'])
  onWheel(event: WheelEvent): void {
    const canvas = this.currentCanvas;
    if (!canvas?.contains(event.target as Node)) return;
    event.preventDefault();
    const bounds = canvas.getBoundingClientRect();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
    const delta = Math.max(-240, Math.min(240, event.deltaY * units));
    this.zoomBy(Math.exp(-delta * 0.0017), { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
  }

  handleOffset(side: HandleSide, width: number, height: number): Point {
    switch (side) {
      case 'top': return { x: width / 2, y: -2 };
      case 'right': return { x: width + 2, y: height / 2 };
      case 'bottom': return { x: width / 2, y: height + 2 };
      case 'left': return { x: -2, y: height / 2 };
    }
  }

  get linkPreviewPath(): string | null {
    const drag = this.linkDrag;
    if (!drag?.moved) return null;
    const start = drag.startWorld;
    const targetCard = drag.targetId ? this.layout?.nodeMap.get(drag.targetId) : undefined;
    const end = targetCard ? this.snapEndPoint(drag.side, start, targetCard) : drag.currentWorld;
    const dist = Math.max(36, Math.min(120, Math.hypot(end.x - start.x, end.y - start.y) * 0.45));
    const first = drag.side === 'top' ? { x: start.x, y: start.y - dist }
      : drag.side === 'bottom' ? { x: start.x, y: start.y + dist }
      : drag.side === 'left' ? { x: start.x - dist, y: start.y }
      : { x: start.x + dist, y: start.y };
    const second = targetCard
      ? (drag.side === 'top' ? { x: end.x, y: end.y + dist }
        : drag.side === 'bottom' ? { x: end.x, y: end.y - dist }
        : { x: (start.x + end.x) / 2, y: end.y })
      : { x: end.x, y: end.y };
    return `M ${start.x} ${start.y} C ${first.x} ${first.y} ${second.x} ${second.y} ${end.x} ${end.y}`;
  }

  get linkPreviewLateral(): boolean {
    return this.linkDrag?.side === 'left' || this.linkDrag?.side === 'right';
  }

  private snapEndPoint(side: HandleSide, start: Point, target: PositionedHierarchyNode): Point {
    if (side === 'bottom') return { x: target.x + target.width / 2, y: target.y - 2 };
    if (side === 'top') return { x: target.x + target.width / 2, y: target.y + target.height + 2 };
    const fromLeft = start.x < target.x + target.width / 2;
    return { x: fromLeft ? target.x - 2 : target.x + target.width + 2, y: target.y + target.height / 2 };
  }

  startLinkDrag(event: PointerEvent, sourceId: string, side: HandleSide): void {
    event.stopPropagation();
    if (event.button !== 0 || !this.editable || this.connect || this.drag || this.linkDrag) return;
    const card = this.layout?.nodeMap.get(sourceId);
    if (!card) return;
    const offset = this.handleOffset(side, card.width, card.height);
    const startWorld = { x: card.x + offset.x, y: card.y + offset.y };
    this.linkDrag = {
      pointerId: event.pointerId,
      sourceId,
      side,
      startClient: { x: event.clientX, y: event.clientY },
      startWorld,
      currentWorld: startWorld,
      moved: false,
      targetId: null,
    };
  }

  pointerDown(event: PointerEvent, nodeId?: string): void {
    if (event.button !== 0 || this.drag || this.linkDrag) return;
    if (nodeId) {
      event.stopPropagation();
      if (!this.editable || this.connect) return;
    }
    this.drag = {
      pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY },
      current: { x: event.clientX, y: event.clientY },
      origin: { x: this.view.x, y: this.view.y }, nodeId, moved: false,
    };
  }

  pointerMove(event: PointerEvent): void {
    const canvas = this.currentCanvas;
    if (!canvas) return;
    const linkDrag = this.linkDrag;
    if (linkDrag && linkDrag.pointerId === event.pointerId) {
      const dx = event.clientX - linkDrag.startClient.x;
      const dy = event.clientY - linkDrag.startClient.y;
      if (!linkDrag.moved) {
        if (Math.hypot(dx, dy) < 6) return;
        linkDrag.moved = true;
        this.cancelCardClick();
        this.centerAfterResizeId = null;
        canvas.setPointerCapture(event.pointerId);
      }
      const bounds = canvas.getBoundingClientRect();
      const x = (event.clientX - bounds.left - this.view.x) / this.view.scale;
      const y = (event.clientY - bounds.top - this.view.y) / this.view.scale;
      linkDrag.currentWorld = { x, y };
      linkDrag.targetId = this.findCardAt(x, y, linkDrag.sourceId)?.node.characterId ?? null;
      return;
    }
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.start.x;
    const dy = event.clientY - drag.start.y;
    drag.current = { x: event.clientX, y: event.clientY };
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      this.cancelCardClick();
      this.centerAfterResizeId = null;
      canvas.setPointerCapture(event.pointerId);
    }
    if (!drag.nodeId) {
      this.view = { ...this.view, x: drag.origin.x + dx, y: drag.origin.y + dy };
      return;
    }
    if (this.isOverUnplacedTarget(event.clientX, event.clientY)) {
      this.trayDropHover = true;
      this.dropTarget = null;
      return;
    }
    this.trayDropHover = false;
    this.dropTarget = this.computeDropTarget(event.clientX, event.clientY, drag.nodeId);
  }

  private findCardAt(x: number, y: number, excludeId: string): PositionedHierarchyNode | undefined {
    const pad = 8;
    return this.layout?.nodes.find(card =>
      card.node.characterId !== excludeId
      && x >= card.x - pad && x <= card.x + card.width + pad
      && y >= card.y - pad && y <= card.y + card.height + pad,
    );
  }

  private isOverUnplacedTarget(clientX: number, clientY: number): boolean {
    const targets = [this.trayPanel?.nativeElement, this.unplacedButton?.nativeElement];
    return targets.some(element => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0
        && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    });
  }

  private computeDropTarget(clientX: number, clientY: number, excludeNodeId?: string): DropTarget | null {
    const canvas = this.currentCanvas;
    if (!canvas || !this.layout?.tiers.length) return null;
    const bounds = canvas.getBoundingClientRect();
    if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) {
      return null;
    }
    const x = (clientX - bounds.left - this.view.x) / this.view.scale;
    const y = (clientY - bounds.top - this.view.y) / this.view.scale;
    const tier = this.layout.tiers.find(candidate => y >= candidate.y - 14 && y <= candidate.y + candidate.height + 14);
    if (!tier) return null;
    const cards = this.layout.nodes.filter(({ node }) => node.tierId === tier.tier.id && node.characterId !== excludeNodeId)
      .sort((a, b) => a.x - b.x);
    const next = cards.findIndex(card => x < card.x + card.width / 2);
    const targetNodes = (this.hierarchy?.nodes ?? []).filter(node => node.tierId === tier.tier.id && node.characterId !== excludeNodeId)
      .sort((a, b) => a.order - b.order);
    const order = next < 0 ? targetNodes.length : targetNodes.findIndex(node => node.characterId === cards[next].node.characterId);
    const previous = cards[cards.length - 1];
    return {
      tierId: tier.tier.id, order, y: tier.y + 9, height: tier.height - 18,
      x: next === -1 ? (previous ? previous.x + previous.width + 10 : this.headerWidth + 24) : cards[next].x - 10,
    };
  }

  pointerUp(event: PointerEvent): void {
    const linkDrag = this.linkDrag;
    if (linkDrag && linkDrag.pointerId === event.pointerId) {
      this.cancelPointer(event);
      if (!linkDrag.moved) return;
      if (linkDrag.targetId) {
        void this.createDraggedLink(linkDrag.sourceId, linkDrag.targetId, linkDrag.side);
      } else {
        const droppedTier = this.layout?.tiers.find(
          tier => linkDrag.currentWorld.y >= tier.y - 14 && linkDrag.currentWorld.y <= tier.y + tier.height + 14,
        );
        this.openConnectedCard(linkDrag.sourceId, linkDrag.side, droppedTier?.tier.id);
      }
      return;
    }
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const target = this.dropTarget;
    const unplace = this.trayDropHover;
    this.cancelPointer(event);
    if (drag.nodeId && drag.moved && unplace) {
      void this.removeCard(drag.nodeId, false);
    } else if (drag.nodeId && drag.moved && target) {
      const id = drag.nodeId;
      void this.apply(hierarchy => moveNode(hierarchy, id, target.tierId, target.order));
    } else if (!drag.nodeId && !drag.moved) {
      this.clearSelection();
      this.searchOpen = false;
    }
  }

  private async createDraggedLink(sourceId: string, targetId: string, side: HandleSide): Promise<void> {
    const input = side === 'bottom'
      ? { from: sourceId, to: targetId, kind: 'hierarchy' as const }
      : side === 'top'
        ? { from: targetId, to: sourceId, kind: 'hierarchy' as const }
        : { from: sourceId, to: targetId, kind: 'lateral' as const };
    if (input.kind === 'lateral') this.showLateral = true;
    let createdId = '';
    if (await this.apply(hierarchy => {
      const { hierarchy: next, link } = addLink(hierarchy, input);
      if (!link) throw new Error('A link of this kind already connects those cards.');
      createdId = link.id;
      return next;
    })) this.selectLink(createdId);
  }

  cancelPointer(event: PointerEvent, unstartedOnly = false): void {
    const activeLink = this.linkDrag?.pointerId === event.pointerId;
    const activeDrag = this.drag?.pointerId === event.pointerId;
    if (!activeLink && !activeDrag) return;
    if (unstartedOnly && ((activeLink && this.linkDrag?.moved) || (activeDrag && this.drag?.moved))) return;
    if (activeLink) this.linkDrag = null;
    if (activeDrag) {
      this.drag = this.dropTarget = null;
      this.trayDropHover = false;
    }
    if (this.currentCanvas?.hasPointerCapture(event.pointerId)) this.currentCanvas.releasePointerCapture(event.pointerId);
  }

  activate(event: KeyboardEvent): boolean {
    if (event.key !== 'Enter' && event.key !== ' ') return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  modalTitle(modal: Modal): string {
    const childTitle = this.childLinkSide === 'top'
      ? 'Add progenitor card'
      : this.childLinkSide === 'left' || this.childLinkSide === 'right'
        ? 'Add connected card'
        : 'Create child from this card';
    const titles: Record<Modal, string> = {
      create: 'New hierarchy', rename: 'Rename hierarchy', membership: 'Hierarchy members', delete: 'Delete hierarchy',
      'add-tier': 'Add a tier', 'edit-tier': 'Edit tier', 'delete-tier': 'Delete tier', child: childTitle,
    };
    return titles[modal];
  }
}
