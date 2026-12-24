import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import type { NavigationLayout } from '../../core/services/preferences.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { RecordSelectionService } from '../../core/services/record-selection.service';
import { ScopeFilterMatchesService } from '../../shared/scope-filter/scope-filter-matches.service';
import { HouseListComponent } from './house-list.component';

describe('HouseListComponent', () => {
  it('filters by book/scope, switches shelf selection vs classic nav, and handles keyboard shortcuts', async () => {
    const layout$ = new BehaviorSubject<NavigationLayout>('shelf');
    const matching = new BehaviorSubject<ReadonlySet<string> | null>(null);
    const clear = jasmine.createSpy().and.callFake(() => matching.next(null));
    const params = new BehaviorSubject(convertToParamMap({ book: 'b1' }));
    const records = [
      { id: 'member', name: 'Member', motto: '', content: '', characterIds: ['p1'], leadership: [], colors: [] },
      { id: 'leader', name: 'Leader', motto: '', content: '', characterIds: [], leadership: [{ books: ['b1'] }], colors: [] },
      { id: 'seat', name: 'Seat', motto: '', content: '', characterIds: [], leadership: [], seatId: 'l1', colors: [] },
      { id: 'other', name: 'Other', motto: '', content: '', characterIds: [], leadership: [], colors: [] },
    ];
    await TestBed.configureTestingModule({ imports: [HouseListComponent], providers: [
      provideRouter([]), { provide: ActivatedRoute, useValue: { queryParamMap: params } },
      { provide: HouseService, useValue: { houses$: new BehaviorSubject(records), loadHouses: async () => {}, loadCrest: async () => null } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => new BehaviorSubject([{ id: 'p1', books: ['b1'] }]), loadCharacters: async () => {} } },
      { provide: LocationService, useValue: { getLocations: () => new BehaviorSubject([{ id: 'l1', books: ['b1'] }]), loadLocations: async () => {} } },
      { provide: ProjectService, useValue: { getCurrentProject: () => ({ path: '/fiction' }), currentProject$: of(null) } },
      { provide: ScopeFilterMatchesService, useValue: { houses$: matching, clear } },
      { provide: NavigationLayoutService, useValue: { layout$, get layout() { return layout$.value; } } },
      { provide: ProjectWriteProtectionService, useValue: { readOnlyPath: null } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(HouseListComponent);
    const cmp = fixture.componentInstance;
    fixture.detectChanges();
    await cmp.refresh();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(cmp.filtered.map(h => h.id)).toEqual(['member', 'leader', 'seat']);

    params.next(convertToParamMap({ book: 'b2' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No houses in this book');
    params.next(convertToParamMap({}));
    fixture.detectChanges();
    expect(cmp.filtered.length).toBe(4);

    const selection = TestBed.inject(RecordSelectionService);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const card = fixture.nativeElement.querySelector('.house-card') as HTMLAnchorElement;
    card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(selection.selected?.id).toBe('member');
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(navigate).toHaveBeenCalledWith(['/house', 'member'], { queryParams: {} });

    matching.next(new Set());
    fixture.detectChanges();
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(b => b.textContent?.trim() === 'Clear filters')!.click();
    expect(clear).toHaveBeenCalledTimes(1);
    layout$.next('classic');
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.house-card') as HTMLAnchorElement).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(navigateByUrl).toHaveBeenCalledTimes(1);

    // Keyboard shortcuts + modal blocking
    selection.clear();
    cmp.selectedHouseIndex = -1;
    const createNew = spyOn(cmp, 'createNewHouse');
    const openHouse = spyOn(cmp, 'openHouse');
    const key = (k: string, opts: Partial<KeyboardEvent> & { target?: EventTarget | null } = {}) =>
      ({ key: k, ctrlKey: false, altKey: false, metaKey: false, preventDefault: jasmine.createSpy(), target: opts.target ?? document.createElement('div'), ...opts }) as unknown as KeyboardEvent;
    cmp.handleKeyboardEvent(key('ArrowDown'));
    cmp.handleKeyboardEvent(key('Enter'));
    expect(openHouse).toHaveBeenCalledWith(cmp.filtered[0]);
    cmp.handleKeyboardEvent(key('n', { ctrlKey: true }));
    cmp.handleKeyboardEvent(key('n', { target: document.createElement('input') }));
    const overlay = document.body.appendChild(document.createElement('div'));
    overlay.className = 'modal-overlay';
    cmp.handleKeyboardEvent(key('n'));
    overlay.remove();
    expect(createNew).not.toHaveBeenCalled();
    cmp.handleKeyboardEvent(key('n'));
    expect(createNew).toHaveBeenCalledTimes(1);
  });
});
