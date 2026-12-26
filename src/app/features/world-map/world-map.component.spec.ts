import { Location as BrowserLocation } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { OverlayContainer } from '@angular/cdk/overlay';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, NavigationEnd, provideRouter, RouteReuseStrategy, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, filter, firstValueFrom, of, Subject } from 'rxjs';
import { locationEditorGuard } from '../../core/guards/location-editor.guard';
import { getLocationPlaceholderIcon, Location } from '../../core/interfaces/location.interface';
import { ElectronService } from '../../core/services/electron.service';
import { FileWatcherService } from '../../core/services/file-watcher.service';
import { LocationService } from '../../core/services/location.service';
import { LoggingService } from '../../core/services/logging.service';
import { MapRouteReuseStrategy } from '../../core/services/map-route-reuse.strategy';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { WorldMapService, WorldMapState } from '../../core/services/world-map.service';
import { INK_MAP_FIXTURE } from '../../core/utils/ink-map.fixture';
import { InkMap, INK_MAX_ZOOM, parseInkMap } from '../../core/utils/ink-map.utils';
import { emptyWorldMap, parseWorldMap, parseWorldMaps, serializeWorldMap, setLocationArea, WorldMap } from '../../core/utils/world-map.utils';
import { PlaceFilterService } from '../../shared/scope-filter/place-filter.service';
import { ScopeFilterMatchesService } from '../../shared/scope-filter/scope-filter-matches.service';
import { WorldMapComponent } from './world-map.component';

