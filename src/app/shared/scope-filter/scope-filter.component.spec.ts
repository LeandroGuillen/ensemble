import { OverlayContainer } from '@angular/cdk/overlay';
import { Component } from '@angular/core';
import { provideRouter, Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { CharacterCollection, CharacterFilterService } from '../../core/services/character-filter.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { FilterDockComponent } from './filter-dock.component';
import { FilterDockService, canDockFilter } from './filter-dock.service';
import { ScopeFilterComponent } from './scope-filter.component';

@Component({ template: '' })
class BlankPageComponent {}

describe('ScopeFilterComponent', () => {
  let scope$: BehaviorSubject<NavigationScope>;
  beforeEach(() => {
    localStorage.removeItem('filterPinned');
    localStorage.removeItem('navigationLayout');
    scope$ = new BehaviorSubject<NavigationScope>({ kind: 'world' });
    TestBed.configureTestingModule({ providers: [{ provide: NavigationScopeService, useValue: { scope$ } }] });
  });
  afterEach(() => localStorage.removeItem('filterPinned'));

  it('reserves the trigger width and clears the Characters collection from inside the popover', async () => {
    const state = new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Ari', selectedBook: 'b' });
    const clear = jasmine.createSpy('clear').and.callFake(() => state.next(EMPTY_CHARACTER_FILTERS));
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [provideRouter([]), {
      provide: CharacterFilterService,
      useValue: {
        filters$: () => state,
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [] }),
        presets$: of([]),
        clear,
      },
    }] });
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const trigger = host.querySelector('button')!;
    const initialWidth = trigger.getBoundingClientRect().width;
    expect(host.textContent).toContain('(2)');
    scope$.next({ kind: 'book', bookId: 'other' });
    fixture.detectChanges();
    expect(host.textContent).toContain('(1)');
    expect(host.querySelectorAll('button').length).toBe(1);
    trigger.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    overlay.querySelector<HTMLButtonElement>('.clear-search-filter')!.click();
    fixture.detectChanges();
    expect(clear).toHaveBeenCalledWith('characters');
    expect(host.textContent).not.toContain('(1)');
    expect(trigger.getBoundingClientRect().width).toBe(initialWidth);
  });

  it('applies a saved filter in the popover without replacing the current book scope', async () => {
    const state = new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, selectedBook: 'world-book' });
    const set = jasmine.createSpy('set').and.callFake((_, filters) => state.next(filters));
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [provideRouter([]), {
      provide: CharacterFilterService,
      useValue: {
        filters$: () => state,
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [{ id: 'saved-book', name: 'Saved book' }] }),
        presets$: of([{ id: 'preset', name: 'Harbor crew', filters: {
          ...EMPTY_CHARACTER_FILTERS, searchTerm: 'crew', selectedBook: 'saved-book',
        } }]),
        set,
      },
    }] });
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    scope$.next({ kind: 'book', bookId: 'current-book' });
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const saved = overlay.querySelector<HTMLButtonElement>('.saved-apply')!;
    expect(saved.textContent?.trim()).toBe('Harbor crew');
    saved.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(set).toHaveBeenCalledWith('characters', jasmine.objectContaining({ searchTerm: 'crew', selectedBook: 'world-book' }));
    expect(overlay.querySelector<HTMLInputElement>('input.search-input')?.value).toBe('crew');
    expect(fixture.nativeElement.textContent).toContain('(1)');
  });

  it('follows the People collection and writes to the same collection used by the list', async () => {
    const states = {
      characters: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'sailor' }),
      lore: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'harbor', selectedTags: ['port'] }),
      drawer: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'outline' }),
    };
    const patch = jasmine.createSpy('patch');
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent], providers: [
      provideRouter([
        { path: 'characters', component: BlankPageComponent },
        { path: 'houses', component: BlankPageComponent },
      ]),
      { provide: CharacterFilterService, useValue: {
        filters$: (collection: CharacterCollection) => states[collection],
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [{ id: 'b', name: 'The Wake' }] }),
        presets$: of([]),
        patch,
      } },
    ] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/characters?lore=true');
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    fixture.detectChanges();
    await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const search = overlay.querySelector<HTMLInputElement>('input.search-input')!;
    expect(search.value).toBe('harbor');
    expect(fixture.nativeElement.textContent).toContain('(2)');

    await router.navigateByUrl('/characters?drawer=true');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(search.value).toBe('outline');
    expect(overlay.querySelector('.pov-filter-row')).toBeNull();
    search.value = 'new';
    search.dispatchEvent(new Event('input'));
    expect(patch).toHaveBeenCalledWith('drawer', { searchTerm: 'new' });
    expect(fixture.nativeElement.textContent).toContain('(1)');

    await router.navigateByUrl('/houses?drawer=true');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(search.value).toBe('sailor');
    expect(overlay.querySelector('.pov-filter-row')).not.toBeNull();
  });

  it('pins the panel to the side, and brings it back from under a record', async () => {
    const wide = { matches: true, addEventListener: () => undefined, removeEventListener: () => undefined };
    spyOn(window, 'matchMedia').and.returnValue(wide as unknown as MediaQueryList);
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent, FilterDockComponent], providers: [
      provideRouter([{ path: 'characters', component: BlankPageComponent }, { path: 'character/:id', component: BlankPageComponent }]),
      { provide: CharacterFilterService, useValue: {
        filters$: () => of({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Ari' }),
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [] }), presets$: of([]),
      } },
    ] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/characters');
    const dock = TestBed.inject(FilterDockService);
    const selection = TestBed.inject(RecordSelectionService);
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    fixture.detectChanges();
    const trigger = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    overlay.querySelector<HTMLButtonElement>('.filter-pin')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(overlay.querySelector('.filter-popover')).toBeNull();
    expect(dock.docked()).toBeTrue();
    expect(localStorage.getItem('filterPinned')).toBe('true');

    const side = TestBed.createComponent(FilterDockComponent);
    side.detectChanges();
    const shade = side.nativeElement.querySelector('.dock-shade') as HTMLButtonElement;
    const panel = side.nativeElement.querySelector('.dock-panel') as HTMLElement;
    expect(shade.inert).toBeTrue();
    selection.select({ kind: 'character', id: 'ari' });
    dock.covered.set(true);
    side.detectChanges();
    expect(panel.inert).toBeTrue();
    expect(shade.inert).toBeFalse();
    expect(shade.getAttribute('aria-label')).toContain('1 active');
    shade.click();
    expect(selection.selected).toBeNull();

    // The top bar's button also uncovers it instead of opening a second panel.
    selection.select({ kind: 'character', id: 'ari' });
    trigger.click();
    fixture.detectChanges();
    expect(selection.selected).toBeNull();
    expect(fixture.componentInstance.open()).toBeFalse();

    // Editing pages keep their width, and the button opens the panel over them.
    await router.navigateByUrl('/character/ari');
    expect(dock.docked()).toBeFalse();
    trigger.click();
    expect(fixture.componentInstance.open()).toBeTrue();
  });

  it('docks on pages that show filtered records only', () => {
    for (const url of ['/characters?lore=true', '/locations', '/houses?book=b', '/timeline', '/book/b?view=timeline', '/knowledge']) {
      expect(canDockFilter(url)).withContext(url).toBeTrue();
    }
    for (const url of ['/character/a', '/house/a', '/book/b', '/knowledge/note?path=a', '/settings', '/library']) {
      expect(canDockFilter(url)).withContext(url).toBeFalse();
    }
  });
});
