import { PageTopDirective } from '../../shared/page-header/page-top.directive';
import { PlaceFilterService } from '../../shared/scope-filter/place-filter.service';
import { ListMotionDirective } from '../../shared/list-motion/list-motion.directive';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { SagaZoomService } from '../../core/services/saga-zoom.service';
import { ScopeFilterMatchesService } from '../../shared/scope-filter/scope-filter-matches.service';
import { AsyncPipe } from '@angular/common';
import { LocationDetailComponent } from '../location-detail/location-detail.component';
import { PreferencesService } from '../../core/services/preferences.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';
import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  OnDestroy,
  ViewChild,
  ViewChildren,
  QueryList,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import { CdkContextMenuTrigger, CdkMenuModule } from '@angular/cdk/menu';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute, NavigationEnd } from '@angular/router';
import { combineLatest } from 'rxjs';
import {
  LOCATION_TYPES,
  Location,
  LocationType,
  getLocationMapIcon,
  getLocationPlaceholderIcon,
  getLocationTypeLabel,
} from '../../core/interfaces/location.interface';
import { LocationService } from '../../core/services/location.service';
import { LoggingService } from '../../core/services/logging.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { WorldMapService, WorldMapState } from '../../core/services/world-map.service';
import { isBlockingDialogOpen, isEditableKeyboardTarget, isInteractiveKeyboardTarget } from '../../core/utils/list-keyboard.utils';
import {
  WorldMap,
  MapPoint, WorldMapArea, DEFAULT_AREA_COLOR, normalizeAreaPoints, setLocationArea, removeLocationArea,
  MapMembership,
  mapMembership,
  isMapMember,
  setMapRules,
  mapRulesRemovals,
  includeMapLocation,
  removePin, removeAreaPin,
  roadKey,
  setPinPosition,
  setRoadLabel,
  toggleRoad,
  isDrawnMap, roundMapCoord,
} from '../../core/utils/world-map.utils';
import { MAP_IMAGE_ACCEPT, readMapImageFile } from '../../core/utils/map-background.utils';
import { InkMap, InkMapPlace, InkPlaceRef, InkView, INK_MAX_ZOOM } from '../../core/utils/ink-map.utils';
import { InkMapComponent } from '../../shared/ink-map/ink-map.component';
import { CITY_OUTLINE, DEFAULT_INK_LAYERS, InkLayers, InkScene, landSize } from '../../shared/ink-map/ink-map-renderer';
import { flightPath } from '../../shared/ink-map/map-flight';
import { ModalFrameComponent } from '../../shared/modal-frame/modal-frame.component';

export interface PlacedPin {
  location: Location;
  x: number;
  y: number;
  icon: string;
  typeLabel: string;
}

export interface RoadView {
  key: string;
  from: PlacedPin;
  to: PlacedPin;
  label?: string;
}

/** How a pin is drawn on a drawn map. */
export interface PinLook {
  hidden: boolean;
  /** Lower goes first when marks or names compete for room. */
  rank: number;
  /** Large lettering written by the drawing: the pin is only its clickable area. */
  text?: { width: number; height: number };
  /** Outline and details of the mark this place has on the drawing. */
  glyph?: readonly [string, string];
  /** A settlement mark, by importance. */
  dot?: InkMapPlace['kind'];
}

/** Where a pin's name goes, in px from the pin. */
export interface PinLabel { x: number; y: number; anchor: 'start' | 'middle' | 'end'; }

/** The most important place wins where pins would pile up. */
const PLACE_RANK: Partial<Record<LocationType, number>> = {
  plane: 0, continent: 0, country: 1, region: 2, settlement: 3, 'natural-feature': 4, district: 5, building: 6,
};
const DOT_RANK: InkMapPlace['kind'][] = ['capital', 'city', 'town', 'village', 'other', 'halt', 'pass'];
const PIN_CROWD_PX = 26;
/** Height that the view list covers at the top of the map. */
const VIEW_BAR = 52;
const INK_LAYERS_KEY = 'ensemble:ink-map-layers';

type Drag =
  | { kind: 'pin'; id: string; pointerId: number; startX: number; startY: number; originX: number; originY: number; moved: boolean }
  | { kind: 'pan'; pointerId: number; startX: number; startY: number; originTx: number; originTy: number; moved: boolean };

const DRAG_THRESHOLD = 4;
const MIN_EMPTY_ZOOM = 0.15;
const MAX_EMPTY_ZOOM = 8;
const MIN_MAP_OVERVIEW = 0.8;
const MAX_MAP_DETAIL = 64;
const KEY_STEP = 10;