const loc = (id: string, name: string, type?: Location['type']): Location => ({
  id, name, type, books: [], content: '', created: new Date(), modified: new Date(), relativePath: '', filePath: '',
});
const baseProviders = (locations$: BehaviorSubject<Location[]>, extra: any[] = []) => [
  { provide: LocationService, useValue: { getLocations: () => locations$.asObservable(), getLocationsSnapshot: () => locations$.value, loadLocations: async () => {}, forceReloadLocations: async () => {} } },
  { provide: ProjectService, useValue: { currentProject$: new BehaviorSubject({ path: '/vault', metadata: {} }), getCurrentProject: () => ({ path: '/vault' }) } },
  { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
  { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error']) },
  ...extra,
];

describe('WorldMapComponent', () => {
  let fixture: ComponentFixture<WorldMapComponent>;
  let component: WorldMapComponent;
  let locations$: BehaviorSubject<Location[]>;
  let matchingLocations$: BehaviorSubject<ReadonlySet<string> | null>;
  let state$: BehaviorSubject<WorldMapState | null>;
  let worldMap: jasmine.SpyObj<WorldMapService> & { snapshot: WorldMapState | null };
  let router: { navigate: jasmine.Spy; events: Subject<unknown> };
  const background = { file: 'assets/maps/coast.svg', name: 'Coast.svg', x: -50000, y: -25000, width: 100000, height: 50000, opacity: 0.75, visible: true };
  const setState = (map: WorldMap, extra: Partial<WorldMapState> = {}) =>
    state$.next({ map, readOnly: false, error: null, canUndo: false, canRedo: false, ...extra });

  beforeEach(() => {
    (WorldMapComponent as any).views.clear();
    for (const k of ['locationSearchTerm', 'locationSelectedBook', 'locationSelectedType', 'locationSelectedPicture', 'mapMarkerMode']) localStorage.removeItem(k);
    locations$ = new BehaviorSubject<Location[]>([]);
    matchingLocations$ = new BehaviorSubject<ReadonlySet<string> | null>(null);
    state$ = new BehaviorSubject<WorldMapState | null>(null);
    worldMap = jasmine.createSpyObj('WorldMapService', ['load', 'apply', 'undo', 'redo', 'backgroundImage', 'drawnMap', 'importBackground', 'duplicateMap', 'deleteMap', 'selectMap']) as any;
    Object.defineProperty(worldMap, 'state$', { value: state$.asObservable() });
    Object.defineProperty(worldMap, 'snapshot', { get: () => state$.value });
    worldMap.load.and.resolveTo();
    worldMap.backgroundImage.and.resolveTo('data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"/>'));
    worldMap.apply.and.callFake(async (next: WorldMap) => { setState(next, { canUndo: true }); return true; });
    router = { navigate: jasmine.createSpy('navigate').and.resolveTo(true), events: new Subject() };

    TestBed.configureTestingModule({
      imports: [WorldMapComponent],
      providers: baseProviders(locations$, [
        { provide: ScopeFilterMatchesService, useValue: { locations$: matchingLocations$ } },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({ map: 'world' }), routeConfig: { path: 'locations' } } } },
        { provide: WorldMapService, useValue: worldMap },
        { provide: Router, useValue: router },
      ]),
    });
    fixture = TestBed.createComponent(WorldMapComponent);
    component = fixture.componentInstance;
  });

  const render = async () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await fixture.whenStable(); await new Promise(r => setTimeout(r)); fixture.detectChanges(); };
  const query = (sel: string): HTMLElement | null => fixture.nativeElement.querySelector(sel);
  const mouse = (type: string, x: number, y: number, target?: Element) => {
    const rect = component.canvasRef!.nativeElement.getBoundingClientRect();
    const ev = new MouseEvent(type, { button: type === 'contextmenu' ? 2 : 0, clientX: rect.left + x, clientY: rect.top + y, bubbles: true, cancelable: true });
    (target || component.canvasRef!.nativeElement).dispatchEvent(ev);
    return ev;
  };
  const stubCreate = (created: Location) => {
    const spy = jasmine.createSpy('createLocation').and.callFake(async () => { locations$.next([...locations$.value, created]); return created; });
    (TestBed.inject(LocationService) as any).createLocation = spy;
    return spy;
  };
  const menu = () => TestBed.inject(OverlayContainer).getContainerElement().querySelector<HTMLElement>('.pin-context-menu');
  const menuItem = (text: string) => Array.from(menu()!.querySelectorAll('button')).find(b => b.textContent?.includes(text))!;

  it('renders empty state, dims unmatched pins, filters by book/shelf/classic, and handles marker icons/images', async () => {
    setState(emptyWorldMap());
    await render();
    expect(query('[data-testid="empty-no-locations"]')).not.toBeNull();

    const route = TestBed.inject(ActivatedRoute);
    (route.snapshot as any).queryParamMap = convertToParamMap({ map: 'world', book: 'b1' });
    router.events.next(new NavigationEnd(0, '/locations?map=world&book=b1', '/locations?map=world&book=b1'));
    const locationsSvc = TestBed.inject(LocationService) as any;
    locationsSvc.loadThumbnailForLocation = jasmine.createSpy().and.resolveTo('data:image/png;base64,aA==');
    const a = { ...loc('a', 'Harbor', 'settlement'), books: ['b1'], aliases: ['Port'], mapIcon: 'star', thumbnail: 'harbor.png' };
    const b = { ...loc('b', 'Castle', 'building'), books: ['b2'] };
    locations$.next([a, b]);
    setState({ ...emptyWorldMap(), pins: [{ locationId: 'a', x: 0, y: 0 }, { locationId: 'b', x: 200, y: 0 }, { locationId: 'deleted', x: 9, y: 9 }], roads: [{ from: 'a', to: 'b' }] });
    await render();

    expect(component.filteredLocations.map(l => l.id)).toEqual(['a']);
    await component.openLocation(a);
    expect(router.navigate).toHaveBeenCalledWith(['/location', 'a'], jasmine.objectContaining({ queryParamsHandling: 'merge' }));
    router.navigate.and.resolveTo(false);
    await component.setBookFilter('b2');
    expect(component.selectedBook).toBe('b1');
    router.navigate.and.resolveTo(true);

    (route.snapshot as any).queryParamMap = convertToParamMap({ map: 'world' });
    router.events.next(new NavigationEnd(1, '/locations', '/locations'));
    matchingLocations$.next(new Set(['a']));
    await render();
    expect(query('[data-location-id="b"].filter-dim')).not.toBeNull();
    matchingLocations$.next(null);

    expect(query('.pin image')).not.toBeNull();
    component.setMarkerMode('icon');
    await render();
    expect(Array.from(fixture.nativeElement.querySelectorAll('.pin .pin-icon')).map((el: any) => el.getAttribute('href')))
      .toEqual(['assets/ui-icons.svg#star', getLocationPlaceholderIcon('building')]);
    component.setMarkerMode('image');
    locationsSvc.loadThumbnailForLocation.and.resolveTo(null);
    locations$.next([{ ...a }, b]);
    await render();
    expect(query('.pin image')).toBeNull();

    TestBed.inject(PlaceFilterService).patch({ type: 'building' });
    expect(component.placed.map(p => p.location.id)).toEqual(['b']);
    component.clearFilters();
    const layout = TestBed.inject(NavigationLayoutService);
    layout.setLayout('classic');
    try {
      component.searchTerm = 'port';
      component.filtersChanged();
      expect(component.placed.map(p => p.location.id)).toEqual(['a']);
      expect(component.roads).toEqual([]);
      expect(state$.value!.map.pins.length).toBe(3);
    } finally { layout.setLayout('shelf'); }
  });

  it('draws, edits, removes polygon areas and enforces read-only and external-change guards', async () => {
    const region = loc('a', 'The North', 'region');
    locations$.next([region]);
    setState(emptyWorldMap());
    await render();
    spyOn(component.canvasRef!.nativeElement, 'setPointerCapture').and.stub();
    spyOn(component.canvasRef!.nativeElement, 'releasePointerCapture').and.stub();

    await component.beginArea(region);
    component.view = { tx: 0, ty: 0, k: 1 };
    const rect = component.canvasRef!.nativeElement.getBoundingClientRect();
    for (const [x, y] of [[10, 10], [110, 10], [60, 100]]) {
      const ev = new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: rect.left + x, clientY: rect.top + y });
      component.onCanvasPointerDown(ev);
      await component.onCanvasPointerUp(ev);
    }
    await component.finishArea();
    await render();
    expect(state$.value!.map.pins).toEqual([]);
    expect(query('.location-area polygon')).not.toBeNull();
    await component.removeArea('a');
    expect(state$.value!.map.areas).toEqual([]);

    const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    const original = setLocationArea({ ...emptyWorldMap(), pins: [{ locationId: 'a', x: 50, y: 50 }] }, 'a', points, '#123456');
    setState(original);
    await render();
    await component.beginArea(region);
    component.view = { tx: 0, ty: 0, k: 2 };
    await render();
    query('.area-vertex')!.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 20, clientY: 30, bubbles: true }));
    component.onCanvasPointerMove(new PointerEvent('pointermove', { pointerId: 1, clientX: 60, clientY: 50 }));
    await component.onCanvasPointerUp(new PointerEvent('pointerup', { pointerId: 1 }));
    expect(component.areaPoints[0]).toEqual({ x: 20, y: 10 });
    component.insertAreaPoint(3);
    component.deleteAreaPoint();
    component.onAreaPointKeydown(1, new KeyboardEvent('keydown', { key: 'Delete' }));
    component.deleteAreaPoint();
    expect(component.areaPoints.length).toBe(3);

    worldMap.apply.and.resolveTo(false);
    await component.finishArea();
    expect(component.areaLocation).toBe(region);
    worldMap.apply.and.callFake(async (next: WorldMap) => { setState(next, { canUndo: true }); return true; });
    await component.finishArea();
    expect(state$.value!.map.areas![0].points.length).toBe(3);
    expect(state$.value!.map.pins).toEqual(original.pins);

    setState(original);
    await component.beginArea(region);
    setState(original, { readOnly: true });
    expect(component.insertAreaPoint(0)).toBeNull();
    setState({ ...original, notes: 'Changed externally' });
    worldMap.apply.calls.reset();
    await component.finishArea();
    expect(component.areaError).toContain('map changed');
    expect(worldMap.apply).not.toHaveBeenCalled();
  });

  it('shows the map picker only when there are several maps, and creates maps from the gear menu', async () => {
    const world = { id: 'world', name: 'World', map: emptyWorldMap() };
    setState(world.map, { activeMapId: 'world', maps: [world] });
    await render();
    expect(query('#active-map')).toBeNull();
    const create = Array.from(fixture.nativeElement.querySelectorAll('.map-options-panel button') as NodeListOf<HTMLButtonElement>).find(b => b.textContent!.includes('New map'))!;
    create.click();
    await render();
    expect(component.mapForm).toBe('create');
    component.mapForm = null;
    setState(world.map, { activeMapId: 'world', maps: [world, { id: 'city', name: 'City', map: emptyWorldMap() }] });
    await render();
    expect(Array.from(query('#active-map')!.querySelectorAll('option')).map(o => o.textContent)).toEqual(['World', 'City']);
  });

  it('opens linked destination maps and handles pin/area context menus and read-only rules', async () => {
    const a = { ...loc('a', 'Harbor', 'settlement'), destinationMapId: 'city' };
    locations$.next([a, loc('b', 'Castle', 'building')]);
    const map = setLocationArea(
      { ...emptyWorldMap(), pins: [{ locationId: 'a', x: 10, y: 20 }, { locationId: 'b', x: 100, y: 200 }], roads: [{ from: 'a', to: 'b' }] },
      'a', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 100 }],
    );
    const maps = [{ id: 'world', name: 'World map', map }, { id: 'city', name: 'City map', map: emptyWorldMap() }];
    setState(map, { readOnly: true, activeMapId: 'world', maps });
    await render();

    for (const sel of ['.pin', '.location-area polygon']) {
      query(sel)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await render();
      expect(worldMap.selectMap).toHaveBeenCalledWith('city');
      worldMap.selectMap.calls.reset();
    }
    component.drawerOpen = false;
    router.navigate.and.resolveTo(false);
    await component.openDestinationMap('city');
    expect(worldMap.selectMap).not.toHaveBeenCalled();
    router.navigate.and.resolveTo(true);
    await component.openDestinationMap('missing');
    expect(worldMap.selectMap).not.toHaveBeenCalled();

    query('.pin-icon')!.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await render();
    expect(menuItem('Reposition').disabled).toBeTrue();
    expect(menuItem('Open details').disabled).toBeFalse();
    menuItem('Open City map').click();
    await render();
    expect(worldMap.selectMap).toHaveBeenCalledWith('city');

    setState(map, { readOnly: false, activeMapId: 'world', maps });
    await render();
    query('.pin-icon')!.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await render();
    menuItem('Draw road').click();
    await render();
    expect(component.roadMode).toBeTrue();

    query('.pin-icon')!.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await render();
    menuItem('Remove pin, keep area').click();
    await render();
    expect(state$.value!.map.pins.map(p => p.locationId)).toEqual(['b']);
    expect(state$.value!.map.areas!.length).toBe(1);

    const pin = query('.pin')!;
    pin.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    await render();
    expect(document.activeElement).toBe(menuItem('Open details'));
    menuItem('Open details').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    await render();
    expect(document.activeElement).toBe(pin);
  });

  it('handles background display/upload/errors, zoom/pan clamping, wheel anchor, and dense label suppression', async () => {
    const pin = { locationId: 'a', x: 10, y: 20 };
    locations$.next([loc('a', 'Harbor'), loc('b', 'Nearby'), loc('c', 'Far away')]);
    setState({ ...emptyWorldMap(), background, pins: [pin] });
    await render();
    expect(query('.map-background')!.getAttribute('opacity')).toBe('0.75');
    expect(query('.grid')).toBeNull();
    await component.toggleBackground();
    await render();
    expect(query('.grid')).not.toBeNull();
    await component.setBackgroundOpacity('0.4');
    expect(state$.value!.map.background!.opacity).toBe(0.4);

    worldMap.importBackground.and.resolveTo(true);
    const svgInput = { files: [new File(['<svg/>'], 'Coast.svg')], value: 'Coast.svg' };
    await component.uploadBackground({ target: svgInput } as unknown as Event);
    expect(svgInput.value).toBe('');
    expect(worldMap.importBackground).toHaveBeenCalledWith('<svg/>', 'Coast.svg');
    worldMap.importBackground.and.rejectWith(new Error('Invalid SVG'));
    await component.uploadBackground({ target: { files: [new File(['bad'], 'Bad.svg')], value: 'Bad.svg' } } as unknown as Event);
    expect(TestBed.inject(NotificationService).showError).toHaveBeenCalledWith(jasmine.stringContaining('Invalid SVG'));
    worldMap.backgroundImage.and.rejectWith(new Error('ENOENT'));
    setState({ ...emptyWorldMap(), background: { ...background, file: 'assets/maps/missing.svg' }, pins: [pin] });
    await render();
    expect(component.backgroundError).toContain('ENOENT');

    let width = 800;
    spyOn(component.canvasRef!.nativeElement, 'getBoundingClientRect').and.callFake(() => ({ left: 0, top: 0, width, height: 600 } as DOMRect));
    const bg = { ...background, x: -350, y: 120, width: 1000, height: 500 };
    setState({ ...emptyWorldMap(), background: bg, pins: [pin] });
    component.fitMap();
    const fit = component.view.k;
    component.zoomBy(1e10); expect(component.view.k).toBeCloseTo(fit * 64, 8);
    component.zoomBy(1e-20); expect(component.view.k).toBeCloseTo(fit * 0.8, 8);
    const before = component.toWorld(120, 240);
    component.onWheel(new WheelEvent('wheel', { clientX: 120, clientY: 240, deltaY: -150, cancelable: true }));
    expect(component.toWorld(120, 240).x).toBeCloseTo(before.x, 8);

    component.onCanvasPointerDown({ button: 0, pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent);
    component.onCanvasPointerMove({ pointerId: 1, clientX: 1e9, clientY: 1e9 } as PointerEvent);
    await component.onCanvasPointerUp({ pointerId: 1, clientX: 1e9, clientY: 1e9 } as PointerEvent);
    expect(bg.x * component.view.k + component.view.tx).toBeCloseTo(800 - Math.min(bg.width * component.view.k, 800) / 2, 6);
    width = 1600;
    component.rebuild();
    expect(component.view.k).toBeGreaterThanOrEqual(component.zoomLimits().min);

    setState({ ...emptyWorldMap(), pins: [{ locationId: 'a', x: 0, y: 0 }, { locationId: 'b', x: 5, y: 0 }, { locationId: 'c', x: 300, y: 0 }] });
    await render();
    component.view = { tx: 0, ty: 0, k: 1 };
    expect([...component.visiblePinLabels.keys()]).toEqual(['a', 'c']);
    component.view.k = 0.2;
    expect(component.visiblePinLabels.size).toBe(0);
  });

  it('supports quick-add, alias deduplication, automatic types, removal preview, and read-only guards', async () => {
    const ashford = { ...loc('a', 'Ashford', 'settlement'), aliases: ['Old Port'] };
    const light = loc('light', 'Lighthouse', 'building');
    const cove = loc('c', 'Cove', 'settlement');
    locations$.next([ashford, light, cove]);
    setState({
      ...emptyWorldMap(), membership: { types: ['settlement'], include: ['light'], exclude: [] },
      pins: [{ locationId: 'light', x: 200, y: 50 }],
    });
    await render();
    component.view = { tx: 0, ty: 0, k: 1 };

    mouse('dblclick', 40, 30);
    await render();
    component.toggleQuickAddType('settlement');
    component.quickAddSearch = 'cov';
    await component.quickAddLocation(component.quickAddCandidates[0]);
    expect(state$.value!.map.pins).toContain(jasmine.objectContaining({ locationId: 'c', x: 40, y: 30 }));

    const createLocation = stubCreate(loc('new', 'Grey Harbor', 'settlement'));
    component.openQuickAdd('create', { x: 1, y: 2 });
    component.quickAddSearch = '  oLd PoRt  ';
    await component.submitQuickAdd();
    expect(createLocation).not.toHaveBeenCalled();
    expect(state$.value!.map.pins).toContain(jasmine.objectContaining({ locationId: 'a', x: 1, y: 2 }));

    component.openQuickAdd('add', { x: 9, y: 9 });
    component.quickAddSearch = 'old port';
    await component.submitQuickAdd();
    expect(component.quickAddError).toBe('Ashford is already on this map.');

    component.openQuickAdd('add', { x: 12, y: 34 });
    component.quickAddSearch = '  Grey Harbor ';
    component.toggleQuickAddType('settlement');
    await component.submitQuickAdd();
    expect(createLocation).toHaveBeenCalledWith({ name: 'Grey Harbor', type: 'settlement', books: [], content: '' });

    setState(setLocationArea(state$.value!.map, 'a', [{ x: -100, y: -50 }, { x: 100, y: -50 }, { x: 0, y: 100 }]));
    await render();
    component.openMembership();
    component.openNewLocation();
    component.newLocationName = 'old port';
    await render();
    expect(component.newLocationDuplicate).toBe(ashford);
    component.setMember('light', false);
    component.setMember('a', false);
    await render();
    expect(query('.selection-preview')!.textContent).toContain('2 positions and 1 area will be removed');
    component.toggleMembershipType('building');
    await component.beginPlacement(light);
    expect(component.membershipError).toContain('Apply');
    component.membershipOpen = false;

    setState({
      ...emptyWorldMap(), membership: { types: ['settlement'], include: ['light'], exclude: [] },
      pins: [{ locationId: 'a', x: 0, y: 0 }, { locationId: 'light', x: 200, y: 50 }],
      roads: [{ from: 'a', to: 'light', label: 'Cliff road' }],
    });
    locations$.next([{ ...ashford, type: 'district' }, light, cove]);
    await render();
    expect(component.placed.map(p => p.location.id)).toEqual(['light']);
    component.openMembership();
    component.setMember('c', true);
    await component.saveMembership();
    locations$.next([ashford, light, cove]);
    await render();
    expect(component.roads.map(r => r.label)).toEqual(['Cliff road']);

    setState(emptyWorldMap(), { readOnly: true });
    await render();
    expect(query('[data-testid="read-only-banner"]')).not.toBeNull();
    expect((query('.new-location-btn') as HTMLButtonElement).disabled).toBeTrue();
  });

  describe('on a drawn map', () => {
    const drawn = { file: 'assets/maps/isle.inkmap.json', name: 'isle.inkmap.json', x: -100, y: -50, width: 200, height: 100, opacity: 1, visible: true };
    const port = loc('port', 'Port', 'settlement'), hamlet = loc('hamlet', 'Hamlet', 'settlement'), realm = loc('realm', 'Realm', 'country');
    const academy = { ...loc('academy', 'The Old School', 'building'), aliases: ['Academia'] };
    const inn = loc('inn', 'Lonely Inn', 'building');
    const show = (name: string) => { component.showView(component.ink!.data.views.find(view => view.name === name)!, false); return render(); };
    beforeEach(async () => {
      fixture.nativeElement.style.cssText = 'display:block;width:1200px;height:800px';
      document.body.appendChild(fixture.nativeElement);
      localStorage.removeItem('ensemble:known-places:/vault:world');
      localStorage.removeItem('ensemble:ink-map-layers');
      worldMap.drawnMap.and.resolveTo(new InkMap(parseInkMap(JSON.stringify(INK_MAP_FIXTURE))));
      locations$.next([port, hamlet, realm, academy, inn]);
      setState({ ...emptyWorldMap(), background: drawn });
      await render();
    });
    afterEach(() => fixture.nativeElement.remove());

    it('draws on a canvas and places the locations it knows by name in one edit', async () => {
      expect(query('app-ink-map canvas')).not.toBeNull();
      expect(query('.map-canvas image')).toBeNull();
      expect(query('.known-places')?.textContent).toContain('4 of your locations');
      (query('.known-places .btn') as HTMLButtonElement).click();
      await render();
      expect(worldMap.apply).toHaveBeenCalledTimes(1);
      expect(state$.value!.map.pins).toEqual([
        { locationId: 'port', x: 0, y: 0 }, { locationId: 'hamlet', x: 10, y: 10 }, { locationId: 'realm', x: 0, y: -15 }, { locationId: 'academy', x: 1, y: 0 },
      ]);
      expect(query('.known-places')).toBeNull();
    });

    it('remembers that the offer was dismissed, and keeps it in Map options', async () => {
      (query('.known-places .icon-btn') as HTMLButtonElement).click();
      await render();
      expect(query('.known-places')).toBeNull();
      expect(component.knownPlaces.length).toBe(4);
    });

    it('shows pins where the drawing has room for them, and always the selected one', async () => {
      await component.placeKnownPlaces();
      await show('Isle');
      expect([...component.pinLooks].filter(([, look]) => !look.hidden).map(([id]) => id).sort()).toEqual(['hamlet', 'port', 'realm']);
      expect(component.pinLooks.get('realm')!.text).toBeDefined();
      expect(component.inkScene.pinned).toEqual(new Set(['port', 'hamlet', 'academia']));
      expect(component.inkScene).toBe(component.inkScene);
      await show('Port');
      expect(component.currentInkView).toBe('Port');
      expect(['port', 'academy', 'realm'].map(id => component.pinLooks.get(id)!.hidden)).toEqual([true, false, true]);
      expect(component.pinLooks.get('academy')!.glyph).toEqual(['M-5 0V-20H5V0Z', 'M-5 -10H5']);
      (TestBed.inject(ActivatedRoute).snapshot as any).paramMap = convertToParamMap({ id: 'port' });
      expect(component.pinLooks.get('port')!.hidden).toBeFalse();
    });

    it('zooms much closer than an image, stores fine positions and steps by pixels', async () => {
      for (let i = 0; i < 40; i++) component.zoomBy(1.8);
      expect(component.view.k).toBe(INK_MAX_ZOOM);
      setState({ ...emptyWorldMap(), background: drawn, pins: [{ locationId: 'inn', x: 1.2345, y: 2 }] });
      component.view = { k: 1000, tx: 0, ty: 0 };
      await component.onPinKeydown(component.placed[0], new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      await render();
      expect(state$.value!.map.pins[0].x).toBeCloseTo(1.2445, 4);
    });

    it('goes to the plan of a city on double click instead of changing maps', async () => {
      await component.placeKnownPlaces();
      await show('Isle');
      const showView = spyOn(component, 'showView');
      await component.onLocationDoubleClick(port, new MouseEvent('dblclick'));
      expect(showView).toHaveBeenCalledOnceWith(jasmine.objectContaining({ name: 'Port' }));
    });

    it('reports a drawn map that cannot be read', async () => {
      worldMap.drawnMap.and.rejectWith(new Error('This drawn map has an invalid "coast".'));
      setState({ ...emptyWorldMap(), background: { ...drawn, file: 'assets/maps/other.inkmap.json' } });
      await render();
      expect(component.backgroundVisible).toBeFalse();
      expect(component.backgroundError).toContain('coast');
    });
  });

  it('drags pins, draws/deletes roads, and commits road labels on switch, delete and Backspace', async () => {
    locations$.next([loc('a', 'A'), loc('b', 'B'), loc('c', 'C')]);
    setState({
      pins: [{ locationId: 'a', x: 0, y: 0 }, { locationId: 'b', x: 100, y: 0 }, { locationId: 'c', x: 200, y: 0 }],
      roads: [{ from: 'a', to: 'b', label: 'Old label' }], notes: '',
    });
    await render();

    component.onPinPointerDown(component.placed[0], { button: 0, pointerId: 1, clientX: 10, clientY: 10, stopPropagation() {} } as any);
    await component.onCanvasPointerUp({ pointerId: 1, clientX: 11, clientY: 10 } as any);
    expect(router.navigate).toHaveBeenCalledWith(['/location', 'a'], { queryParams: { map: 'world' }, queryParamsHandling: 'merge' });

    component.view = { tx: 0, ty: 0, k: 2 };
    component.onPinPointerDown(component.placed[0], { button: 0, pointerId: 1, clientX: 0, clientY: 0, stopPropagation() {} } as any);
    component.onCanvasPointerMove({ pointerId: 1, clientX: 40, clientY: -20 } as any);
    await component.onCanvasPointerUp({ pointerId: 1, clientX: 40, clientY: -20 } as any);
    expect(state$.value!.map.pins[0]).toEqual({ locationId: 'a', x: 20, y: -10 });

    component.roadMode = true;
    await component.activatePin(component.placed[1]);
    await component.activatePin(component.placed[2]);
    component.roadMode = false;
    await render();

    component.selectRoad(component.roads[0]);
    component.roadLabelDraft = 'Cliff path';
    component.selectRoad(component.roads[1]);
    expect(state$.value!.map.roads[0].label).toBe('Cliff path');

    worldMap.apply.calls.reset();
    component.selectRoad(component.roads[0]);
    component.roadLabelDraft = '  Cliff path  ';
    component.onCanvasPointerDown({ button: 0, pointerId: 1 } as PointerEvent);
    await component.saveRoadLabel();
    expect(worldMap.apply).not.toHaveBeenCalled();

    component.selectRoad(component.roads[0]);
    component.roadLabelDraft = 'Final label';
    await component.deleteSelectedRoad();
    expect(worldMap.apply).toHaveBeenCalledTimes(2);
    expect((worldMap.apply.calls.argsFor(0)[0] as WorldMap).roads[0].label).toBe('Final label');
    expect((worldMap.apply.calls.argsFor(1)[0] as WorldMap).roads).toEqual([{ from: 'b', to: 'c' }]);

    await render();
    query('.road')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await render();
    expect(state$.value!.map.roads).toEqual([]);
  });
});

