import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { Character } from '../../core/interfaces/character.interface';
import { Project } from '../../core/interfaces/project.interface';
import { CharacterService } from '../../core/services/character.service';
import { ColorPaletteService } from '../../core/services/color-palette.service';
import { HierarchyService, HierarchyState } from '../../core/services/hierarchy.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { HierarchyData, NamedHierarchy } from '../../core/utils/hierarchy.utils';
import { HierarchiesComponent } from './hierarchies.component';

function lore(id: string, name: string, tags = ['ceos']): Character {
  return {
    id, name, lore: true, category: '', tags, books: [], prompts: [], content: '**A keeper** of the old laws.',
    created: new Date(), modified: new Date(), relativePath: id, filePath: id,
  };
}

function pantheon(): HierarchyData {
  return {
    membership: { collections: ['lore'], tags: ['ceos'], categories: [], books: [], include: [], exclude: [] },
    tiers: [{ id: 'origin', name: 'Primordials' }, { id: 'younger', name: 'Younger gods' }],
    nodes: [
      { characterId: 'aether', tierId: 'origin', order: 0, color: '#ab492a' },
      { characterId: 'meridian', tierId: 'younger', order: 0, role: 'Morning star' },
      { characterId: 'gale', tierId: 'younger', order: 1 },
      { characterId: 'flint', tierId: 'younger', order: 2 },
    ],
    links: [
      { id: 'parent', from: 'aether', to: 'meridian', kind: 'hierarchy', label: 'created' },
      { id: 'lateral', from: 'meridian', to: 'gale', kind: 'lateral', label: 'allies' },
    ],
    notes: '',
  };
}

