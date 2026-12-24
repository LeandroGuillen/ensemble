import { OverlayContainer } from '@angular/cdk/overlay';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, map, of } from 'rxjs';
import type { Character } from '../../core/interfaces/character.interface';
import type { House } from '../../core/interfaces/house.interface';
import type { CharacterFilters } from '../../core/interfaces/project.interface';
import { CharacterCollection, CharacterFilterService } from '../../core/services/character-filter.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import type { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { FilterDockComponent } from './filter-dock.component';
import { FilterDockService, canDockFilter } from './filter-dock.service';
import { filterPage } from './filter-page';
import { countScopeFilters, matchingChapters, matchingHouses, matchingLocations, ScopeFilterMatchesService } from './scope-filter-matches.service';
import { ScopeFilterComponent } from './scope-filter.component';

@Component({ template: '' })
class BlankPageComponent {}

describe('ScopeFilterComponent and derivations', () => {
  afterEach(() => { localStorage.removeItem('filterPinned'); localStorage.removeItem('navigationLayout'); });

  it('tracks count, applies presets without replacing book scope, follows collections, and docks/uncovers on list pages', async () => {
    spyOn(window, 'matchMedia').and.returnValue({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
    const scope$ = new BehaviorSubject<NavigationScope>({ kind: 'world' });
    const states = {
      characters: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'Ari', selectedBook: 'b' }),
      lore: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'harbor', selectedTags: ['port'] }),
      drawer: new BehaviorSubject({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'outline' }),
    };
    const clear = jasmine.createSpy().and.callFake((c: CharacterCollection) => states[c].next(EMPTY_CHARACTER_FILTERS));
    const set = jasmine.createSpy().and.callFake((c: CharacterCollection, f: CharacterFilters) => states[c].next(f));
    const patch = jasmine.createSpy();
    TestBed.configureTestingModule({ imports: [ScopeFilterComponent, FilterDockComponent], providers: [
      provideRouter([{ path: 'characters', component: BlankPageComponent }, { path: 'houses', component: BlankPageComponent }, { path: 'character/:id', component: BlankPageComponent }]),
      { provide: NavigationScopeService, useValue: { scope$ } },
      { provide: CharacterFilterService, useValue: {
        filters$: (c: CharacterCollection) => states[c],
        options$: of({ categories: [], tags: [], houses: [], casts: [], books: [{ id: 'saved-book', name: 'Saved' }] }),
        presets$: of([{ id: 'preset', name: 'Harbor crew', filters: { ...EMPTY_CHARACTER_FILTERS, searchTerm: 'crew', selectedBook: 'saved-book' } }]),
        clear, set, patch,
      } },
    ] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/characters');
    const fixture = TestBed.createComponent(ScopeFilterComponent);
    const host = fixture.nativeElement as HTMLElement;
    const trigger = host.querySelector('button')!;
    fixture.detectChanges();
    expect(host.textContent).toContain('(2)');
    scope$.next({ kind: 'book', bookId: 'current-book' });
    fixture.detectChanges();
    expect(host.textContent).toContain('(1)');

    trigger.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    overlay.querySelector<HTMLButtonElement>('.saved-apply')!.click();
    expect(set).toHaveBeenCalledWith('characters', jasmine.objectContaining({ searchTerm: 'crew', selectedBook: 'b' }));
    overlay.querySelector<HTMLButtonElement>('.clear-search-filter')!.click();
    expect(clear).toHaveBeenCalledWith('characters');

    // Follows People collection query params
    await router.navigateByUrl('/characters?drawer=true');
    fixture.detectChanges();
    await fixture.whenStable();
    const search = overlay.querySelector<HTMLInputElement>('input.search-input')!;
    expect(search.value).toBe('outline');
    expect(overlay.querySelector('.pov-filter-row')).toBeNull();
    search.value = 'new'; search.dispatchEvent(new Event('input'));
    expect(patch).toHaveBeenCalledWith('drawer', { searchTerm: 'new' });

    // Pin to dock, uncover via shade click, and undock on editing route
    await router.navigateByUrl('/characters');
    fixture.detectChanges();
    if (!overlay.querySelector('.filter-pin')) {
      trigger.click();
      fixture.detectChanges();
      await fixture.whenStable();
    }
    overlay.querySelector<HTMLButtonElement>('.filter-pin')!.click();
    fixture.detectChanges();
    const dock = TestBed.inject(FilterDockService);
    const selection = TestBed.inject(RecordSelectionService);
    expect(dock.docked()).toBeTrue();
    const side = TestBed.createComponent(FilterDockComponent);
    selection.select({ kind: 'character', id: 'ari' });
    dock.covered.set(true);
    side.detectChanges();
    const shade = side.nativeElement.querySelector('.dock-shade') as HTMLButtonElement;
    expect(shade.inert).toBeFalse();
    shade.click();
    expect(selection.selected).toBeNull();
    await router.navigateByUrl('/character/ari');
    expect(dock.docked()).toBeFalse();
    expect([canDockFilter('/locations'), canDockFilter('/book/b?view=timeline'), canDockFilter('/book/b'), canDockFilter('/settings')]).toEqual([true, true, false, false]);
  });

  it('derives filter counts, chapter/house/location matches, and ScopeFilterMatchesService houses$', () => {
    expect(countScopeFilters({ ...EMPTY_CHARACTER_FILTERS, selectedTags: ['a', 'b'], selectedBook: 'saved', povOnly: true }, 'current')).toBe(3);
    expect(filterPage('/knowledge').textOnly).toBeTrue();
    expect(filterPage('/book/b1')).toBe(filterPage('/characters'));

    const ch = (line: number, records: [ChapterMentions['mentions'][number]['kind'], string][]): ChapterMentions => ({
      line, order: line + 1, bookId: 'b', code: '', title: 'Ch', ambiguous: [],
      mentions: records.map(([kind, id]) => ({ kind, id, line, source: 'name', count: 1 })),
    });
    const people = new Set(['ari']);
    const chapters = [ch(0, [['character', 'ari'], ['location', 'harbor']]), ch(3, [['character', 'bea'], ['location', 'moor']])];
    expect(matchingChapters(chapters, people).map(c => c.line)).toEqual([0]);
    expect([...matchingHouses([{ id: 'a', characterIds: ['ari'] }, { id: 'b', characterIds: ['bea'] }] as House[], people)]).toEqual(['a']);
    expect([...matchingLocations([{ id: 'ari', residence: [{ from: '100', place: 'ridge' }] }] as Character[], chapters, people)]).toEqual(['ridge', 'harbor']);

    const houses = [
      { id: 'a', name: 'Amber', motto: '', content: '', characterIds: ['ari'] },
      { id: 'b', name: 'Briar', motto: 'Ari never sleeps', content: '', characterIds: ['bea'] },
    ] as unknown as House[];
    const filters$ = new BehaviorSubject<CharacterFilters>({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'ari' });
    TestBed.configureTestingModule({ providers: [
      { provide: NavigationLayoutService, useValue: { layout: 'shelf', layout$: of('shelf') } },
      { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'world' }) } },
      { provide: CharacterService, useValue: { getCharacters: () => of([]) } },
      { provide: HouseService, useValue: { houses$: of(houses) } },
      { provide: CharacterFilterService, useValue: {
        filters$: () => filters$,
        matchingIds$: (_p: unknown, _c: unknown, _b: unknown, withTerm: boolean) => filters$.pipe(map(f =>
          new Set(['ari', 'bea'].filter(id => (!withTerm || id.includes(f.searchTerm)) && (!f.selectedTags.length || id === 'ari'))))),
      } },
    ] });
    let ids: string[] | null = null;
    TestBed.inject(ScopeFilterMatchesService).houses$.subscribe(v => (ids = v && [...v]));
    expect(ids!).toEqual(['a', 'b']);
    filters$.next({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'ari', selectedTags: ['tag'] });
    expect(ids!).toEqual(['a']);
    filters$.next({ ...EMPTY_CHARACTER_FILTERS });
    expect(ids).toBeNull();
  });
});
