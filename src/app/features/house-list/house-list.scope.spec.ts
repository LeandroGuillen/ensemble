import { RecordSelectionService } from '../../core/services/record-selection.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import type { NavigationLayout } from '../../core/services/preferences.service';
import { ScopeFilterMatchesService } from '../../shared/scope-filter/scope-filter-matches.service';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { HouseListComponent } from './house-list.component';
import { HouseService } from '../../core/services/house.service';
import { CharacterService } from '../../core/services/character.service';
import { LocationService } from '../../core/services/location.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';

describe('HouseListComponent book scope', () => {
  it('shows member, leadership and seat matches and follows later URL changes', async () => {
    const layout$ = new BehaviorSubject<NavigationLayout>('shelf');
    const matching = new BehaviorSubject<ReadonlySet<string> | null>(null);
    const clear = jasmine.createSpy('clear').and.callFake(() => matching.next(null));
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
    fixture.detectChanges();
    await fixture.componentInstance.refresh();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.componentInstance.filtered.map(house => house.id)).toEqual(['member', 'leader', 'seat']);
    params.next(convertToParamMap({ book: 'b2' }));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No houses in this book');
    expect(fixture.nativeElement.querySelector('a[href="/houses"]')).not.toBeNull();
    params.next(convertToParamMap({}));
    fixture.detectChanges();
    expect(fixture.componentInstance.filtered.length).toBe(4);

    const selection = TestBed.inject(RecordSelectionService);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const member = fixture.nativeElement.querySelector('.house-card') as HTMLAnchorElement;
    member.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    fixture.detectChanges();
    expect(selection.selected?.id).toBe('member');
    expect(member.classList.contains('selected')).toBeTrue();
    expect(navigateByUrl).not.toHaveBeenCalled();
    member.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(navigate).toHaveBeenCalledWith(['/house', 'member'], { queryParams: {} });
    selection.step(1);
    expect(selection.selected?.id).toBe('leader');

    matching.next(new Set());
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No houses match the character filters');
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find(button => button.textContent?.trim() === 'Clear filters')!.click();
    expect(clear).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    layout$.next('classic');
    fixture.detectChanges();
    const classicMember = fixture.nativeElement.querySelector('.house-card') as HTMLAnchorElement;
    classicMember.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(navigateByUrl).toHaveBeenCalledTimes(1);
    expect(selection.selected?.id).toBe('leader');
  });
});
