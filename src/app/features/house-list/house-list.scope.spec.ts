import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { HouseListComponent } from './house-list.component';
import { HouseService } from '../../core/services/house.service';
import { CharacterService } from '../../core/services/character.service';
import { LocationService } from '../../core/services/location.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';

describe('HouseListComponent book scope', () => {
  it('shows member, leadership and seat matches and follows later URL changes', async () => {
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
      { provide: ProjectService, useValue: { getCurrentProject: () => ({ path: '/fiction' }) } },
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
  });
});