describe('WorldMapComponent persistence and history', () => {
  let fixture: ComponentFixture<WorldMapComponent>;
  let component: WorldMapComponent;
  let service: WorldMapService;
  let electron: jasmine.SpyObj<ElectronService>;
  let disk: string;

  beforeEach(async () => {
    (WorldMapComponent as any).views.clear();
    const locations$ = new BehaviorSubject([loc('a', 'A', 'country'), loc('b', 'B', 'settlement'), loc('c', 'C', 'building')]);
    disk = serializeWorldMap({ pins: [{ locationId: 'a', x: 0, y: 0 }, { locationId: 'b', x: 100, y: 0 }], roads: [{ from: 'a', to: 'b', label: 'Old label' }], notes: '' });
    electron = jasmine.createSpyObj('ElectronService', ['fileExists', 'readFile', 'writeFileAtomic', 'isWritable']);
    electron.fileExists.and.resolveTo(true);
    electron.isWritable.and.resolveTo(true);
    electron.readFile.and.callFake(async () => ({ success: true, content: disk }));
    electron.writeFileAtomic.and.callFake(async (_p: string, content: string) => { disk = content; return { success: true }; });
    TestBed.configureTestingModule({
      imports: [WorldMapComponent],
      providers: baseProviders(locations$, [
        WorldMapService,
        { provide: ScopeFilterMatchesService, useValue: { locations$: of(null) } },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({ map: 'world' }), routeConfig: { path: 'locations' } } } },
        { provide: ElectronService, useValue: electron },
        { provide: FileWatcherService, useValue: { fileChanges$: new Subject() } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.resolveTo(true), events: new Subject() } },
      ]),
    });
    service = TestBed.inject(WorldMapService);
    await service.load();
    fixture = TestBed.createComponent(WorldMapComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('creates, renames, duplicates, deletes and switches maps with per-map view state and Undo', async () => {
    const original = service.snapshot!.map;
    component.view = { tx: 100, ty: 200, k: 0.8 };
    component.searchTerm = 'A';
    component.filtersChanged();

    component.openMapForm('create');
    component.mapNameDraft = 'Continental';
    component.toggleNewMapType('country');
    await component.saveMapName();
    const createdId = component.activeMapId;
    expect(service.snapshot!.map.membership).toEqual({ types: ['country'], include: [], exclude: [] });

    component.openMapForm('rename');
    component.mapNameDraft = 'The Capital';
    await component.saveMapName();
    expect(parseWorldMaps(disk).collection.maps[1].name).toBe('The Capital');

    component.view = { tx: 300, ty: 400, k: 2 };
    component.roadMode = true;
    await component.switchMap('world');
    expect(service.snapshot!.map).toEqual(original);
    expect(component.view).toEqual({ tx: 100, ty: 200, k: 0.8 });
    expect(component.roadMode).toBeFalse();
    await component.switchMap(createdId);
    expect(component.view).toEqual({ tx: 300, ty: 400, k: 2 });

    component.openDeleteMap();
    await component.deleteActiveMap();
    expect(component.maps.length).toBe(1);
    await component.undo();
    expect(component.activeMapId).toBe(createdId);

    await component.switchMap('world');
    await component.duplicateActiveMap();
    expect(component.activeMapName).toBe('World map copy');
    await component.undo();
    expect(component.activeMapName).toBe('World map');
  });

  it('persists membership edits, pin deletion, road label dismissal and write errors with single-step Undo', async () => {
    component.openMembership();
    component.setMember('a', false);
    component.setMember('c', true);
    electron.writeFileAtomic.and.resolveTo({ success: false, error: 'Disk full' });
    await component.saveMembership();
    expect(component.membershipOpen).toBeTrue();
    expect(component.membershipError).toContain('Disk full');

    electron.writeFileAtomic.and.callFake(async (_p: string, content: string) => { disk = content; return { success: true }; });
    await component.saveMembership();
    expect(service.snapshot!.map.pins).toEqual([{ locationId: 'b', x: 100, y: 0 }]);
    await component.undo();
    expect(service.snapshot!.map.roads.length).toBe(1);

    const original: WorldMap = {
      pins: [{ locationId: 'a', x: 0, y: 0 }, { locationId: 'b', x: 100, y: 0 }, { locationId: 'c', x: 200, y: 0 }],
      roads: [{ from: 'a', to: 'b', label: 'Old label' }, { from: 'b', to: 'c' }], notes: 'Keep notes',
    };
    disk = serializeWorldMap(original);
    await service.load(true);
    fixture.detectChanges();
    electron.writeFileAtomic.calls.reset();

    const pin: SVGElement = fixture.nativeElement.querySelector('.pin[data-location-id="c"]');
    pin.focus();
    pin.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    await fixture.whenStable();
    expect(electron.writeFileAtomic).toHaveBeenCalledTimes(1);
    expect(parseWorldMap(disk).map.pins.length).toBe(2);
    await component.undo();
    expect(parseWorldMap(disk).map).toEqual(original);

    electron.writeFileAtomic.calls.reset();
    component.selectRoad(component.roads[0]);
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('.field input');
    input.value = 'Cliff path, 2 days';
    input.dispatchEvent(new Event('input'));
    component.onCanvasPointerDown({ button: 0, pointerId: 1 } as PointerEvent);
    input.dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
    expect(electron.writeFileAtomic).toHaveBeenCalledOnceWith('/vault/world-map.md', jasmine.any(String));
    expect(parseWorldMap(disk).map.roads[0].label).toBe('Cliff path, 2 days');
    await component.undo();
    expect(parseWorldMap(disk).map.roads[0].label).toBe('Old label');
  });
});

