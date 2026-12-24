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

const lore = (id: string, name: string, tags = ['ceos']): Character => ({
  id, name, lore: true, category: '', tags, books: [], prompts: [],
  content: '**A keeper** of the old laws.', created: new Date(), modified: new Date(), relativePath: id, filePath: id,
});

const pantheon = (): HierarchyData => ({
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
});

describe('HierarchiesComponent', () => {
  let fixture: ComponentFixture<HierarchiesComponent>;
  let states: BehaviorSubject<HierarchyState | null>;
  let characters: BehaviorSubject<Character[]>;
  let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let service: jasmine.SpyObj<HierarchyService>;
  let characterService: jasmine.SpyObj<CharacterService>;
  let router: jasmine.SpyObj<Router>;

  const publish = (active: NamedHierarchy | null, flags: Partial<HierarchyState> = {}) =>
    states.next({ hierarchies: active ? [active] : [], activeHierarchy: active, activeHierarchyId: active?.id ?? null, readOnly: false, error: null, canUndo: false, canRedo: false, ...flags });
  const render = (h: HierarchyData | null = pantheon()) => { publish(h ? { id: 'pantheon', name: 'Elder Pantheon', hierarchy: h } : null); fixture = TestBed.createComponent(HierarchiesComponent); fixture.detectChanges(); };
  const q = <T extends Element = HTMLElement>(s: string) => (fixture.nativeElement as HTMLElement).querySelector<T>(s);
  const click = (el: Element | null) => { el?.dispatchEvent(new MouseEvent('click', { bubbles: true })); fixture.detectChanges(); };
  const btn = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button')).find(el => el.textContent?.trim() === label || el.getAttribute('aria-label') === label) ?? null;
  const card = (id: string) => q<SVGElement>(`[data-character-id="${id}"]`);
  const enter = (input: HTMLInputElement | null, value: string) => { if (!input) return; input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges(); };
  const settle = async () => { await new Promise<void>(r => setTimeout(r, 0)); await fixture.whenStable(); fixture.detectChanges(); };

  beforeEach(async () => {
    states = new BehaviorSubject<HierarchyState | null>(null);
    characters = new BehaviorSubject([lore('aether', 'Aether'), lore('meridian', 'Meridian'), lore('gale', 'Gale'), lore('flint', 'Flint'), lore('dawn', 'Dawn'), lore('rose', 'Rose', ['other'])]);
    queryParams = new BehaviorSubject(convertToParamMap({}));
    service = jasmine.createSpyObj<HierarchyService>('HierarchyService', ['load', 'selectHierarchy', 'apply', 'createHierarchy', 'renameHierarchy', 'duplicateHierarchy', 'deleteHierarchy', 'undo', 'redo'], { state$: states.asObservable(), lastError: null });
    service.load.and.resolveTo();
    service.apply.and.callFake(async hierarchy => { const active = states.value?.activeHierarchy; if (!active) return false; publish({ ...active, hierarchy }, { canUndo: true }); return true; });
    characterService = jasmine.createSpyObj<CharacterService>('CharacterService', ['getReferenceCharacters', 'getCachedThumbnail', 'loadThumbnailsForCharacters', 'createCharacter']);
    characterService.getReferenceCharacters.and.returnValue(characters.asObservable());
    characterService.getCachedThumbnail.and.returnValue(null);
    characterService.loadThumbnailsForCharacters.and.resolveTo();
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
    const project: Project = { path: '/project', metadata: { projectName: 'World', version: '1', tags: [{ id: 'ceos', name: 'Ceos', color: '#b25d19' }], categories: [{ id: 'citizen', name: 'Citizen', color: '#827088' }], books: [], settings: { defaultCategory: 'citizen' } } };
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

  it('handles welcome creation, load errors, deep-link selection, inspector edits, lineage, and link editing', async () => {
    service.createHierarchy.and.resolveTo({ id: 'ceos', name: 'Ceos', hierarchy: pantheon() });
    render(null);
    click(btn('New hierarchy'));
    await settle();
    enter(q<HTMLInputElement>('input[name="hierarchy-name"]'), 'Ceos');
    if (btn('Characters')?.getAttribute('aria-pressed') === 'true') click(btn('Characters'));
    if (btn('Lore')?.getAttribute('aria-pressed') === 'false') click(btn('Lore'));
    click(btn('Ceos'));
    q('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(service.createHierarchy).toHaveBeenCalledWith('Ceos', { membership: { collections: ['lore'], tags: ['ceos'], categories: [], books: [], include: [], exclude: [] } });

    publish(null, { readOnly: true, error: 'Invalid hierarchy YAML' });
    fixture.detectChanges();
    expect(q('[role="alert"]')?.textContent).toContain('Invalid hierarchy YAML');
    expect(btn('New hierarchy')?.disabled).toBeTrue();

    queryParams.next(convertToParamMap({ id: 'second' }));
    render();
    const active = states.value!.activeHierarchy!;
    publish(active, { hierarchies: [active, { ...active, id: 'second', name: 'Second' }] });
    expect(service.selectHierarchy).toHaveBeenCalledWith('second');

    // Double-click nav, lateral toggle, lineage highlight, role/color edits, inline link label edit
    router.navigate.calls.reset();
    card('meridian')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(router.navigate).toHaveBeenCalledOnceWith(['/character', 'meridian']);
    click(btn('Lateral links'));
    expect(q('[data-link-kind="lateral"]')).toBeNull();
    click(btn('Lateral links'));
    expect(service.apply).not.toHaveBeenCalled();

    click(card('meridian'));
    expect(card('aether')?.getAttribute('data-lineage')).toBe('ancestor');
    expect(card('gale')?.getAttribute('data-lineage')).toBe('lateral');
    expect(card('flint')?.parentElement?.classList.contains('dimmed')).toBeTrue();
    const roleInput = q<HTMLInputElement>('.inspector input:not([type])');
    enter(roleInput, 'Keeper');
    roleInput?.dispatchEvent(new FocusEvent('blur'));
    await settle();
    click(btn('Use color #176daa'));
    await settle();
    expect(card('meridian')?.querySelector('.card-surface')?.getAttribute('stroke')).toBe('#176daa');
    click(btn('Inherit from progenitor'));
    await settle();
    expect(card('meridian')?.querySelector('.card-surface')?.getAttribute('stroke')).toBe('#ab492a');

    const link = q<SVGGElement>('[data-link-kind="hierarchy"]')!;
    link.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    fixture.detectChanges();
    enter(q<HTMLInputElement>('.link-inline-input'), 'forged by');
    q('.link-inline-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(jasmine.objectContaining({ from: 'aether', to: 'meridian', label: 'forged by' }));
  });

  it('creates children (existing & new Lore figure), connects cards, and handles tier/tray drag-and-drop', async () => {
    characterService.createCharacter.and.callFake(async () => {
      const s = lore('starling', 'Starling'); characters.next([...characters.value, s]); return s;
    });
    render();
    click(card('aether')); click(btn('Create child from this card'));
    enter(q<HTMLInputElement>('input[placeholder="Optional"]'), 'Dawn keeper');
    click(q('.candidate'));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].nodes).toContain(jasmine.objectContaining({ characterId: 'dawn', tierId: 'younger', role: 'Dawn keeper' }));

    click(card('meridian')); click(btn('Create child from this card'));
    enter(q<HTMLInputElement>('.modal-form input[type="search"]'), 'Starling');
    click(btn('Create “Starling”'));
    await settle();
    expect(characterService.createCharacter).toHaveBeenCalledOnceWith({ name: 'Starling', lore: true, category: '', tags: ['ceos'], books: [], content: '' });
    expect(service.apply.calls.mostRecent().args[0].tiers.length).toBe(3);

    // Card drag to tray & place-all
    const c = fixture.componentInstance;
    const svg = q<SVGSVGElement>('.canvas')!;
    click(q<HTMLButtonElement>('.toolbar-toggle[aria-expanded]'));
    spyOn(svg, 'getBoundingClientRect').and.returnValue(new DOMRect(300, 100, 900, 650));
    spyOn(q<HTMLElement>('.tray')!, 'getBoundingClientRect').and.returnValue(new DOMRect(20, 100, 260, 650));
    spyOn(svg, 'setPointerCapture');
    c.fitView();
    const flint = c.layout!.nodeMap.get('flint')!;
    card('flint')?.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, bubbles: true, clientX: 300 + c.view.x + (flint.x + 10) * c.view.scale, clientY: 100 + c.view.y + (flint.y + 10) * c.view.scale }));
    svg.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, bubbles: true, clientX: 120, clientY: 260 }));
    svg.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, bubbles: true, clientX: 120, clientY: 260 }));
    await settle();
    expect(c.unplaced.some(ch => ch.id === 'flint')).toBeTrue();
    click(q<HTMLButtonElement>('.tray-place-all'));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].nodes).toContain(jasmine.objectContaining({ characterId: 'flint', tierId: 'origin' }));
  });

  it('links cards or opens child dialog via side handles and moves cards across tiers', async () => {
    render();
    const c = fixture.componentInstance;
    const svg = q<SVGSVGElement>('.canvas')!;
    spyOn(svg, 'getBoundingClientRect').and.returnValue(new DOMRect(0, 0, 1100, 650));
    spyOn(svg, 'setPointerCapture');
    c.fitView();
    const pt = (id: number, x: number, y: number) => ({ pointerId: id, bubbles: true, clientX: c.view.x + x * c.view.scale, clientY: c.view.y + y * c.view.scale });

    // Side handle drag -> hierarchy & lateral links, empty drop -> child dialog, click -> ignored
    const bottom = q<SVGGElement>('[data-handle-character="aether"][data-handle-side="bottom"]')!;
    bottom.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 10, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointerup', { pointerId: 10, bubbles: true, clientX: 101, clientY: 101 }));
    expect(q('app-modal-frame')).toBeNull();

    const flint = c.layout!.nodeMap.get('flint')!;
    const fp = pt(11, flint.x + flint.width / 2, flint.y + flint.height / 2);
    bottom.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointermove', fp));
    svg.dispatchEvent(new PointerEvent('pointerup', fp));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(jasmine.objectContaining({ from: 'aether', to: 'flint', kind: 'hierarchy' }));

    const right = q<SVGGElement>('[data-handle-character="gale"][data-handle-side="right"]')!;
    right.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointermove', { ...fp, pointerId: 12 }));
    svg.dispatchEvent(new PointerEvent('pointerup', { ...fp, pointerId: 12 }));
    await settle();
    expect(service.apply.calls.mostRecent().args[0].links).toContain(jasmine.objectContaining({ from: 'gale', to: 'flint', kind: 'lateral' }));

    const tier2 = c.layout!.tiers[1];
    const empty = pt(13, 150, tier2.y + tier2.height / 2);
    bottom.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, bubbles: true, clientX: 100, clientY: 100 }));
    svg.dispatchEvent(new PointerEvent('pointermove', empty));
    svg.dispatchEvent(new PointerEvent('pointerup', empty));
    fixture.detectChanges();
    expect(c.childTierId).toBe('younger');
  });
});