@Component({
  selector: 'app-world-map',
  imports: [PageTopDirective, ListMotionDirective, AsyncPipe, LocationDetailComponent, ProjectReadOnlyDirective, FormsModule, ModalFrameComponent, CdkMenuModule, OverlayModule, InkMapComponent],
  templateUrl: './world-map.component.html',
  styleUrls: ['./world-map.component.scss'],
})
export class WorldMapComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly sagaZoom = inject(SagaZoomService);
  private readonly preferences = inject(PreferencesService);
  private readonly route = inject(ActivatedRoute);
  readonly navigationLayout = inject(NavigationLayoutService);
  private readonly placeFilter = inject(PlaceFilterService);

  @ViewChild(LocationDetailComponent) details?: LocationDetailComponent;
  private static readonly views = new Map<string, { tx: number; ty: number; k: number }>();
  private currentViewKey: string | null = null;
  private readonly mapFilters = new Map<string, { search: string; type: string; picture: string }>();
  drawerOpen = false;
  markerMode = this.preferences.getMapMarkerMode();
  setMarkerMode(mode: 'image' | 'icon'): void {
    this.markerMode = mode;
    this.preferences.setMapMarkerMode(mode);
  }
  async changePlacement(place: boolean): Promise<void> {
    const location = this.details?.location || this.selectedLocation;
    if (!location) return;
    if (this.readOnly) return;
    this.cancelArea();
    if (place) {
      const map = this.state?.map;
      if (!map) return;
      if (!isMapMember(map, location) && !(await this.applyEdit(map => includeMapLocation(map, location.id)))) return;
      this.placementLocation = location;
      this.roadMode = false;
      this.roadFrom = null;
    } else await this.unpin(location.id);
  }
  searchTerm = localStorage.getItem('locationSearchTerm') || '';
  selectedBook = ''; // The URL is the source of truth for the book scope.
  selectedType = localStorage.getItem('locationSelectedType') || '';
  selectedPictureFilter = localStorage.getItem('locationSelectedPicture') || '';
  readonly locationTypes = LOCATION_TYPES;
  readonly mapImageAccept = MAP_IMAGE_ACCEPT;
  readonly bookLabel = getBookDisplayName;
  readonly matchingLocations$ = inject(ScopeFilterMatchesService).locations$;
  thumbnailUrls = new Map<string, string>();
  private thumbnailGeneration = 0;
  get detailsSide(): 'left' | 'right' { return this.preferences.getLocationDetailsSide(); }
  get books() { return this.projectService.getCurrentProject()?.metadata?.books || []; }
  get selectedLocation(): Location | undefined { return this.locations.find(location => location.id === this.selectedLocationId); }
  get selectedPin() { return this.state?.map.pins.find(pin => pin.locationId === this.selectedLocationId && this.mapLocations.some(location => location.id === pin.locationId)); }
  get selectedLocationId(): string | null { return this.route.snapshot.paramMap.get('id') || this.details?.locationId || null; }
  get filteredLocations(): Location[] {
    // The shelf's Filter dims pins instead; a term saved by the box must not hide them.
    const q = this.navigationLayout.layout === 'shelf' ? '' : this.searchTerm.trim().toLowerCase();
    return this.locations.filter(location => {
      if (this.selectedType === 'unspecified' ? !!location.type : this.selectedType && location.type !== this.selectedType) return false;
      if (this.selectedBook && !location.books.includes(this.selectedBook)) return false;
      if (this.selectedPictureFilter === 'with' && !location.thumbnail) return false;
      if (this.selectedPictureFilter === 'without' && location.thumbnail) return false;
      const books = this.books.filter(book => location.books.includes(book.id)).map(getBookDisplayName).join(' ');
      return !q || [location.name, ...(location.aliases || []), location.content, getLocationTypeLabel(location.type), books]
        .some(value => value.toLowerCase().includes(q));
    });
  }
  filtersChanged(): void {
    if (this.currentViewKey) this.mapFilters.set(this.currentViewKey, {
      search: this.searchTerm, type: this.selectedType, picture: this.selectedPictureFilter,
    });
    this.rebuild();
  }
  async setBookFilter(book: string): Promise<void> {
    const previous = this.selectedBook;
    if (book === previous) return;
    this.selectedBook = book;
    try {
      const navigated = await this.router.navigate([], {
        relativeTo: this.route, queryParams: { book: book || null }, queryParamsHandling: 'merge',
      });
      if (!navigated) this.selectedBook = previous;
    } catch {
      this.selectedBook = previous;
    }
    this.filtersChanged();
    this.cdr.markForCheck();
  }
  clearFilters(): void {
    this.searchTerm = this.selectedType = this.selectedPictureFilter = '';
    this.placeFilter.clear();
    void this.setBookFilter('');
    this.filtersChanged();
  }
  private syncBookFromRoute(): void {
    this.selectedBook = this.route.snapshot.queryParamMap?.get('book') || '';
    this.filtersChanged();
  }
  canLeave(discardAndClose = false): boolean | Promise<boolean> { return this.details?.canLeave(discardAndClose) ?? true; }
  private resizeObserver?: ResizeObserver;
  /** Size at the last resize. The template must use this: measuring while it renders can give two answers in one pass. */
  private canvasSize = { width: 0, height: 0 };
  private mapRouteInitialized = false;
  private locationClickTimer?: ReturnType<typeof setTimeout>;
  private pinMenuTrigger: CdkContextMenuTrigger | null = null;

  ngAfterViewInit(): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.destroyRef.destroyed) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (this.viewInitialized) {
        this.keepSelectionInView(this.canvasSize, { width, height });
        this.constrainView();
      }
      this.canvasSize = { width, height };
      this.cdr.markForCheck();
    });
    this.resizeObserver.observe(canvas);
  }

  ngOnDestroy(): void {
    this.cancelLocationClick();
    this.stopFlight();
    this.resizeObserver?.disconnect();
    this.closePinMenu();
    if (this.currentViewKey) WorldMapComponent.views.set(this.currentViewKey, { ...this.view });
    this.thumbnailGeneration++;
    this.backgroundGeneration++;
  }
  private async loadMarkerImages(locations: Location[]): Promise<void> {
    const generation = ++this.thumbnailGeneration;
    const pairs = await Promise.all(locations.filter(location => location.thumbnail)
      .map(async location => {
        try { return [location.id, await this.locationService.loadThumbnailForLocation(location)] as const; }
        catch { return [location.id, null] as const; }
      }));
    if (generation !== this.thumbnailGeneration || this.destroyRef.destroyed) return;
    this.thumbnailUrls = new Map(pairs.filter((pair): pair is readonly [string, string] => !!pair[1]));
    this.cdr.markForCheck();
  }
  private readonly destroyRef = inject(DestroyRef);
  private readonly worldMapService = inject(WorldMapService);
  private readonly locationService = inject(LocationService);
  private readonly projectService = inject(ProjectService);
  private readonly toasts = inject(NotificationService);
  private readonly logger = inject(LoggingService);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);

  @ViewChild('canvas') canvasRef?: ElementRef<SVGSVGElement>;
  @ViewChild('filterButton') filterButtonRef?: ElementRef<HTMLButtonElement>;
  @ViewChild('options') optionsRef?: ElementRef<HTMLDetailsElement>;
  /** Focus the first field of a popover or inline form as soon as it appears. */
  @ViewChildren('autoFocus') set autoFocus(list: QueryList<ElementRef<HTMLElement>>) {
    const element = list?.first?.nativeElement;
    if (element && element !== this.lastAutoFocus) { this.lastAutoFocus = element; setTimeout(() => element.focus()); }
    if (!element) this.lastAutoFocus = null;
  }
  private lastAutoFocus: HTMLElement | null = null;

  isLoading = true;
  state: WorldMapState | null = null;
  locations: Location[] = [];
  placed: PlacedPin[] = [];
  roads: RoadView[] = [];
  unplaced: Location[] = [];

  /** Screen = world * k + (tx, ty). */
  view = { tx: 0, ty: 0, k: 1 };
  private viewInitialized = false;

  private drag: Drag | null = null;
  private placementPointer: { x: number; y: number; id: number } | null = null;
  /** Live position of the pin being dragged (not saved until pointer up). */
  dragPosition: { id: string; x: number; y: number } | null = null;

  areaLocation: Location | null = null;
  areaPoints: MapPoint[] = [];
  areaColor = DEFAULT_AREA_COLOR;
  areaSaving = false;
  areaEditing = false;
  selectedAreaPoint: number | null = null;
  private areaPointDrag: { pointerId: number; index: number; start: MapPoint; clientX: number; clientY: number } | null = null;
  private areaBase: WorldMap | null = null;
  areaError = '';
  get areas(): (WorldMapArea & { location: Location; shape: string; x: number; y: number })[] {
    const locations = new Map(this.filteredLocations.filter(l => this.state && isMapMember(this.state.map, l)).map(l => [l.id, l]));
    return (this.state?.map.areas || []).flatMap(area => {
      const location = locations.get(area.locationId);
      if (!location) return [];
      return [{ ...area, location, shape: this.areaShape(area.points),
        x: area.points.reduce((sum, p) => sum + p.x, 0) / area.points.length,
        y: area.points.reduce((sum, p) => sum + p.y, 0) / area.points.length }];
    });
  }
  areaShape(points: MapPoint[]): string { return points.map(p => `${p.x},${p.y}`).join(' '); }
  hasArea(id: string): boolean { return !!this.state?.map.areas?.some(area => area.locationId === id); }
  async beginArea(location: Location, edit = this.hasArea(location.id)): Promise<void> {
    if (this.readOnly || this.mapBusy || this.areaSaving) return;
    if (this.membershipOpen && this.membershipChanged) {
      this.membershipError = 'Apply your location changes before drawing areas.';
      return;
    }
    await this.saveRoadLabel();
    this.closePinMenu();
    this.membershipOpen = false;
    this.placementLocation = null;
    this.roadMode = false;
    this.roadFrom = this.selectedRoadKey = null;
    this.areaLocation = location;
    const existing = this.state?.map.areas?.find(area => area.locationId === location.id);
    this.areaEditing = edit && !!existing;
    this.areaPoints = this.areaEditing ? existing!.points.map(point => ({ ...point })) : [];
    this.selectedAreaPoint = null;
    this.areaColor = this.state?.map.areas?.find(area => area.locationId === location.id)?.color || DEFAULT_AREA_COLOR;
    this.areaBase = this.state?.map || null;
    this.areaError = '';
  }
  cancelArea(): void {
    if (this.areaSaving) return;
    if (this.areaPointDrag) this.canvasRef?.nativeElement.releasePointerCapture?.(this.areaPointDrag.pointerId);
    this.areaPointDrag = null;
    this.areaEditing = false;
    this.selectedAreaPoint = null;
    this.areaLocation = null;
    this.areaPoints = [];
    this.areaBase = null;
    this.areaError = '';
  }
  insertAreaPoint(after: number): number | null {
    if (!this.areaEditing || this.readOnly || this.areaSaving || !this.areaPoints[after]) return null;
    if (this.areaPoints.length >= 2000) { this.areaError = 'An area supports up to 2,000 points.'; return null; }
    const a = this.areaPoints[after], b = this.areaPoints[(after + 1) % this.areaPoints.length];
    const point = this.snap((a.x + b.x) / 2, (a.y + b.y) / 2);
    this.areaPoints = [...this.areaPoints.slice(0, after + 1), point, ...this.areaPoints.slice(after + 1)];
    this.selectedAreaPoint = after + 1;
    this.areaError = '';
    return after + 1;
  }
  deleteAreaPoint(): void {
    if (!this.areaEditing || this.readOnly || this.areaSaving || this.selectedAreaPoint === null || this.areaPoints.length <= 3) return;
    this.areaPoints = this.areaPoints.filter((_, index) => index !== this.selectedAreaPoint);
    this.selectedAreaPoint = null;
    this.areaError = '';
  }
  onAreaPointDown(index: number, event: PointerEvent): void {
    if (event.button !== 0 || !this.areaEditing || this.readOnly || this.areaSaving) return;
    event.preventDefault();
    event.stopPropagation();
    this.selectedAreaPoint = index;
    (event.currentTarget as SVGElement | null)?.focus();
    this.areaPointDrag = { pointerId: event.pointerId, index, start: { ...this.areaPoints[index] }, clientX: event.clientX, clientY: event.clientY };
    this.canvasRef?.nativeElement.setPointerCapture?.(event.pointerId);
  }
  onAreaEdgeDown(index: number, event: PointerEvent): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    const added = this.insertAreaPoint(index);
    if (added !== null) this.onAreaPointDown(added, event);
  }
  onAreaPointKeydown(index: number, event: KeyboardEvent): void {
    if (!this.areaEditing || this.readOnly || this.areaSaving) return;
    this.selectedAreaPoint = index;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault(); event.stopPropagation(); this.deleteAreaPoint(); return;
    }
    const step = (event.shiftKey ? 10 : 1) / this.view.k;
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = delta[event.key];
    if (!move) return;
    event.preventDefault(); event.stopPropagation();
    this.areaPoints = this.areaPoints.map((point, i) => i === index ? { x: point.x + move[0], y: point.y + move[1] } : point);
    this.areaError = '';
  }
  async finishArea(): Promise<void> {
    const location = this.areaLocation;
    if (!location || this.readOnly || this.areaSaving || this.areaPointDrag) return;
    if (this.state?.map !== this.areaBase) {
      this.areaError = 'The map changed while editing. Cancel and reopen the area to use the latest map.';
      return;
    }
    if (!normalizeAreaPoints(this.areaPoints, this.isDrawn)) {
      this.areaError = 'Choose at least three distinct points enclosing an area.';
      return;
    }
    this.areaSaving = true;
    try {
      const saved = await this.applyEdit(map => setLocationArea(map, location.id, this.areaPoints, this.areaColor));
      this.areaSaving = false;
      if (saved) this.cancelArea();
    } finally {
      this.areaSaving = false;
      this.cdr.markForCheck();
    }
  }
  hasPin(id: string): boolean { return !!this.state?.map.pins.some(pin => pin.locationId === id); }
  async removePinKeepArea(id: string): Promise<void> {
    if (this.readOnly || this.areaSaving || !this.hasArea(id) || !this.hasPin(id)) return;
    this.closePinMenu();
    await this.saveRoadLabel();
    if (this.roadFrom === id) this.roadFrom = null;
    await this.applyEdit(map => removeAreaPin(map, id));
  }
  async removeArea(id: string): Promise<void> {
    await this.applyEdit(map => removeLocationArea(map, id));
  }

  roadMode = false;
  roadFrom: string | null = null;
  selectedRoadKey: string | null = null;
  roadLabelDraft = '';

  ngOnInit(): void {
    const updateDrawer = () => {
      this.drawerOpen = this.route.snapshot.routeConfig?.path === 'location' || this.route.snapshot.routeConfig?.path === 'location/:id';
      this.cdr.markForCheck();
    };
    updateDrawer();
    if (this.navigationLayout.layout === 'shelf') {
      this.placeFilter.filters$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({ type, picture }) => {
        this.selectedType = type;
        this.selectedPictureFilter = picture;
        this.filtersChanged();
        this.cdr.markForCheck();
      });
    }
    this.syncBookFromRoute();
    this.router.events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(event => {
      if (event instanceof NavigationEnd) {
        updateDrawer();
        this.syncBookFromRoute();
        this.syncMapFromRoute();
      }
    });
    void this.loadAll();
    this.locationService.getLocations().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(locations => { void this.loadMarkerImages(locations); });
    combineLatest([this.locationService.getLocations(), this.worldMapService.state$])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([locations, state]) => {
        this.locations = locations;
        const key = state ? `${this.projectService.getCurrentProject()?.path}::${state.activeMapId || 'world'}` : null;
        if (key !== this.currentViewKey) this.restoreMapView(key);
        this.state = state;
        void this.loadBackground();
        this.rebuild();
        if (!state) this.mapRouteInitialized = false;
        else if (!this.mapRouteInitialized) {
          this.mapRouteInitialized = true;
          this.syncMapFromRoute();
        }
      });
  }

  /** Map identity belongs in the URL so browser and app history restore it. */
  private syncMapFromRoute(): void {
    if (!this.state) return;
    const requested = this.route.snapshot.queryParamMap?.get('map');
    if (requested && this.maps.some(map => map.id === requested)) {
      if (requested !== this.activeMapId) this.worldMapService.selectMap(requested);
    } else {
      void this.recordMapRoute(this.activeMapId, true);
    }
  }
  private recordMapRoute(id: string, replaceUrl = false): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: { map: id }, queryParamsHandling: 'merge', replaceUrl });
  }

  get activeMapId(): string { return this.state?.activeMapId || 'world'; }
  get maps() { return this.state?.maps || (this.state ? [{ id: 'world', name: 'World map', map: this.state.map }] : []); }
  get activeMapName(): string { return this.maps.find(entry => entry.id === this.activeMapId)?.name || 'World map'; }
  mapBusy = false;
  mapForm: 'create' | 'rename' | null = null;
  deleteMapTarget: { id: string; name: string; project: string | undefined } | null = null;
  mapNameDraft = '';
  newMapTypes = new Set<string>();
  filtersOpen = false;
  readonly filterPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 8 },
  ];
  onFilterOutsideClick(event: MouseEvent): void {
    if (event.target instanceof Node && !this.filterButtonRef?.nativeElement.contains(event.target)) this.filtersOpen = false;
  }
  placementLocation: Location | null = null;
  mapFormError = '';

  private restoreMapView(key: string | null): void {
    this.cancelLocationClick();
    this.stopFlight();
    this.closePinMenu();
    if (this.currentViewKey) {
      WorldMapComponent.views.set(this.currentViewKey, { ...this.view });
      this.mapFilters.set(this.currentViewKey, { search: this.searchTerm, type: this.selectedType, picture: this.selectedPictureFilter });
    }
    const initialLegacy = !this.currentViewKey && key?.endsWith('::world');
    this.currentViewKey = key;
    const saved = key ? WorldMapComponent.views.get(key) : undefined;
    this.view = saved ? { ...saved } : { tx: 0, ty: 0, k: 1 };
    this.viewInitialized = !!saved;
    const filters = key ? this.mapFilters.get(key) : undefined;
    if (filters || !initialLegacy) {
      this.searchTerm = filters?.search || '';
      if (this.navigationLayout.layout !== 'shelf') {
        this.selectedType = filters?.type || '';
        this.selectedPictureFilter = filters?.picture || '';
      }
    }
    this.cancelArea();
    this.drag = null;
    this.dragPosition = null;
    this.roadMode = false;
    this.roadFrom = this.selectedRoadKey = null;
    this.roadLabelDraft = '';
    this.placementLocation = null;
    this.placementPointer = null;
    this.filtersOpen = false;
    this.membershipOpen = false;
    this.mapForm = null;
    this.deleteMapTarget = null;
  }

  async switchMap(id: string): Promise<void> {
    if (id === this.activeMapId || this.mapBusy || this.backgroundBusy || this.areaSaving) return;
    this.mapBusy = true;
    try {
      await this.saveRoadLabel();
      // Pin the source entry before pushing the destination when opening an older URL.
      if (!this.route.snapshot.queryParamMap?.get('map') && !(await this.recordMapRoute(this.activeMapId, true))) return;
      if (await this.recordMapRoute(id)) {
        if (this.activeMapId !== id) this.worldMapService.selectMap(id);
      }
    } finally {
      this.mapBusy = false;
      this.cdr.markForCheck();
    }
  }

  async duplicateActiveMap(): Promise<void> {
    if (this.readOnly || this.mapBusy || this.backgroundBusy) return;
    const id = this.activeMapId;
    const project = this.projectService.getCurrentProject()?.path;
    this.mapBusy = true;
    try {
      await this.saveRoadLabel();
      if (this.destroyRef.destroyed || project !== this.projectService.getCurrentProject()?.path) return;
      if (!(await this.worldMapService.duplicateMap(id))) this.reportSaveFailure();
      else await this.recordMapRoute(this.activeMapId);
    } catch (error) {
      this.toasts.showError(`Could not duplicate the map: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.mapBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  openDeleteMap(): void {
    if (this.readOnly || this.mapBusy || this.backgroundBusy || this.areaSaving || this.maps.length <= 1) return;
    this.closePinMenu();
    this.deleteMapTarget = { id: this.activeMapId, name: this.activeMapName, project: this.projectService.getCurrentProject()?.path };
  }
  get deletedMapLinkCount(): number {
    return this.locations.filter(location => location.destinationMapId === this.deleteMapTarget?.id).length;
  }
  async deleteActiveMap(): Promise<void> {
    const target = this.deleteMapTarget;
    if (!target || this.readOnly || this.mapBusy || this.backgroundBusy || this.areaSaving || this.maps.length <= 1 || target.project !== this.projectService.getCurrentProject()?.path) return;
    this.mapBusy = true;
    try {
      await this.saveRoadLabel();
      if (this.destroyRef.destroyed || target.project !== this.projectService.getCurrentProject()?.path) return;
      if (!(await this.worldMapService.deleteMap(target.id))) { this.reportSaveFailure(); return; }
      this.deleteMapTarget = null;
      await this.recordMapRoute(this.activeMapId, true);
    } finally {
      this.mapBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  openMapForm(mode: 'create' | 'rename'): void {
    if (this.readOnly || this.mapBusy) return;
    this.mapForm = mode;
    this.mapNameDraft = mode === 'rename' ? this.activeMapName : '';
    this.mapFormError = '';
    this.newMapTypes = new Set();
  }

  get newMapMatchCount(): number { return this.locations.filter(location => this.newMapTypes.has(location.type || 'unspecified')).length; }

  toggleNewMapType(type: string): void {
    if (this.newMapTypes.has(type)) this.newMapTypes.delete(type);
    else this.newMapTypes.add(type);
  }

  async saveMapName(): Promise<void> {
    if (this.readOnly || !this.mapForm || this.mapBusy) return;
    const mode = this.mapForm;
    this.mapBusy = true;
    this.mapFormError = '';
    try {
      await this.saveRoadLabel();
      const ok = mode === 'create'
        ? await this.worldMapService.createMap(this.mapNameDraft, { types: [...this.newMapTypes], include: [], exclude: [] })
        : await this.worldMapService.renameMap(this.activeMapId, this.mapNameDraft);
      if (ok) {
        this.mapForm = null;
        if (mode === 'create') await this.recordMapRoute(this.activeMapId);
      }
      else {
        this.mapForm = mode;
        this.mapFormError = this.worldMapService.lastError || 'Could not save the map.';
      }
    } catch (error) {
      this.mapForm = mode;
      this.mapFormError = error instanceof Error ? error.message : String(error);
    } finally {
      this.mapBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  membershipOpen = false;
  membershipSearch = '';
  membershipTypes = new Set<string>();
  private membershipIncludes = new Set<string>();
  private membershipExcludes = new Set<string>();
  membershipError = '';
  private membershipBase: WorldMap | null = null;
  readonly getTypeLabel = getLocationTypeLabel;
  readonly getTypeIcon = getLocationPlaceholderIcon;
  get membershipCandidates(): Location[] {
    const search = this.membershipSearch.trim().toLowerCase();
    return this.locations.filter(location => !search || [location.name, ...(location.aliases || [])]
      .some(name => name.toLowerCase().includes(search))).sort((a, b) => a.name.localeCompare(b.name));
  }
  get membershipDraft(): Set<string> {
    const chosen = new Set(this.membershipIncludes);
    for (const location of this.locations) if (this.membershipTypes.has(location.type || 'unspecified')) chosen.add(location.id);
    for (const id of this.membershipExcludes) chosen.delete(id);
    return chosen;
  }
  get draftUnpositionedCount(): number {
    const chosen = this.membershipDraft;
    return this.locations.filter(location => chosen.has(location.id) && !this.hasPosition(location.id)).length;
  }
  get membershipChanged(): boolean {
    if (!this.state) return false;
    const saved = mapMembership(this.state.map);
    const draft = this.draftRules();
    return (['types', 'include', 'exclude'] as const).some(key =>
      JSON.stringify([...saved[key]].sort()) !== JSON.stringify([...draft[key]].sort()));
  }
  /** Names what Apply would drop (positions, areas, roads), or '' when nothing is removed. */
  get membershipRemovalSummary(): string {
    if (!this.state || !this.membershipChanged) return '';
    const { positions, areas, roads } = mapRulesRemovals(this.state.map, this.draftRules(), this.locations);
    const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const parts = [positions && count(positions, 'position'), areas && count(areas, 'area'), roads && count(roads, 'road')].filter(Boolean) as string[];
    if (!parts.length) return '';
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    return `${list} will be removed`;
  }
  private draftRules(): MapMembership {
    return { types: [...this.membershipTypes], include: [...this.membershipIncludes], exclude: [...this.membershipExcludes] };
  }
  get mapLocations(): Location[] { return this.state ? this.locations.filter(location => isMapMember(this.state!.map, location)) : []; }
  get unpositionedLocations(): Location[] {
    const positioned = new Set([...(this.state?.map.pins || []).map(pin => pin.locationId), ...(this.state?.map.areas || []).map(area => area.locationId)]);
    return this.mapLocations.filter(location => !positioned.has(location.id));
  }
  hasPosition(id: string): boolean { return !!this.state?.map.pins.some(pin => pin.locationId === id) || this.hasArea(id); }
  openMembership(): void {
    if (!this.state) return;
    this.membershipBase = this.state.map;
    const rules = mapMembership(this.state.map);
    this.membershipTypes = new Set(rules.types);
    this.membershipIncludes = new Set(rules.include);
    this.membershipExcludes = new Set(rules.exclude);
    this.membershipSearch = '';
    this.membershipError = '';
    this.membershipOpen = true;
  }
  toggleMembershipType(type: string): void {
    if (this.membershipTypes.has(type)) this.membershipTypes.delete(type);
    else this.membershipTypes.add(type);
  }
  setMember(id: string, selected: boolean): void {
    const location = this.locations.find(location => location.id === id);
    const automatic = this.membershipTypes.has(location?.type || 'unspecified');
    if (selected) {
      this.membershipExcludes.delete(id);
      if (!automatic) this.membershipIncludes.add(id);
    } else {
      this.membershipIncludes.delete(id);
      if (automatic) this.membershipExcludes.add(id);
    }
  }
  async saveMembership(close = true): Promise<boolean> {
    if (this.readOnly || this.mapBusy || !this.membershipOpen) return false;
    if (this.state!.map !== this.membershipBase) {
      this.membershipError = 'This map changed while you were choosing locations. Close and reopen the panel to use the latest version.';
      return false;
    }
    if (!this.membershipChanged) {
      if (close) this.membershipOpen = false;
      return true;
    }
    this.mapBusy = true;
    try {
      const map = setMapRules(this.state!.map, this.draftRules(), this.locations);
      if (await this.worldMapService.apply(map)) {
        if (close) this.membershipOpen = false;
        this.membershipBase = this.state!.map;
        return true;
      }
      this.membershipError = this.worldMapService.lastError || 'Could not save the locations.';
      return false;
    } finally {
      this.mapBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }
  async beginPlacement(location: Location): Promise<void> {
    if (this.readOnly || this.mapBusy || !this.membershipDraft.has(location.id)) return;
    if (this.membershipChanged) {
      this.membershipError = 'Apply your location changes before setting positions.';
      return;
    }
    this.cancelArea();
    this.membershipOpen = false;
    this.placementLocation = location;
    this.roadMode = false;
    this.roadFrom = null;
  }

  get readOnly(): boolean {
    return !this.state || this.state.readOnly || !!this.state.error;
  }

  get hasLocations(): boolean {
    return this.locations.length > 0;
  }

  get selectedRoad(): RoadView | null {
    return this.roads.find((r) => r.key === this.selectedRoadKey) ?? null;
  }

  get transform(): string {
    return `translate(${this.view.tx} ${this.view.ty}) scale(${this.view.k})`;
  }

  async loadAll(force = false): Promise<void> {
    const project = this.projectService.getCurrentProject();
    if (!project) return;
    this.isLoading = true;
    try {
      if (force) {
        this.backgroundKey = '';
        await Promise.all([this.locationService.forceReloadLocations(), this.worldMapService.load(true)]);
      } else {
        await Promise.all([this.locationService.loadLocations(project.path), this.worldMapService.load()]);
      }
    } catch (error) {
      this.logger.error('Failed to load the world map', error);
      this.toasts.showError(`Failed to load the world map: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.isLoading = false;
      this.rebuild();
    }
  }

  /** Recomputes the drawable pins/roads and the unplaced list. */
  rebuild(): void {
    const byId = new Map(this.filteredLocations.filter(location => this.state && isMapMember(this.state.map, location)).map((l) => [l.id, l]));
    const map = this.state?.map;
    const placed: PlacedPin[] = [];
    const placedIds = new Set<string>();
    for (const pin of map?.pins ?? []) {
      const location = byId.get(pin.locationId);
      if (!location) continue; // deleted location: keep in the file, do not draw
      const live = this.dragPosition?.id === pin.locationId ? this.dragPosition : pin;
      placed.push({
        location,
        x: live.x,
        y: live.y,
        icon: getLocationMapIcon(location),
        typeLabel: getLocationTypeLabel(location.type),
      });
      placedIds.add(pin.locationId);
    }
    const pinById = new Map(placed.map((p) => [p.location.id, p]));
    this.placed = placed;
    this.roads = (map?.roads ?? []).flatMap((road) => {
      const from = pinById.get(road.from);
      const to = pinById.get(road.to);
      return from && to ? [{ key: roadKey(road.from, road.to), from, to, label: road.label }] : [];
    });
    this.unplaced = this.filteredLocations
      .filter((l) => this.state && isMapMember(this.state.map, l) && !placedIds.has(l.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (this.selectedRoadKey && !this.selectedRoad) this.selectedRoadKey = null;
    if (this.roadFrom && !pinById.has(this.roadFrom)) this.roadFrom = null;
    if (this.viewInitialized) this.constrainView();
    if (!this.viewInitialized && this.state && !this.isLoading) {
      this.viewInitialized = true;
      const key = this.currentViewKey;
      const initialView = this.view;
      setTimeout(() => {
        if (this.destroyRef.destroyed || key !== this.currentViewKey || this.view !== initialView || this.pinMenuTrigger?.isOpen()) return;
        if (this.state?.map.background && !(this.isDrawn && this.placed.length > 1)) this.fitMap();
        else this.fitToView();
      }, 0);
    }
    this.cdr.markForCheck();
  }

  backgroundUrl: string | null = null;
  backgroundError: string | null = null;
  backgroundBusy = false;
  private backgroundKey = '';
  private backgroundGeneration = 0;
  get background() { return this.state?.map.background; }
  get backgroundVisible(): boolean { return !!this.background?.visible && !!(this.backgroundUrl || this.ink); }

  private async loadBackground(): Promise<void> {
    const background = this.background;
    const key = background ? `${this.projectService.getCurrentProject()?.path}/${background.file}` : '';
    if (key === this.backgroundKey) return;
    this.backgroundKey = key;
    const generation = ++this.backgroundGeneration;
    this.backgroundUrl = null;
    this.backgroundError = null;
    this.ink = null;
    if (!background) return;
    try {
      if (this.isDrawn) {
        const ink = await this.worldMapService.drawnMap(background);
        if (generation === this.backgroundGeneration && !this.destroyRef.destroyed) this.ink = ink;
        return;
      }
      const url = await this.worldMapService.backgroundImage(background);
      if (generation === this.backgroundGeneration && !this.destroyRef.destroyed) this.backgroundUrl = url;
    } catch (error) {
      if (generation === this.backgroundGeneration && !this.destroyRef.destroyed) {
        this.backgroundError = `Could not load background: ${error instanceof Error ? error.message : error}`;
      }
    } finally {
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  onBackgroundImageError(): void {
    this.backgroundUrl = null;
    this.backgroundError = 'The background image could not be displayed';
  }

  get gridSpacing(): number {
    return 80 * Math.pow(10, Math.max(0, Math.ceil(Math.log10(0.5 / this.view.k))));
  }

  async uploadBackground(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // Selecting the same file again must work after a failed upload.
    if (!file || this.readOnly || this.backgroundBusy) return;
    const project = this.projectService.getCurrentProject()?.path;
    const mapId = this.activeMapId;
    this.backgroundBusy = true;
    try {
      const source = await readMapImageFile(file);
      if (this.destroyRef.destroyed || project !== this.projectService.getCurrentProject()?.path || mapId !== this.activeMapId) return;
      const saved = await this.worldMapService.importBackground(source, file.name);
      if (this.destroyRef.destroyed || project !== this.projectService.getCurrentProject()?.path || mapId !== this.activeMapId) return;
      if (saved) {
        await this.loadBackground();
        if (this.ink?.data.views.length) this.showView(this.ink.data.views[0], false);
        else this.fitMap();
      }
      else this.reportSaveFailure();
    } catch (error) {
      this.toasts.showError(`Could not upload background: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.backgroundBusy = false;
      this.cdr.markForCheck();
    }
  }

  async toggleBackground(): Promise<void> {
    await this.applyEdit(map => map.background ? {
      ...map, background: { ...map.background, visible: !map.background.visible },
    } : map);
  }

  async setBackgroundOpacity(value: string): Promise<void> {
    const opacity = Number(value);
    if (!Number.isFinite(opacity)) return;
    await this.applyEdit(map => map.background ? {
      ...map, background: { ...map.background, opacity: Math.max(0, Math.min(1, opacity)) },
    } : map);
  }

  async removeBackground(): Promise<void> {
    await this.applyEdit(map => {
      const { background, ...rest } = map;
      return rest;
    });
  }

  fitMap(): void {
    const b = this.background;
    if (!b) { this.fitToView(); return; }
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    this.closePinMenu();
    this.stopFlight();
    const k = this.backgroundFitScale;
    this.view = { k, tx: rect.width / 2 - (b.x + b.width / 2) * k, ty: rect.height / 2 - (b.y + b.height / 2) * k };
    this.cdr.markForCheck();
  }

  /** Fit the artwork rather than assuming its authored units match screen pixels. */
  get backgroundFitScale(): number { return this.fitScale(this.canvasRef?.nativeElement.getBoundingClientRect()); }

  private fitScale(rect?: { width: number; height: number }): number {
    const b = this.background;
    return b && rect?.width && rect.height
      ? Math.min(Math.max(1, rect.width - 96) / b.width, Math.max(1, rect.height - 96) / b.height) : 1;
  }

  get canZoomIn(): boolean { return this.view.k < this.zoomLimits(this.canvasSize).max; }
  get canZoomOut(): boolean { return this.view.k > this.zoomLimits(this.canvasSize).min; }

  zoomLimits(rect: { width: number; height: number } | undefined = this.canvasRef?.nativeElement.getBoundingClientRect()): { min: number; max: number } {
    const fit = this.fitScale(rect);
    if (this.isDrawn) return { min: fit * MIN_MAP_OVERVIEW, max: INK_MAX_ZOOM };
    return this.background ? { min: fit * MIN_MAP_OVERVIEW, max: fit * MAX_MAP_DETAIL }
      : { min: MIN_EMPTY_ZOOM, max: MAX_EMPTY_ZOOM };
  }

  private clampZoom(k: number): number {
    const { min, max } = this.zoomLimits();
    return Math.max(min, Math.min(max, k));
  }

  /** Keep half the image visible, or half the viewport when zoomed into a larger image. */
  private clampPan(view: { tx: number; ty: number; k: number }) {
    const background = this.background;
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    if (!background || !rect?.width || !rect.height) return view;
    const visibleWidth = Math.min(background.width * view.k, rect.width) / 2;
    const visibleHeight = Math.min(background.height * view.k, rect.height) / 2;
    const tx = Math.max(visibleWidth - (background.x + background.width) * view.k,
      Math.min(rect.width - visibleWidth - background.x * view.k, view.tx));
    const ty = Math.max(visibleHeight - (background.y + background.height) * view.k,
      Math.min(rect.height - visibleHeight - background.y * view.k, view.ty));
    return tx === view.tx && ty === view.ty ? view : { ...view, tx, ty };
  }

  /** The record panel narrows the map: a place that was in view when it opened stays in view. */
  private keepSelectionInView(before: { width: number; height: number }, now: { width: number; height: number }): void {
    const pin = this.selectedPin;
    if (!pin || now.width >= before.width || now.width < 160) return;
    const x = pin.x * this.view.k + this.view.tx, y = pin.y * this.view.k + this.view.ty;
    if (x < 0 || y < 0 || x > before.width || y > before.height || x <= now.width - 80) return;
    this.stopFlight();
    this.view = { ...this.view, tx: this.view.tx + now.width - 80 - x };
  }

  /** Revalidate remembered cameras and changes in canvas/background dimensions. */
  private constrainView(): void {
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    if (this.clampZoom(this.view.k) !== this.view.k) {
      this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1);
      this.cdr.markForCheck();
      return;
    }
    const next = this.clampPan(this.view);
    if (next !== this.view) {
      this.closePinMenu();
      this.view = next;
      this.cdr.markForCheck();
    }
  }

  get detailZoom(): number { return this.view.k / this.fitScale(this.canvasSize); }
  get markerSize(): number { return Math.max(0.65, Math.min(1, 0.8 + 0.2 * Math.log2(this.detailZoom))); }
  get markerTransform(): string { return `scale(${this.markerSize / this.view.k})`; }
  get labelTransform(): string { return `scale(${1 / this.view.k})`; }
  get labelY(): number { return 18 * this.markerSize + 16; }

  /** Greedy collision avoidance in screen space. Selection gets first priority. */
  get visiblePinLabels(): Map<string, PinLabel> {
    const visible = new Map<string, PinLabel>();
    if (this.detailZoom < 0.7) return visible;
    const boxes: { left: number; right: number; top: number; bottom: number }[] = [];
    const looks = this.pinLooks;
    const rank = (pin: PlacedPin) => pin.location.id === this.selectedLocationId ? -1 : looks.get(pin.location.id)?.rank ?? 0;
    const pins = this.placed.filter(pin => { const look = looks.get(pin.location.id); return !look?.hidden && !look?.text; }).sort((a, b) => rank(a) - rank(b));
    const stageWidth = this.stageSize.width;
    const below: PinLabel = { x: 0, y: this.labelY, anchor: 'middle' };
    // On a drawing a name may go beside or above its mark, and never over another mark.
    const sides: PinLabel[] = this.isDrawn ? [below, { x: 19, y: 5, anchor: 'start' }, { x: -19, y: 5, anchor: 'end' }, { x: 0, y: -24, anchor: 'middle' }] : [below];
    if (this.isDrawn) {
      for (const pin of pins) {
        const x = pin.x * this.view.k + this.view.tx, y = pin.y * this.view.k + this.view.ty;
        boxes.push({ left: x - 12, right: x + 12, top: y - 14, bottom: y + 11 });
      }
    }
    for (const pin of pins) {
      // Conservative text bounds, plus a gutter between neighbouring names.
      const half = Math.max(20, Array.from(pin.location.name).length * 4.5 + 8);
      for (const side of sides) {
        const x = pin.x * this.view.k + this.view.tx + side.x + (side.anchor === 'start' ? half - 6 : side.anchor === 'end' ? 6 - half : 0);
        const y = pin.y * this.view.k + this.view.ty + side.y;
        const box = { left: x - half, right: x + half, top: y - 15, bottom: y + 6 };
        if (this.isDrawn && (box.left < -6 || box.right > stageWidth + 6)) continue; // cut off at the edge
        if (boxes.some(b => box.left < b.right && box.right > b.left && box.top < b.bottom && box.bottom > b.top)) continue;
        visible.set(pin.location.id, side);
        boxes.push(box);
        break;
      }
    }
    return visible;
  }

  // ---- Drawn maps ------------------------------------------------------------

  /** Geometry of the active map when Ensemble draws it itself. */
  ink: InkMap | null = null;
  get isDrawn(): boolean { return isDrawnMap(this.state?.map); }
  private snap(x: number, y: number): MapPoint { return { x: roundMapCoord(x, this.isDrawn), y: roundMapCoord(y, this.isDrawn) }; }

  readonly inkLayerNames: readonly { id: keyof InkLayers; label: string }[] = [
    { id: 'relief', label: 'Mountains and hills' }, { id: 'borders', label: 'Borders' }, { id: 'roads', label: 'Roads' },
    { id: 'railways', label: 'Railways' }, { id: 'other', label: 'Places without a location' },
  ];
  inkLayers: InkLayers = readInkLayers();
  toggleInkLayer(id: keyof InkLayers): void {
    this.inkLayers = { ...this.inkLayers, [id]: !this.inkLayers[id] };
    try { localStorage.setItem(INK_LAYERS_KEY, JSON.stringify(this.inkLayers)); } catch { /* Storage can be unavailable. */ }
  }

  private inkPlaces: { ink: InkMap; known: WeakMap<Location, { place?: InkPlaceRef }> } | null = null;
  /** The drawn place with the name of this location. Asked several times per repaint, so remembered. */
  private inkPlace(location: Location): InkPlaceRef | undefined {
    if (!this.ink) return undefined;
    if (this.inkPlaces?.ink !== this.ink) this.inkPlaces = { ink: this.ink, known: new WeakMap() };
    let entry = this.inkPlaces.known.get(location);
    if (!entry) {
      entry = { place: this.ink.find([location.name, ...(location.aliases || [])]) };
      this.inkPlaces.known.set(location, entry);
    }
    return entry.place;
  }
  private get stageSize(): { width: number; height: number } {
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    return { width: rect?.width || 1, height: rect?.height || 1 };
  }

  /** Per pin: its mark on the drawing, and whether this zoom has room for it. Empty on image maps. */
  get pinLooks(): Map<string, PinLook> {
    const looks = new Map<string, PinLook>();
    const ink = this.ink;
    if (!ink || !this.isDrawn) return looks;
    const { width, height } = this.stageSize, { k } = this.view;
    const rank = (pin: PlacedPin, place?: InkPlaceRef) => pin.location.id === this.selectedLocationId ? -1
      : (PLACE_RANK[pin.location.type!] ?? 7) + (place?.place ? DOT_RANK.indexOf(place.place.kind) / 10 : 0.9);
    const pins = this.placed.map(pin => {
      const place = this.inkPlace(pin.location);
      return { pin, place, rank: rank(pin, place) };
    }).sort((a, b) => a.rank - b.rank);
    const shown: { x: number; y: number }[] = [];
    for (const { pin, place, rank: order } of pins) {
      const kept = pin.location.id === this.selectedLocationId || this.dragPosition?.id === pin.location.id;
      const visible = place ? ink.visibility(place, k, width, height) > 0.4 : true;
      const x = pin.x * k + this.view.tx, y = pin.y * k + this.view.ty;
      if (place?.text) {
        const size = place.label?.kind === 'land' ? landSize(place.label.size, width) : place.label ? place.label.size : 24;
        looks.set(pin.location.id, { hidden: !visible, rank: order, text: { width: Math.max(48, place.name.length * size * 0.72), height: size * 1.6 } });
        continue;
      }
      const crowded = shown.some(other => Math.abs(other.x - x) < PIN_CROWD_PX && Math.abs(other.y - y) < PIN_CROWD_PX);
      const hidden = !kept && (!visible || crowded);
      if (!hidden) shown.push({ x, y });
      const glyph = !pin.location.mapIcon && place?.glyph ? ink.data.glyphs[place.glyph] : undefined;
      looks.set(pin.location.id, { hidden, rank: order, glyph, dot: pin.location.mapIcon ? undefined : place?.place?.kind });
    }
    return looks;
  }
  readonly cityOutline = `M${CITY_OUTLINE.map(([x, y]) => `${x} ${y}`).join('L')}Z`;

  private lastScene: { key: string; scene: InkScene } | null = null;
  /** What the canvas draws. The same object comes back until something in it changes. */
  get inkScene(): InkScene {
    const looks = this.pinLooks, labels = this.visiblePinLabels, { k, tx, ty } = this.view;
    const pinned = new Set<string>(), moved = new Map<string, { x: number; y: number }>();
    const reserved: [number, number, number, number][] = [];
    let selected: string | null = null;
    for (const pin of this.placed) {
      const place = this.inkPlace(pin.location), look = looks.get(pin.location.id);
      if (place) {
        if (place.text) moved.set(place.key, { x: pin.x, y: pin.y });
        else pinned.add(place.key);
        if (pin.location.id === this.selectedLocationId) selected = place.key;
      }
      if (look?.hidden || look?.text) continue;
      const x = pin.x * k + tx, y = pin.y * k + ty, half = pin.location.name.length * 4.5 + 6, label = labels.get(pin.location.id);
      reserved.push([x - 14, y - 16, x + 14, y + 14]);
      if (label) {
        const middle = x + label.x + (label.anchor === 'start' ? half - 6 : label.anchor === 'end' ? 6 - half : 0);
        reserved.push([middle - half, y + label.y - 14, middle + half, y + label.y + 6]);
      }
    }
    for (const area of this.areas) {
      const place = this.inkPlace(area.location);
      if (place?.text && area.locationId === this.selectedLocationId) selected = place.key;
    }
    const scene: InkScene = { k, tx, ty, layers: this.inkLayers, pinned, moved, selected, reserved };
    const key = JSON.stringify([k, tx, ty, this.inkLayers, [...pinned], [...moved], selected, reserved]);
    if (this.lastScene?.key !== key) this.lastScene = { key, scene };
    return this.lastScene!.scene;
  }

  /** The drawing writes this country's name itself; the area only needs a place to click. */
  areaLettering(location: Location): { x: number; y: number; width: number; height: number; shown: boolean } | null {
    const place = this.ink && this.isDrawn ? this.inkPlace(location) : undefined;
    if (!place?.label || this.hasPin(location.id)) return null;
    const { width, height } = this.stageSize, size = landSize(place.label.size, width);
    return { x: place.x, y: place.y, width: place.name.length * size * 0.8, height: size * 1.6, shown: this.ink!.visibility(place, this.view.k, width, height) > 0.4 };
  }
  /** The tint of an area goes away once the view is well inside it. */
  areaTint(points: MapPoint[]): number {
    if (!this.isDrawn) return 1;
    const xs = points.map(point => point.x), ys = points.map(point => point.y), { width, height } = this.stageSize;
    const size = Math.max((Math.max(...xs) - Math.min(...xs)) * this.view.k / width, (Math.max(...ys) - Math.min(...ys)) * this.view.k / height);
    return Math.max(0, Math.min(1, (2 - size) / 1.2));
  }

  /** Places of the project that the drawing knows by name, and that have no position here yet. */
  get knownPlaces(): { location: Location; place: InkPlaceRef }[] {
    if (!this.ink || !this.isDrawn) return [];
    return this.locations.flatMap(location => {
      const place = this.hasPosition(location.id) ? undefined : this.inkPlace(location);
      return place ? [{ location, place }] : [];
    });
  }
  private get knownPlacesKey(): string { return `ensemble:known-places:${this.projectService.getCurrentProject()?.path}:${this.activeMapId}`; }
  private knownPlacesDismissed = new Set<string>();
  get offerKnownPlaces(): boolean {
    if (this.readOnly || this.placementLocation || this.areaLocation || !this.knownPlaces.length) return false;
    const key = this.knownPlacesKey;
    return !this.knownPlacesDismissed.has(key) && !storageHas(key);
  }
  dismissKnownPlaces(): void {
    this.knownPlacesDismissed.add(this.knownPlacesKey);
    try { localStorage.setItem(this.knownPlacesKey, '1'); } catch { /* Storage can be unavailable. */ }
  }
  /** One undo step for all of them. */
  async placeKnownPlaces(): Promise<void> {
    const known = this.knownPlaces;
    if (this.readOnly || !known.length) return;
    const saved = await this.applyEdit(map => known.reduce((next, { location, place }) =>
      setPinPosition(isMapMember(next, location) ? next : includeMapLocation(next, location.id), location.id, place.x, place.y), map));
    if (saved) this.dismissKnownPlaces();
    this.cdr.markForCheck();
  }

  planView(location: Location): InkView | undefined {
    const place = this.isDrawn ? this.inkPlace(location) : undefined;
    if (!place?.plan) return undefined;
    return this.ink!.data.views.find(view => this.ink!.find([view.name]) === place)
      ?? { name: place.name, x: place.plan.x, y: place.plan.y, width: 4 / place.plan.scale, height: 4 / place.plan.scale };
  }

  private viewZoom(view: InkView): number {
    const { width, height } = this.stageSize;
    return this.clampZoom(Math.min(Math.max(1, width - 48) / view.width, Math.max(1, height - VIEW_BAR) / view.height));
  }
  /** The closest saved view that the camera is in, to mark it in the list. */
  get currentInkView(): string | null {
    if (!this.ink) return null;
    const { width, height } = this.stageSize, [ox, oy] = this.ink.data.origin;
    const x = (width / 2 - this.view.tx) / this.view.k + ox, y = (height / 2 - this.view.ty) / this.view.k + oy;
    return this.ink.data.views.filter(view => this.view.k > this.viewZoom(view) * 0.75
      && Math.abs(x - view.x) < view.width * 0.75 && Math.abs(y - view.y) < view.height * 0.75)
      .sort((a, b) => a.width - b.width)[0]?.name ?? null;
  }

  private flight = 0;
  private stopFlight(): void {
    cancelAnimationFrame(this.flight);
    this.flight = 0;
  }
  /** Flies there, or jumps with reduced motion. */
  showView(view: InkView, animate = true): void {
    if (!this.ink) return;
    this.stopFlight();
    this.closePinMenu();
    const { width, height } = this.stageSize, [ox, oy] = this.ink.data.origin;
    const camera = (x: number, y: number, k: number) => this.clampPan({ k, tx: width / 2 - x * k, ty: (height + VIEW_BAR) / 2 - y * k });
    const target = { x: view.x - ox, y: view.y - oy, k: this.viewZoom(view) };
    const from = { x: (width / 2 - this.view.tx) / this.view.k, y: ((height + VIEW_BAR) / 2 - this.view.ty) / this.view.k, k: this.view.k };
    const path = flightPath(from, target, width);
    if (!animate || !path || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.view = camera(target.x, target.y, target.k);
      this.cdr.markForCheck();
      return;
    }
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - started) / path.duration));
      const at = t >= 1 ? target : path.at(t);
      this.view = camera(at.x, at.y, at.k);
      this.cdr.markForCheck();
      this.flight = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.flight = requestAnimationFrame(step);
  }

  // ---- Edits ---------------------------------------------------------------

  private async applyEdit(edit: (map: WorldMap) => WorldMap): Promise<boolean> {
    const state = this.worldMapService.snapshot;
    if (!state || this.readOnly) return false;
    const ok = await this.worldMapService.apply(edit(state.map));
    if (!ok) this.reportSaveFailure();
    return ok;
  }

  private reportSaveFailure(): void {
    const reason = this.worldMapService.lastError;
    this.toasts.showError(
      this.worldMapService.snapshot?.readOnly
        ? 'The world map could not be saved: this project is read-only.'
        : `The world map could not be saved${reason ? `: ${reason}` : '.'}`
    );
  }

  async unpin(locationId: string): Promise<void> {
    if (this.readOnly) return;
    if (this.roadFrom === locationId) this.roadFrom = null;
    await this.applyEdit((map) => removePin(map, locationId));
  }

  async undo(): Promise<void> {
    if (this.readOnly || !this.state?.canUndo) return;
    const previousMapId = this.activeMapId;
    if (!(await this.worldMapService.undo())) this.reportSaveFailure();
    else if (previousMapId !== this.activeMapId) await this.recordMapRoute(this.activeMapId);
  }

  async redo(): Promise<void> {
    if (this.readOnly || !this.state?.canRedo) return;
    const previousMapId = this.activeMapId;
    if (!(await this.worldMapService.redo())) this.reportSaveFailure();
    else if (previousMapId !== this.activeMapId) await this.recordMapRoute(this.activeMapId);
  }

  selectRoad(road: RoadView, event?: Event): void {
    event?.stopPropagation();
    void this.saveRoadLabel();
    this.selectedRoadKey = road.key;
    this.roadLabelDraft = road.label ?? '';
  }

  async saveRoadLabel(): Promise<void> {
    const road = this.selectedRoad;
    if (!road || this.readOnly || (road.label ?? '') === this.roadLabelDraft.trim()) return;
    await this.applyEdit((map) => setRoadLabel(map, road.from.location.id, road.to.location.id, this.roadLabelDraft));
  }

  /** Escape saves the draft before dismissing the panel, even from its input. */
  dismissRoadPanel(): void {
    void this.saveRoadLabel();
    this.roadMode = false;
    this.roadFrom = null;
    this.selectedRoadKey = null;
  }

  async deleteSelectedRoad(): Promise<void> {
    const road = this.selectedRoad;
    if (!road || this.readOnly) return;
    await this.saveRoadLabel();
    this.selectedRoadKey = null;
    await this.applyEdit((map) => toggleRoad(map, road.from.location.id, road.to.location.id));
  }

  /** Click (or Enter) on a pin: connect in road mode, otherwise open the location. */
  async activatePin(pin: PlacedPin): Promise<void> {
    if (this.roadMode && !this.readOnly) {
      const id = pin.location.id;
      if (!this.roadFrom) {
        this.roadFrom = id;
      } else if (this.roadFrom === id) {
        this.roadFrom = null;
      } else {
        const from = this.roadFrom;
        this.roadFrom = id; // chain: the next click continues the road from here
        await this.applyEdit((map) => toggleRoad(map, from, id));
      }
      return;
    }
    await this.openLocation(pin.location);
  }

  destinationMap(location: Location) {
    return this.maps.find(map => map.id === location.destinationMapId);
  }
  private cancelLocationClick(): void {
    clearTimeout(this.locationClickTimer);
    this.locationClickTimer = undefined;
  }
  /** Let a double click open a destination before the drawer can shift the canvas. */
  onLocationClick(location: Location): void {
    if (this.areaLocation || this.roadMode) return;
    this.cancelLocationClick();
    if (!this.planView(location) && (!this.destinationMap(location) || location.destinationMapId === this.activeMapId)) {
      void this.openLocation(location);
      return;
    }
    this.locationClickTimer = setTimeout(() => {
      this.locationClickTimer = undefined;
      if (!this.destroyRef.destroyed) void this.openLocation(location);
    }, 350);
  }
  async onLocationDoubleClick(location: Location, event: Event): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    this.cancelLocationClick();
    if (this.areaLocation || this.roadMode) return;
    // On a drawing the city itself is there: go closer instead of changing maps.
    const view = this.planView(location);
    if (view) { this.showView(view); return; }
    if (!location.destinationMapId) return;
    await this.openDestinationMap(location.destinationMapId);
  }
  async openDestinationMap(id: string): Promise<void> {
    this.cancelLocationClick();
    this.closePinMenu();
    if (id === this.activeMapId || !this.maps.some(map => map.id === id) || this.mapBusy || this.backgroundBusy || this.areaLocation) return;
    const project = this.projectService.getCurrentProject()?.path;
    await this.saveRoadLabel();
    if (!this.route.snapshot.queryParamMap?.get('map') && !(await this.recordMapRoute(this.activeMapId, true))) return;
    // One guarded history entry closes the drawer and opens the destination together.
    const navigated = await this.router.navigate(['/locations'], { queryParams: { map: id }, queryParamsHandling: 'merge' });
    if (!navigated || this.destroyRef.destroyed || project !== this.projectService.getCurrentProject()?.path || !this.maps.some(map => map.id === id)) return;
    if (this.activeMapId !== id) this.worldMapService.selectMap(id);
  }

  async openLocation(location: Location): Promise<void> {
    this.cancelLocationClick();
    if (this.selectedLocationId === location.id) return;
    await this.router.navigate(['/location', location.id], { queryParams: { map: this.activeMapId }, queryParamsHandling: 'merge' });
  }

  /** Inline create row in Manage Locations (name + type icons). */
  newLocationMode: 'membership' | null = null;
  newLocationName = '';
  newLocationType = '';
  newLocationBusy = false;
  newLocationError = '';
  /** Set while a location just created without a map point waits for its first click on the map. */
  private placingNewLocationId: string | null = null;

  openNewLocation(): void {
    if (this.readOnly || this.mapBusy || this.newLocationBusy) return;
    this.newLocationName = this.membershipSearch.trim();
    this.newLocationType = '';
    this.newLocationError = '';
    this.newLocationMode = 'membership';
  }

  closeNewLocation(): void {
    if (this.newLocationBusy) return;
    this.newLocationMode = null;
    this.newLocationError = '';
  }

  get newLocationDuplicate(): Location | undefined { return this.findByNameOrAlias(this.newLocationName); }

  private findByNameOrAlias(value: string): Location | undefined {
    const name = value.trim().toLowerCase();
    if (!name) return undefined;
    return this.locations.find(location => location.name.trim().toLowerCase() === name)
      ?? this.locations.find(location => location.aliases?.some(alias => alias.trim().toLowerCase() === name));
  }

  private async createNamedLocation(name: string, typeValue: string): Promise<Location> {
    const type = LOCATION_TYPES.find(entry => entry.value === typeValue)?.value;
    const location = await this.locationService.createLocation({ name, type, books: [], content: '' });
    if (!this.locations.some(entry => entry.id === location.id)) this.locations = [...this.locations, location];
    return location;
  }

  async submitNewLocation(): Promise<void> {
    const name = this.newLocationName.trim();
    if (!this.newLocationMode || !name || this.readOnly || this.newLocationBusy) return;
    this.newLocationBusy = true;
    this.newLocationError = '';
    try {
      const location = await this.createNamedLocation(name, this.newLocationType);
      this.newLocationMode = null;
      // Stay in the dialog: the new place is checked in the draft and applied with the other changes.
      this.setMember(location.id, true);
      this.membershipSearch = location.name;
    } catch (error) {
      this.newLocationError = error instanceof Error ? error.message : 'Could not create the location.';
    } finally {
      this.newLocationBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  // ---- Quick add: double-click / right-click on the map, or the toolbar button ----

  /** Popover state. `world` is where the pin goes; null (toolbar) means "click the map next". */
  quickAdd: { mode: 'add' | 'create'; world: MapPoint | null; left: number; top: number } | null = null;
  quickAddSearch = '';
  quickAddType = '';
  quickAddIndex = -1;
  quickAddBusy = false;
  quickAddError = '';
  canvasMenu: { world: MapPoint; left: number; top: number } | null = null;
  static readonly QUICK_ADD_LIMIT = 8;

  /** Locations without a pin or area on this map, matching the name search and type filter. */
  get quickAddMatches(): Location[] {
    const search = this.quickAddSearch.trim().toLowerCase();
    return this.locations
      .filter(location => !this.hasPosition(location.id))
      .filter(location => !this.quickAddType || location.type === this.quickAddType)
      .filter(location => !search || [location.name, ...(location.aliases || [])].some(name => name.toLowerCase().includes(search)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  readonly quickAddLimit = WorldMapComponent.QUICK_ADD_LIMIT;
  get quickAddCandidates(): Location[] { return this.quickAddMatches.slice(0, this.quickAddLimit); }
  /** Offer to create only when the typed name matches neither a name nor an alias. */
  get quickAddNewName(): string {
    const name = this.quickAddSearch.trim();
    return name && !this.quickAddExisting ? name : '';
  }
  get quickAddExisting(): Location | undefined { return this.findByNameOrAlias(this.quickAddSearch); }

  private stagePoint(clientX: number, clientY: number, width: number, height: number): { left: number; top: number } {
    const stage = this.canvasRef?.nativeElement.parentElement?.getBoundingClientRect();
    if (!stage) return { left: 12, top: 12 };
    const left = Math.max(8, Math.min(clientX - stage.left + 8, stage.width - width - 8));
    const top = Math.max(8, Math.min(clientY - stage.top + 8, stage.height - height - 8));
    return { left, top };
  }

  private canAddHere(): boolean {
    return !this.readOnly && !this.mapBusy && !this.areaLocation && !this.roadMode && !this.placementLocation;
  }

  openQuickAdd(mode: 'add' | 'create', world: MapPoint | null, clientX?: number, clientY?: number): void {
    if (!this.canAddHere()) return;
    this.canvasMenu = null;
    const position = clientX === undefined || clientY === undefined ? { left: 12, top: 12 } : this.stagePoint(clientX, clientY, 300, mode === 'add' ? 420 : 200);
    this.quickAdd = { mode, world: world && this.snap(world.x, world.y), ...position };
    this.quickAddSearch = '';
    this.quickAddType = '';
    this.quickAddIndex = -1;
    this.quickAddError = '';
  }

  closeQuickAdd(): void {
    if (this.quickAddBusy) return;
    this.quickAdd = null;
    this.quickAddError = '';
  }

  onCanvasDoubleClick(event: MouseEvent): void {
    if (event.button !== 0 || this.isMapItemTarget(event.target)) return;
    event.preventDefault();
    this.openQuickAdd('add', this.toWorld(event.clientX, event.clientY), event.clientX, event.clientY);
  }

  onCanvasContextMenu(event: MouseEvent): void {
    if (this.isMapItemTarget(event.target) || !this.canAddHere()) return;
    event.preventDefault();
    this.quickAdd = null;
    this.closePinMenu();
    this.canvasMenu = { world: this.toWorld(event.clientX, event.clientY), ...this.stagePoint(event.clientX, event.clientY, 220, 90) };
  }

  private isMapItemTarget(target: EventTarget | null): boolean {
    return target instanceof Element && !!target.closest('.pin, .location-area, .road, .area-vertex, .area-insert');
  }

  canvasMenuAction(mode: 'add' | 'create'): void {
    const menu = this.canvasMenu;
    if (!menu) return;
    this.canvasMenu = null;
    const stage = this.canvasRef?.nativeElement.parentElement?.getBoundingClientRect();
    this.openQuickAdd(mode, menu.world, (stage?.left ?? 0) + menu.left - 8, (stage?.top ?? 0) + menu.top - 8);
  }

  toggleQuickAddType(type: string): void {
    this.quickAddType = this.quickAddType === type ? '' : type;
    this.quickAddIndex = -1;
  }

  onQuickAddKeydown(event: KeyboardEvent): void {
    const count = this.quickAdd?.mode === 'add' ? this.quickAddCandidates.length : 0;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closeQuickAdd();
    } else if (event.key === 'ArrowDown' && count) {
      event.preventDefault();
      this.quickAddIndex = (this.quickAddIndex + 1) % count;
    } else if (event.key === 'ArrowUp' && count) {
      event.preventDefault();
      this.quickAddIndex = this.quickAddIndex <= 0 ? count - 1 : this.quickAddIndex - 1;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void this.submitQuickAdd();
    }
  }

  /** Enter picks the highlighted place, an exact name or alias match, or a new place. */
  async submitQuickAdd(): Promise<void> {
    if (!this.quickAdd) return;
    const highlighted = this.quickAdd.mode === 'add' ? this.quickAddCandidates[this.quickAddIndex] : undefined;
    const existing = highlighted || this.quickAddExisting;
    if (existing && (highlighted || !this.hasPosition(existing.id))) await this.quickAddLocation(existing);
    else if (existing) this.quickAddError = `${existing.name} is already on this map.`;
    else await this.quickAddCreate();
  }

  async quickAddCreate(): Promise<void> {
    const name = this.quickAddNewName;
    if (!this.quickAdd || !name || this.quickAddBusy || this.readOnly) return;
    this.quickAddBusy = true;
    this.quickAddError = '';
    try {
      const location = await this.createNamedLocation(name, this.quickAddType);
      await this.placeQuickAdd(location, true);
    } catch (error) {
      this.quickAddError = error instanceof Error ? error.message : 'Could not create the location.';
    } finally {
      this.quickAddBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  async quickAddLocation(location: Location): Promise<void> {
    if (!this.quickAdd || this.quickAddBusy || this.readOnly) return;
    this.quickAddBusy = true;
    this.quickAddError = '';
    try {
      await this.placeQuickAdd(location, false);
    } finally {
      this.quickAddBusy = false;
      if (!this.destroyRef.destroyed) this.cdr.markForCheck();
    }
  }

  /** Add to this map and pin at the clicked point in one undo step (or wait for a click when there is no point). */
  private async placeQuickAdd(location: Location, created: boolean): Promise<void> {
    const point = this.quickAdd?.world;
    const member = (map: WorldMap) => isMapMember(map, location) ? map : includeMapLocation(map, location.id);
    if (!point) {
      if (!(await this.applyEdit(member))) { this.quickAddError = `Could not add ${location.name} to this map.`; return; }
      this.quickAdd = null;
      this.cancelArea();
      this.placingNewLocationId = created ? location.id : null;
      this.placementLocation = location;
      this.roadMode = false;
      this.roadFrom = null;
      return;
    }
    if (!(await this.applyEdit(map => setPinPosition(member(map), location.id, point.x, point.y)))) {
      this.quickAddError = `Could not add ${location.name} to this map.`;
      return;
    }
    this.quickAdd = null;
    if (created) await this.openLocation(location);
  }

  /** After the first placement of a freshly created location, open its details beside the map. */
  private async afterPlacement(location: Location): Promise<void> {
    if (this.placingNewLocationId !== location.id) return;
    this.placingNewLocationId = null;
    await this.openLocation(location);
  }

  onPinMenuOpened(trigger: CdkContextMenuTrigger): void {
    this.cancelLocationClick();
    if (this.pinMenuTrigger && this.pinMenuTrigger !== trigger) this.closePinMenu();
    this.pinMenuTrigger = trigger;
  }

  closePinMenu(): void {
    const trigger = this.pinMenuTrigger;
    this.pinMenuTrigger = null;
    trigger?.close();
  }

  onPinMenuEscape(pin: PlacedPin, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.closePinMenu();
    const element = Array.from(this.canvasRef?.nativeElement.querySelectorAll<SVGElement>('.pin') || [])
      .find(element => element.dataset['locationId'] === pin.location.id);
    element?.focus();
  }

  async pinMenuAction(pin: PlacedPin, action: 'open' | 'center' | 'position' | 'road' | 'remove' | 'area' | 'remove-area' | 'remove-pin' | 'destination'): Promise<void> {
    this.closePinMenu();
    const current = this.placed.find(item => item.location.id === pin.location.id);
    if (!current) return;
    if (action === 'destination') {
      if (current.location.destinationMapId) await this.openDestinationMap(current.location.destinationMapId);
      return;
    }
    if (action === 'open') { await this.openLocation(current.location); return; }
    if (action === 'center') {
      const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
      if (rect) this.view = this.clampPan({ ...this.view, tx: rect.width / 2 - current.x * this.view.k, ty: rect.height / 2 - current.y * this.view.k });
      this.cdr.markForCheck();
      return;
    }
    if (this.readOnly) return;
    await this.saveRoadLabel();
    this.selectedRoadKey = null;
    this.cancelArea();
    if (action === 'area') { await this.beginArea(current.location); return; }
    if (action === 'remove-pin') { await this.removePinKeepArea(current.location.id); return; }
    if (action === 'remove-area') { await this.removeArea(current.location.id); return; }
    if (action === 'position') {
      this.placementLocation = current.location;
      this.roadMode = false;
      this.roadFrom = null;
    } else if (action === 'road') {
      this.placementLocation = null;
      this.roadMode = true;
      this.roadFrom = current.location.id;
    } else if (action === 'remove') {
      await this.unpin(current.location.id);
    }
    if (!this.destroyRef.destroyed) this.cdr.markForCheck();
  }

  /** Keyboard on a focused pin: arrows move it, Delete unpins it, Enter activates. */
  async onPinKeydown(pin: PlacedPin, event: KeyboardEvent, trigger?: CdkContextMenuTrigger): Promise<void> {
    if (trigger && (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) {
      event.preventDefault();
      event.stopPropagation();
      const rect = (event.currentTarget as SVGElement).getBoundingClientRect();
      this.closePinMenu();
      // Dispatch the same event as right-click so CDK also focuses the first item.
      (event.currentTarget as SVGElement).dispatchEvent(new MouseEvent('contextmenu', {
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
        button: 0, bubbles: true, cancelable: true,
      }));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      await this.activatePin(pin);
      return;
    }
    if (this.readOnly) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation(); // The document shortcut must not also delete a selected road.
      await this.unpin(pin.location.id);
      return;
    }
    // Steps are map units on an image, and screen pixels on a drawing (whose units are kilometres wide).
    const step = (event.shiftKey ? KEY_STEP * 5 : KEY_STEP) / (this.isDrawn ? this.view.k : 1);
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    await this.applyEdit((map) => setPinPosition(map, pin.location.id, pin.x + move[0], pin.y + move[1]));
  }

  // ---- Pointer: drag pins, pan the canvas ----------------------------------

  toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    return {
      x: (clientX - left - this.view.tx) / this.view.k,
      y: (clientY - top - this.view.ty) / this.view.k,
    };
  }

  onPinPointerDown(pin: PlacedPin, event: PointerEvent): void {
    if (event.button !== 0 || this.areaLocation) return;
    this.cancelLocationClick();
    this.closePinMenu();
    event.stopPropagation();
    // Capture only once dragging starts: capturing a click here retargets dblclick to the canvas.
    this.drag = {
      kind: 'pin',
      id: pin.location.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pin.x,
      originY: pin.y,
      moved: false,
    };
  }

  onCanvasPointerDown(event: PointerEvent): void {
    this.canvasMenu = null;
    this.stopFlight();
    if (event.button === 0 && this.quickAdd && !this.quickAddBusy) this.quickAdd = null;
    if (event.button !== 0 && event.button !== 1) return;
    this.cancelLocationClick();
    this.closePinMenu();
    if ((this.placementLocation || this.areaLocation) && event.button === 0) {
      this.placementPointer = { x: event.clientX, y: event.clientY, id: event.pointerId };
    }
    // Pointerdown precedes input blur; save while the edited road is still selected.
    void this.saveRoadLabel();
    this.selectedRoadKey = null;
    this.canvasRef?.nativeElement.setPointerCapture?.(event.pointerId);
    this.drag = {
      kind: 'pan',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originTx: this.view.tx,
      originTy: this.view.ty,
      moved: false,
    };
  }

  onCanvasPointerMove(event: PointerEvent): void {
    const pointDrag = this.areaPointDrag;
    if (pointDrag?.pointerId === event.pointerId) {
      if (this.readOnly || this.areaSaving) return;
      this.areaPoints = this.areaPoints.map((point, index) => index === pointDrag.index ? this.snap(
        pointDrag.start.x + (event.clientX - pointDrag.clientX) / this.view.k,
        pointDrag.start.y + (event.clientY - pointDrag.clientY) / this.view.k,
      ) : point);
      this.areaError = '';
      return;
    }
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!drag.moved && drag.kind === 'pin') this.canvasRef?.nativeElement.setPointerCapture?.(event.pointerId);
    drag.moved = true;
    if (drag.kind === 'pan') {
      this.view = this.clampPan({ ...this.view, tx: drag.originTx + dx, ty: drag.originTy + dy });
      return;
    }
    if (this.readOnly) return;
    this.dragPosition = {
      id: drag.id,
      x: drag.originX + dx / this.view.k,
      y: drag.originY + dy / this.view.k,
    };
    this.rebuild();
  }

  async onCanvasPointerUp(event: PointerEvent): Promise<void> {
    if (this.areaPointDrag?.pointerId === event.pointerId) {
      this.areaPointDrag = null;
      this.canvasRef?.nativeElement.releasePointerCapture?.(event.pointerId);
      return;
    }
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.drag = null;
    if (this.canvasRef?.nativeElement.hasPointerCapture?.(event.pointerId)) this.canvasRef.nativeElement.releasePointerCapture(event.pointerId);
    if (drag.kind === 'pan') {
      const point = this.placementPointer;
      this.placementPointer = null;
      if (this.areaLocation && !this.areaEditing && point?.id === event.pointerId && !drag.moved && !this.readOnly && !this.areaSaving) {
        if (this.areaPoints.length >= 2000) { this.areaError = 'An area supports up to 2,000 points.'; return; }
        const position = this.toWorld(event.clientX, event.clientY);
        this.areaPoints = [...this.areaPoints, this.snap(position.x, position.y)];
        this.areaError = '';
        return;
      }
      if (this.placementLocation && point?.id === event.pointerId && !drag.moved && !this.readOnly && this.state && isMapMember(this.state.map, this.placementLocation)) {
        const location = this.placementLocation;
        const position = this.toWorld(event.clientX, event.clientY);
        this.placementLocation = null;
        const saved = await this.applyEdit(map => setPinPosition(map, location.id, position.x, position.y));
        if (!saved) this.placementLocation = location;
        else await this.afterPlacement(location);
        return;
      }
      if (this.areaLocation) return;
      if (!drag.moved && this.roadMode) this.roadFrom = null;
      else if (!drag.moved && this.drawerOpen) await this.router.navigate(['/locations'], { queryParams: { map: this.activeMapId }, queryParamsHandling: 'merge' });
      return;
    }
    const pin = this.placed.find((p) => p.location.id === drag.id);
    if (!drag.moved) {
      if (pin) {
        if (this.roadMode) await this.activatePin(pin);
        else this.onLocationClick(pin.location);
      }
      return;
    }
    const position = this.dragPosition;
    if (!position || this.readOnly) {
      this.dragPosition = null;
      this.rebuild();
      return;
    }
    try {
      await this.applyEdit((map) => setPinPosition(map, position.id, position.x, position.y));
    } finally {
      this.dragPosition = null;
      this.rebuild();
    }
  }

  onCanvasPointerCancel(event: PointerEvent): void {
    if (this.areaPointDrag?.pointerId === event.pointerId) {
      const drag = this.areaPointDrag;
      this.areaPoints = this.areaPoints.map((point, index) => index === drag.index ? drag.start : point);
      this.areaPointDrag = null;
      return;
    }
    if (this.drag?.pointerId !== event.pointerId) return;
    this.drag = null;
    this.dragPosition = null;
    this.placementPointer = null;
    this.rebuild();
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.stopFlight();
    const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : this.isDrawn ? 0.0026 : 0.0015));
    this.zoomAt(event.clientX, event.clientY, factor);
  }

  zoomBy(factor: number): void {
    this.stopFlight();
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    if (!rect) return;
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }

  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    const sx = clientX - (rect?.left ?? 0);
    const sy = clientY - (rect?.top ?? 0);
    this.closePinMenu();
    const k = this.clampZoom(this.view.k * factor);
    if (k === this.view.k) { this.view = this.clampPan(this.view); return; }
    const ratio = k / this.view.k;
    this.view = this.clampPan({ k, tx: sx - (sx - this.view.tx) * ratio, ty: sy - (sy - this.view.ty) * ratio });
  }

  fitToView(): void {
    const rect = this.canvasRef?.nativeElement.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    this.closePinMenu();
    this.stopFlight();
    if (this.placed.length === 0 && this.areas.length === 0) {
      if (this.background) { this.fitMap(); return; }
      this.view = { k: 1, tx: rect.width / 2, ty: rect.height / 2 };
      this.cdr.markForCheck();
      return;
    }
    const points = [...this.placed, ...this.areas.flatMap(area => area.points)];
    const xs = points.map(p => p.x);
    const ys = points.map(p => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const k = this.clampZoom(Math.min(this.background ? Infinity : 1.5,
      Math.max(1, rect.width - 160) / Math.max(1, maxX - minX),
      Math.max(1, rect.height - 160) / Math.max(1, maxY - minY)));
    this.view = this.clampPan({
      k,
      tx: rect.width / 2 - ((minX + maxX) / 2) * k,
      ty: rect.height / 2 - ((minY + maxY) / 2) * k,
    });
    this.cdr.markForCheck();
  }

  @HostListener('document:pointerdown', ['$event'])
  closeOptionsOutside(event: PointerEvent): void {
    const options = this.optionsRef?.nativeElement;
    if (options?.open && event.target instanceof Node && !options.contains(event.target)) options.open = false;
  }

  // ---- Keyboard ------------------------------------------------------------

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (this.sagaZoom?.blocksPageShortcut(event)) return;
    if (event.key === 'Escape' && (event.defaultPrevented || isBlockingDialogOpen())) return;
    if (event.key === 'Escape' && this.optionsRef?.nativeElement.open) {
      this.optionsRef.nativeElement.open = false;
      this.optionsRef.nativeElement.querySelector('summary')?.focus();
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && this.filtersOpen) {
      this.filtersOpen = false;
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && (this.canvasMenu || this.quickAdd)) {
      event.preventDefault();
      this.canvasMenu = null;
      this.closeQuickAdd();
      return;
    }
    if (this.mapForm || this.membershipOpen || this.quickAdd || this.canvasMenu || isEditableKeyboardTarget(event.target)) return;
    if (this.areaLocation) {
      if (event.key === 'Escape') { event.preventDefault(); this.cancelArea(); }
      else if (event.key === 'Enter' && !isInteractiveKeyboardTarget(event.target)) { event.preventDefault(); void this.finishArea(); }
      else if ((event.key === 'Backspace' || event.key === 'Delete') && !this.areaSaving) {
        event.preventDefault();
        if (this.areaEditing) this.deleteAreaPoint();
        else this.areaPoints = this.areaPoints.slice(0, -1);
      }
      return;
    }
    if (event.key === 'Escape' && this.placementLocation) {
      event.preventDefault();
      this.placementLocation = null;
      this.placingNewLocationId = null;
      this.placementPointer = null;
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (key === 'n' && !mod && !event.altKey && !event.shiftKey && !this.readOnly && !this.areaLocation && !this.drawerOpen) {
      event.preventDefault();
      this.openQuickAdd('add', null);
    } else if (mod && key === 'z' && !event.shiftKey) {
      event.preventDefault();
      void this.undo();
    } else if (mod && (key === 'y' || (key === 'z' && event.shiftKey))) {
      event.preventDefault();
      void this.redo();
    } else if (event.key === 'Escape' && (this.roadMode || this.selectedRoadKey)) {
      event.preventDefault();
      this.dismissRoadPanel();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && this.selectedRoadKey && !mod) {
      event.preventDefault();
      void this.deleteSelectedRoad();
    }
  }
}

function readInkLayers(): InkLayers {
  try { return { ...DEFAULT_INK_LAYERS, ...JSON.parse(localStorage.getItem(INK_LAYERS_KEY) || '{}') }; }
  catch { return DEFAULT_INK_LAYERS; }
}
function storageHas(key: string): boolean {
  try { return !!localStorage.getItem(key); } catch { return false; }
}