describe('WorldMapComponent navigation guard and history', () => {
  const setupRoute = (worldMapValue: any, extraProviders: any[] = [], template = '<svg #canvas>@if (backgroundVisible) { <image [attr.href]="backgroundUrl" /> }</svg>') => {
    TestBed.configureTestingModule({
      providers: baseProviders(new BehaviorSubject<Location[]>([]), [
        provideRouter(['locations', 'location/:id', 'location', 'world-map'].map(path => ({
          path, component: WorldMapComponent, data: { mapCanvas: true },
          canDeactivate: [locationEditorGuard], runGuardsAndResolvers: 'paramsOrQueryParamsChange' as const,
        }))),
        { provide: RouteReuseStrategy, useClass: MapRouteReuseStrategy },
        { provide: WorldMapService, useValue: worldMapValue },
        ...extraProviders,
      ]),
    });
    TestBed.overrideComponent(WorldMapComponent, { set: { template, imports: [] } });
  };

  it('reuses canvas/background across routes, keeps book query, and guards unsaved sidebar edits', async () => {
    const backgroundImage = jasmine.createSpy('backgroundImage').and.resolveTo('data:image/svg+xml,<svg/>');
    const load = jasmine.createSpy('load').and.resolveTo();
    const map = { ...emptyWorldMap(), background: { file: 'assets/maps/coast.svg', name: 'Coast', x: 0, y: 0, width: 1000, height: 500, opacity: 1, visible: true } };
    setupRoute({ state$: new BehaviorSubject<WorldMapState>({ map, readOnly: false, error: null, canUndo: false, canRedo: false }), load, backgroundImage });
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    const component = await harness.navigateByUrl('/locations?book=b1', WorldMapComponent);
    await harness.fixture.whenStable();
    harness.detectChanges();
    const canvas = harness.routeNativeElement!.querySelector('svg');
    const image = canvas!.querySelector('image');
    expect(image).not.toBeNull();

    for (const url of ['/location/region?book=b1', '/locations?book=b1', '/world-map']) {
      const current = await harness.navigateByUrl(url, WorldMapComponent);
      harness.detectChanges();
      expect(current).toBe(component);
      expect(harness.routeNativeElement!.querySelector('svg')).toBe(canvas);
      expect(canvas!.querySelector('image')).toBe(image);
    }
    expect(load).toHaveBeenCalledTimes(1);
    expect(backgroundImage).toHaveBeenCalledTimes(1);

    await harness.navigateByUrl('/locations?book=b1', WorldMapComponent);
    await component.openLocation(loc('a', 'Town'));
    expect(router.url).toContain('book=b1');
    const leave = jasmine.createSpy('canLeave').and.resolveTo(false);
    component.details = { canLeave: leave } as any;
    await component.setBookFilter('b2');
    expect(router.url).toContain('book=b1');
    await component.openLocation(loc('b', 'Castle'));
    expect(router.url).toContain('/location/a');
    leave.and.resolveTo(true);
    await component.openLocation(loc('b', 'Castle'));
    expect(router.url).toContain('/location/b');
    expect((await harness.navigateByUrl('/locations', WorldMapComponent)).drawerOpen).toBeFalse();
  });

  it('restores maps and location details on Back and Forward without adding extra history', async () => {
    const maps = ['world', 'city', 'district'].map(id => ({ id, name: id, map: emptyWorldMap() }));
    const state$ = new BehaviorSubject<WorldMapState>({ map: maps[0].map, maps, activeMapId: 'world', readOnly: true, error: null, canUndo: false, canRedo: false });
    const selectMap = jasmine.createSpy('selectMap').and.callFake((id: string) => {
      const entry = maps.find(m => m.id === id);
      if (!entry) return false;
      state$.next({ ...state$.value, map: entry.map, activeMapId: id });
      return true;
    });
    setupRoute({ state$, selectMap, load: async () => {} }, [provideLocationMocks()], '<svg #canvas></svg>');
    const router = TestBed.inject(Router);
    router.setUpLocationChangeListener();
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/locations', WorldMapComponent);
    await harness.fixture.whenStable();
    const history = TestBed.inject(BrowserLocation);

    await component.openLocation(loc('harbor', 'Harbor'));
    await component.openDestinationMap('city');
    await component.switchMap('district');
    const move = async (dir: 'back' | 'forward') => {
      const done = firstValueFrom(router.events.pipe(filter(e => e instanceof NavigationEnd)));
      history[dir]();
      await done;
      await harness.fixture.whenStable();
    };
    await move('back'); expect(component.activeMapId).toBe('city'); expect(component.drawerOpen).toBeFalse();
    await move('back'); expect(router.url).toBe('/location/harbor?map=world'); expect(component.drawerOpen).toBeTrue();
    await move('back'); expect(router.url).toBe('/locations?map=world');
    await move('forward'); await move('forward'); expect(component.activeMapId).toBe('city');
    await move('forward'); expect(component.activeMapId).toBe('district');
    expect(harness.routeDebugElement!.componentInstance).toBe(component);
  });
});