describe('HierarchiesComponent', () => {
  let fixture: ComponentFixture<HierarchiesComponent>;
  let states: BehaviorSubject<HierarchyState | null>;
  let characters: BehaviorSubject<Character[]>;
  let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let service: jasmine.SpyObj<HierarchyService>;
  let characterService: jasmine.SpyObj<CharacterService>;
  let router: jasmine.SpyObj<Router>;

  function publish(active: NamedHierarchy | null, flags: Partial<HierarchyState> = {}): void {
    states.next({
      hierarchies: active ? [active] : [],
      activeHierarchy: active,
      activeHierarchyId: active?.id ?? null,
      readOnly: false,
      error: null,
      canUndo: false,
      canRedo: false,
      ...flags,
    });
  }

  function render(hierarchy: HierarchyData | null = pantheon()): void {
    publish(hierarchy ? { id: 'pantheon', name: 'The Elder Pantheon', hierarchy } : null);
    fixture = TestBed.createComponent(HierarchiesComponent);
    fixture.detectChanges();
  }

  function query<T extends Element = HTMLElement>(selector: string): T | null {
    return (fixture.nativeElement as HTMLElement).querySelector<T>(selector);
  }

  function click(element: Element | null): void {
    expect(element).withContext('click target').not.toBeNull();
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
  }

  function button(label: string, scope = 'button'): HTMLButtonElement | null {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(scope))
      .find(element => element.textContent?.trim() === label || element.getAttribute('aria-label') === label) ?? null;
  }

  function card(id: string): SVGElement | null {
    return query<SVGElement>(`[data-character-id="${id}"]`);
  }

  function openChild(id = 'aether'): void {
    click(card(id));
    click(button('+ Create child from this card'));
  }

  function enter(input: HTMLInputElement | null, value: string): void {
    expect(input).withContext('input target').not.toBeNull();
    if (!input) return;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
  }

  async function settle(): Promise<void> {
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    states = new BehaviorSubject<HierarchyState | null>(null);
    characters = new BehaviorSubject([
      lore('aether', 'Aether'), lore('meridian', 'Meridian'), lore('gale', 'Gale'),
      lore('flint', 'Flint'), lore('dawn', 'Dawn'), lore('rose', 'Rose', ['other']),
    ]);
    queryParams = new BehaviorSubject(convertToParamMap({}));
    service = jasmine.createSpyObj<HierarchyService>(
      'HierarchyService',
      ['load', 'selectHierarchy', 'apply', 'createHierarchy', 'renameHierarchy', 'duplicateHierarchy', 'deleteHierarchy', 'undo', 'redo'],
      { state$: states.asObservable(), lastError: null },
    );
    service.load.and.resolveTo();
    service.apply.and.callFake(async hierarchy => {
      const active = states.value?.activeHierarchy;
      if (!active) return false;
      publish({ ...active, hierarchy }, { canUndo: true });
      return true;
    });
    service.undo.and.resolveTo(true);
    service.redo.and.resolveTo(true);
    characterService = jasmine.createSpyObj<CharacterService>(
      'CharacterService', ['getReferenceCharacters', 'getCachedThumbnail', 'loadThumbnailsForCharacters', 'createCharacter'],
    );
    characterService.getReferenceCharacters.and.returnValue(characters.asObservable());
    characterService.getCachedThumbnail.and.returnValue(null);
    characterService.loadThumbnailsForCharacters.and.resolveTo();
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    const project: Project = {
      path: '/project',
      metadata: {
        projectName: 'The World', version: '1',
        tags: [{ id: 'ceos', name: 'Ceos', color: '#b25d19' }],
        categories: [{ id: 'citizen', name: 'Citizen', color: '#827088' }],
        books: [],
        settings: { defaultCategory: 'citizen' },
      },
    };
    await TestBed.configureTestingModule({
      imports: [HierarchiesComponent],
      providers: [
        { provide: HierarchyService, useValue: service },
        { provide: CharacterService, useValue: characterService },
        { provide: ProjectService, useValue: { currentProject$: of(project) } },
        { provide: ColorPaletteService, useValue: { getAllColors: () => ['#176daa', '#ab492a'], palette$: of(null) } },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: { queryParamMap: queryParams.asObservable() } },
      ],
    }).compileComponents();
  });

  it('renders the welcome state and starts a Lore hierarchy with the selected tag', async () => {
    service.createHierarchy.and.resolveTo({ id: 'ceos', name: 'Ceos', hierarchy: pantheon() });
    render(null);
    expect(query('.welcome h2')?.textContent).toBe('Build a hierarchy');
    expect(query('.canvas')).toBeNull();
    click(button('New hierarchy'));
    await settle();
    enter(query<HTMLInputElement>('input[name="hierarchy-name"]'), 'Ceos');
    const charactersChip = button('Characters');
    if (charactersChip?.getAttribute('aria-pressed') === 'true') click(charactersChip);
    const loreChip = button('Lore');
    if (loreChip?.getAttribute('aria-pressed') === 'false') click(loreChip);
    click(button('Ceos'));
    query('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(service.createHierarchy).toHaveBeenCalledWith('Ceos', {
      membership: { collections: ['lore'], tags: ['ceos'], categories: [], books: [], include: [], exclude: [] },
    });
    expect(service.selectHierarchy).toHaveBeenCalledWith('ceos');
  });

  it('shows a load error and disables editing', () => {
    render(null);
    publish(null, { readOnly: true, error: 'Invalid hierarchy YAML' });
    fixture.detectChanges();
    expect(query('[role="alert"]')?.textContent).toContain('Invalid hierarchy YAML');
    expect(button('New hierarchy')?.disabled).toBeTrue();
  });

  it('renders tiers and cards using the inherited border color', () => {
    render();
    expect(query('.page-header .header-left .header-hierarchy-controls')).not.toBeNull();
    expect(query('.page-header .header-toolbar .hierarchy-toolbar')).not.toBeNull();
    expect(query('.tier-band')?.textContent).toContain('Primordials');
    expect(card('meridian')?.textContent).toContain('Morning star');
    expect(card('meridian')?.querySelector('.card-surface')?.getAttribute('stroke')).toBe('#ab492a');
    click(card('meridian'));
    expect(query('.color-status')?.textContent).toContain('Inherited from Aether');
    expect(query('.description')?.textContent).toBe('A keeper of the old laws.');
  });

  it('creates a child from an existing figure in the next tier and inherits the progenitor color', async () => {
    render();
    openChild();
    const candidates = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.candidate'));
    expect(candidates.map(candidate => candidate.querySelector('span:not(.portrait)')?.textContent)).toEqual(['Dawn', 'Rose']);
    enter(query<HTMLInputElement>('input[placeholder="Optional"]'), 'Dawn keeper');
    enter(query<HTMLInputElement>('input[placeholder="e.g. created"]'), 'brought forth');
    click(candidates[0]);
    await settle();
    const hierarchy = service.apply.calls.mostRecent().args[0];
    expect(hierarchy.nodes).toContain(jasmine.objectContaining({ characterId: 'dawn', tierId: 'younger', role: 'Dawn keeper' }));
    expect(hierarchy.links).toContain(jasmine.objectContaining({ from: 'aether', to: 'dawn', kind: 'hierarchy', label: 'brought forth' }));
    expect(card('dawn')?.querySelector('.card-surface')?.getAttribute('stroke')).toBe('#ab492a');
  });

  it('creates a new Lore figure with the membership tags and adds a tier below the progenitor', async () => {
    characterService.createCharacter.and.callFake(async () => {
      const starling = lore('starling', 'Starling');
      characters.next([...characters.value, starling]);
      return starling;
    });
    render();
    openChild('meridian');
    enter(query<HTMLInputElement>('.modal-form input[type="search"]'), 'Starling');
    click(button('Create “Starling”'));
    await settle();
    expect(characterService.createCharacter).toHaveBeenCalledOnceWith({
      name: 'Starling', lore: true, category: '', tags: ['ceos'], books: [], content: '',
    });
    const hierarchy = service.apply.calls.mostRecent().args[0];
    expect(hierarchy.tiers.length).toBe(3);
    expect(hierarchy.nodes).toContain(jasmine.objectContaining({ characterId: 'starling', tierId: hierarchy.tiers[2].id }));
    expect(hierarchy.links).toContain(jasmine.objectContaining({ from: 'meridian', to: 'starling', kind: 'hierarchy' }));
  });

  it('edits the role and own color, then restores inheritance', async () => {
    render();
    click(card('meridian'));
    const roleInput = query<HTMLInputElement>('.inspector input:not([type])');
    enter(roleInput, 'Keeper of Dawn');
    roleInput?.dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(card('meridian')?.textContent).toContain('Keeper of Dawn');
    click(button('Use color #176daa'));
    await settle();
    expect(card('meridian')?.querySelector('.card-surface')?.getAttribute('stroke')).toBe('#176daa');
    expect(query('.color-status')?.textContent).toContain('Own color');
    click(button('Inherit from progenitor'));
    await settle();
    expect(card('meridian')?.querySelector('.card-surface')?.getAttribute('stroke')).toBe('#ab492a');
  });

  it('toggles lateral links without writing hierarchy data', () => {
    render();
    expect(query('[data-link-kind="lateral"]')).not.toBeNull();
    click(button('Lateral links'));
    expect(query('[data-link-kind="lateral"]')).toBeNull();
    expect(query('[data-link-kind="hierarchy"]')).not.toBeNull();
    click(button('Lateral links'));
    expect(query('[data-link-kind="lateral"]')).not.toBeNull();
    expect(service.apply).not.toHaveBeenCalled();
  });

  it('opens the character on double-click before showing the inspector', () => {
    render();
    const element = card('meridian');
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    element?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    fixture.detectChanges();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/character', 'meridian']);
    expect(query('.inspector')).toBeNull();
  });

  it('highlights lineage and lateral neighbors and clears selection with Escape', () => {
    render();
    click(card('meridian'));
    expect(card('meridian')?.getAttribute('data-lineage')).toBe('focus');
    expect(card('aether')?.getAttribute('data-lineage')).toBe('ancestor');
    expect(card('gale')?.getAttribute('data-lineage')).toBe('lateral');
    expect(card('flint')?.parentElement?.classList.contains('dimmed')).toBeTrue();
    expect(query('[data-link-id="parent"]')?.classList.contains('related')).toBeTrue();
    expect(query('[data-link-id="lateral"]')?.classList.contains('related')).toBeTrue();
    click(card('aether'));
    expect(card('meridian')?.getAttribute('data-lineage')).toBe('descendant');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(query('.inspector')).toBeNull();
    expect(card('flint')?.parentElement?.classList.contains('dimmed')).toBeFalse();
  });

  it('connects a card from the inspector and opens the new link', async () => {
    render();
    click(card('aether'));
    click(button('Link lateral…'));
    expect(query('.connect-banner')?.textContent).toContain('Click a target card');
    click(card('flint'));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(
      jasmine.objectContaining({ from: 'aether', to: 'flint', kind: 'lateral' }),
    );
    expect(query('[aria-label="Link inspector"]')?.textContent).toContain('Aether');
    expect(query('.connect-banner')).toBeNull();
  });

  it('handles hierarchy selection from a deep link', () => {
    queryParams.next(convertToParamMap({ id: 'second' }));
    render();
    const active = states.value?.activeHierarchy;
    if (!active) throw new Error('Missing test hierarchy');
    publish(active, { hierarchies: [active, { ...active, id: 'second', name: 'Second hierarchy' }] });
    expect(service.selectHierarchy).toHaveBeenCalledOnceWith('second');
  });

  it('uses the drop X position to insert before another card in the target tier', async () => {
    render();
    const component = fixture.componentInstance;
    const svg = query<SVGSVGElement>('.canvas')!;
    spyOn(svg, 'getBoundingClientRect').and.returnValue(new DOMRect(0, 0, 1100, 650));
    spyOn(svg, 'setPointerCapture');
    component.fitView();
    const source = component.layout!.nodeMap.get('aether')!;
    const target = component.layout!.nodeMap.get('meridian')!;
    const from = new PointerEvent('pointerdown', {
      pointerId: 1, bubbles: true, clientX: component.view.x + (source.x + 10) * component.view.scale,
      clientY: component.view.y + (source.y + 10) * component.view.scale,
    });
    card('aether')?.dispatchEvent(from);
    const drop = {
      pointerId: 1, bubbles: true, clientX: component.view.x + (target.x + 10) * component.view.scale,
      clientY: component.view.y + (target.y + 10) * component.view.scale,
    };
    svg.dispatchEvent(new PointerEvent('pointermove', drop));
    fixture.detectChanges();
    expect(query('.drop-indicator')).not.toBeNull();
    svg.dispatchEvent(new PointerEvent('pointerup', drop));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].nodes).toContain(
      jasmine.objectContaining({ characterId: 'aether', tierId: 'younger', order: 0 }),
    );
  });

  it('closes the hierarchy options menu on outside click and opens Edit tier by clicking the tier name', () => {
    render();
    const menu = query<HTMLDetailsElement>('.hierarchy-options')!;
    menu.open = true;
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    fixture.detectChanges();
    expect(menu.open).toBeFalse();

    expect(query('.tier-tools')).toBeNull();
    expect(query('.tier-band')?.textContent).not.toContain('card');
    click(query<HTMLButtonElement>('.tier-name-btn'));
    expect(query('app-modal-frame')?.textContent).toContain('Edit tier');
  });

  it('keeps the selected link stroke updated with its chosen color', async () => {
    render();
    const link = query<SVGGElement>('[data-link-kind="hierarchy"]');
    click(link);
    click(button('Use color #176daa'));
    await settle();
    const line = query<SVGPathElement>('[data-link-kind="hierarchy"] .link-line')!;
    expect(line.getAttribute('stroke')).toBe('#176daa');
    expect(getComputedStyle(line).stroke).toBe('rgb(23, 109, 170)');
  });

  it('drags an unplaced member from the tray onto any tier', async () => {
    render();
    click(query<HTMLButtonElement>('.toolbar-toggle[aria-expanded]'));

    expect(query('.tray select')).toBeNull();
    expect(query('.tray .tray-item button')).toBeNull();
    const placeAll = query<HTMLButtonElement>('.tray-place-all')!;
    expect(placeAll.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);

    const component = fixture.componentInstance;
    const svg = query<SVGSVGElement>('.canvas')!;
    const stage = query<HTMLElement>('.stage')!;
    spyOn(svg, 'getBoundingClientRect').and.returnValue(new DOMRect(0, 0, 1100, 650));
    component.fitView();

    const item = query<HTMLElement>('[data-unplaced-id="dawn"]')!;
    const transfer = new DataTransfer();
    item.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
    const secondTier = component.layout!.tiers[1];
    const dropPoint = {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
      clientX: component.view.x + 260 * component.view.scale,
      clientY: component.view.y + (secondTier.y + secondTier.height / 2) * component.view.scale,
    };
    stage.dispatchEvent(new DragEvent('dragover', dropPoint));
    fixture.detectChanges();
    expect(component.dropTarget?.tierId).toBe('younger');

    stage.dispatchEvent(new DragEvent('drop', dropPoint));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].nodes).toContain(
      jasmine.objectContaining({ characterId: 'dawn', tierId: 'younger' }),
    );
  });

  it('places all unplaced members into the first tier', async () => {
    render();
    click(query<HTMLButtonElement>('.toolbar-toggle[aria-expanded]'));
    click(query<HTMLButtonElement>('.tray-place-all'));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].nodes).toContain(
      jasmine.objectContaining({ characterId: 'dawn', tierId: 'origin' }),
    );
  });

  it('returns a placed card to Unplaced when dragged onto the Unplaced tray', async () => {
    render();
    click(query<HTMLButtonElement>('.toolbar-toggle[aria-expanded]'));
    const component = fixture.componentInstance;
    const svg = query<SVGSVGElement>('.canvas')!;
    const tray = query<HTMLElement>('.tray')!;
    spyOn(svg, 'getBoundingClientRect').and.returnValue(new DOMRect(300, 100, 900, 650));
    spyOn(tray, 'getBoundingClientRect').and.returnValue(new DOMRect(20, 100, 260, 650));
    spyOn(svg, 'setPointerCapture');
    component.fitView();

    const source = component.layout!.nodeMap.get('flint')!;
    card('flint')?.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 3, bubbles: true,
      clientX: 300 + component.view.x + (source.x + 10) * component.view.scale,
      clientY: 100 + component.view.y + (source.y + 10) * component.view.scale,
    }));
    const overTray = { pointerId: 3, bubbles: true, clientX: 120, clientY: 260 };
    svg.dispatchEvent(new PointerEvent('pointermove', overTray));
    fixture.detectChanges();
    expect(component.trayDropHover).toBeTrue();
    expect(query('.tray-drop-overlay')).not.toBeNull();

    svg.dispatchEvent(new PointerEvent('pointerup', overTray));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].nodes.some(node => node.characterId === 'flint')).toBeFalse();
    expect(component.unplaced.some(character => character.id === 'flint')).toBeTrue();
  });

  it('renders 4 side handles, ignores simple click, links on drop onto another card, and opens new card dialog on empty drop', async () => {
    render();
    const handles = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[data-handle-character="aether"]'));
    expect(handles.map(h => h.getAttribute('data-handle-side'))).toEqual(['top', 'right', 'bottom', 'left']);

    const component = fixture.componentInstance;
    const svg = query<SVGSVGElement>('.canvas')!;
    spyOn(svg, 'getBoundingClientRect').and.returnValue(new DOMRect(0, 0, 1100, 650));
    spyOn(svg, 'setPointerCapture');
    component.fitView();

    // Simple click on '+' without dragging must NOT open the dialog
    const bottomHandle = query<SVGGElement>('[data-handle-character="aether"][data-handle-side="bottom"]')!;
    bottomHandle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 10, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointerup', { pointerId: 10, bubbles: true, clientX: 101, clientY: 101 }));
    fixture.detectChanges();
    expect(query('app-modal-frame')).toBeNull();

    // Drag from bottom handle of 'aether' onto 'flint' -> creates hierarchy link aether -> flint
    const flint = component.layout!.nodeMap.get('flint')!;
    const flintPoint = {
      pointerId: 11, bubbles: true,
      clientX: component.view.x + (flint.x + flint.width / 2) * component.view.scale,
      clientY: component.view.y + (flint.y + flint.height / 2) * component.view.scale,
    };
    bottomHandle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointermove', flintPoint));
    fixture.detectChanges();
    expect(query('.link-preview')).not.toBeNull();
    expect(component.linkDrag?.targetId).toBe('flint');
    svg.dispatchEvent(new PointerEvent('pointerup', flintPoint));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(
      jasmine.objectContaining({ from: 'aether', to: 'flint', kind: 'hierarchy' }),
    );

    // Drag from right handle of 'gale' onto 'flint' -> creates lateral link gale -> flint
    const rightHandle = query<SVGGElement>('[data-handle-character="gale"][data-handle-side="right"]')!;
    rightHandle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointermove', { ...flintPoint, pointerId: 12 }));
    svg.dispatchEvent(new PointerEvent('pointerup', { ...flintPoint, pointerId: 12 }));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(
      jasmine.objectContaining({ from: 'gale', to: 'flint', kind: 'lateral' }),
    );

    // Drag from bottom handle of 'aether' and release on empty space in second tier -> opens dialog for that tier
    const secondTier = component.layout!.tiers[1];
    const emptyPoint = {
      pointerId: 13, bubbles: true,
      clientX: component.view.x + 150 * component.view.scale,
      clientY: component.view.y + (secondTier.y + secondTier.height / 2) * component.view.scale,
    };
    bottomHandle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointermove', emptyPoint));
    svg.dispatchEvent(new PointerEvent('pointerup', emptyPoint));
    fixture.detectChanges();
    expect(query('app-modal-frame')?.textContent).toContain('Create child from this card');
    expect(component.childTierId).toBe('younger');
  });

  it('edits a link label inline on double-click and cancels on Escape', async () => {
    render();
    const link = query<SVGGElement>('[data-link-kind="hierarchy"]')!;
    link.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    fixture.detectChanges();

    const input = query<HTMLInputElement>('.link-inline-input')!;
    expect(input).not.toBeNull();
    expect(document.activeElement).toBe(input);

    // Escape cancels without saving
    enter(input, 'discarded');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(query('.link-inline-input')).toBeNull();
    expect(service.apply).not.toHaveBeenCalled();

    // Double-click again, type label, press Enter -> saves
    link.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    fixture.detectChanges();
    const retry = query<HTMLInputElement>('.link-inline-input')!;
    enter(retry, 'forged by');
    retry.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(query('.link-inline-input')).toBeNull();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(
      jasmine.objectContaining({ from: 'aether', to: 'meridian', label: 'forged by' }),
    );
  });
});
