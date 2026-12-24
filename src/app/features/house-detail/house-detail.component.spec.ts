import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { House, HouseFormData } from '../../core/interfaces/house.interface';
import { CharacterPickerService, CharacterService, ImagePickerService, LocationService, ProjectService } from '../../core/services';
import { ElectronService } from '../../core/services/electron.service';
import { HouseService } from '../../core/services/house.service';
import { ModalService } from '../../core/services/modal.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { RenameCancelledError, WikiLinkRenameService } from '../../core/services/wiki-link-rename.service';
import { HouseDetailComponent } from './house-detail.component';

const makeHouse = (): House => ({
  id: 'stark', name: 'House Stark', motto: 'Winter is coming', colors: ['#ffffff'], characterIds: ['ned'], content: 'Ancient history',
  leadership: [
    { id: 'old', characterIds: ['founder'], period: 'Ancient era', books: [], notes: '' },
    { id: 'ned-reign', characterIds: ['ned'], period: 'Years 280–298', books: ['book'], notes: '' },
    { id: 'joint', characterIds: ['ned', 'cat'], period: 'Later era', books: ['book'], notes: '' },
  ],
  currentLeadershipId: 'ned-reign', filePath: '/project/houses/stark/stark.md', relativePath: 'stark/stark.md',
  raw: 'revision-one', created: new Date(), modified: new Date(),
});

describe('HouseDetailComponent', () => {
  let component: HouseDetailComponent;
  let fixture: ComponentFixture<HouseDetailComponent>;
  let houses$: BehaviorSubject<House[]>;
  let service: jasmine.SpyObj<HouseService>;
  let characterPicker: jasmine.SpyObj<CharacterPickerService>;

  beforeEach(async () => {
    houses$ = new BehaviorSubject([makeHouse()]);
    characterPicker = jasmine.createSpyObj('CharacterPickerService', ['pick']);
    characterPicker.pick.and.resolveTo(null);
    service = jasmine.createSpyObj('HouseService', ['loadHouses', 'getById', 'loadCrest', 'updateHouse', 'createHouse', 'deleteHouse'], { houses$: houses$.asObservable() });
    service.loadHouses.and.resolveTo();
    service.getById.and.callFake(id => houses$.value.find(item => item.id === id));
    service.loadCrest.and.resolveTo(null);
    service.updateHouse.and.callFake(async (_id, data: HouseFormData) => ({ ...makeHouse(), ...data, raw: 'saved' }));

    await TestBed.configureTestingModule({
      imports: [HouseDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'stark' })), snapshot: { paramMap: convertToParamMap({ id: 'stark' }) } } },
        { provide: HouseService, useValue: service },
        { provide: CharacterPickerService, useValue: characterPicker },
        { provide: CharacterService, useValue: {
          getReferenceCharacters: () => of([{ id: 'ned', name: 'Eddard Stark', relativePath: 'ned/ned.md' }, { id: 'cat', name: 'Catelyn Stark', relativePath: 'cat/cat.md' }]),
          getDrafts: () => of([]), loadCharacters: async () => undefined, loadThumbnailsForCharacters: async () => undefined, getCachedThumbnail: () => null,
        } },
        { provide: LocationService, useValue: { getLocations: () => of([{ id: 'winterfell', name: 'Winterfell', relativePath: '_winterfell.md' }]), loadLocations: async () => undefined } },
        { provide: ProjectService, useValue: { currentProject$: of({ metadata: { books: [{ id: 'book', name: 'First Book', color: '#ffffff' }] } }), getCurrentProject: () => ({ path: '/project' }), getHousesFolder: () => 'houses', getHousesFolderPath: () => '/project/houses' } },
        { provide: ImagePickerService, useValue: { state$: of({ isOpen: false }), close: () => undefined, handleNavigationAway: () => true } },
        { provide: ElectronService, useValue: { onBrowserNavigationCommand: () => undefined, removeBrowserNavigationCommandListener: () => undefined } },
      ],
    }).compileComponents();
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(HouseDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await new Promise(r => setTimeout(r, 0));
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('enforces read-only protection, handles leadership history/order/filter/reign removal, and prefills missing links', async () => {
    const protection = TestBed.inject(ProjectWriteProtectionService);
    protection.readOnlyPath = '/project';
    component.leadershipEditing = true;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector<HTMLInputElement>('#house-name')!.disabled).toBeTrue();
    expect(root.querySelector<HTMLSelectElement>('#history-book')!.disabled).toBeFalse();
    const before = structuredClone(component.model);
    component.toggleMember('ned'); component.addReign(); component.removeReign('ned-reign'); component.moveReign(1, -1);
    expect(component.model).toEqual(before);

    component.dirty = true;
    const confirm = spyOn(TestBed.inject(ModalService), 'confirm').and.resolveTo(false);
    expect(await component.canLeave(true)).toBeFalse();
    confirm.and.resolveTo(true);
    expect(await component.canLeave(true)).toBeTrue();
    protection.readOnlyPath = null;

    // Book filter disables reorder; unfiltered save preserves manual order
    component.selectedBook = 'book';
    expect(component.visibleLeadership.map(e => e.id)).toEqual(['ned-reign', 'joint']);
    component.moveReign(1, -1);
    expect(component.model.leadership.map(e => e.id)).toEqual(['old', 'ned-reign', 'joint']);
    component.selectedBook = '';
    component.moveReign(2, -1);
    await component.save();
    expect(service.updateHouse.calls.mostRecent().args[1].leadership.map(e => e.id)).toEqual(['old', 'joint', 'ned-reign']);
    component.removeReign('ned-reign');
    expect(component.model.currentLeadershipId).toBeUndefined();

    (TestBed.inject(ActivatedRoute).snapshot as any).queryParamMap = convertToParamMap({ name: 'Bulanco', fromLink: '1' });
    await (component as any).open(null);
    expect(component.model.name).toBe('Bulanco');
    expect(component.dirty).toBeFalse();
  });

  it('handles external revisions, cancelled renames, member picker, delete confirm, create guard, and Escape', async () => {
    houses$.next([{ ...makeHouse(), motto: 'External', raw: 'ext-1' }]);
    expect(component.model.motto).toBe('External');
    component.model.motto = 'Local'; component.changed();
    houses$.next([{ ...makeHouse(), motto: 'Ext 2', raw: 'ext-2' }]);
    expect(component.conflict).toBeTrue();
    await component.save();
    expect(service.updateHouse).not.toHaveBeenCalled();

    component.conflict = false;
    spyOn(TestBed.inject(WikiLinkRenameService), 'run').and.rejectWith(new RenameCancelledError());
    const toasts = spyOn(TestBed.inject(NotificationService), 'showError');
    await component.save();
    expect(toasts).not.toHaveBeenCalled();
    expect(component.dirty).toBeTrue();

    let finishPick!: (v: null) => void;
    characterPicker.pick.and.returnValue(new Promise(r => (finishPick = r)));
    const pending = component.addMember();
    await component.save();
    expect(service.updateHouse).not.toHaveBeenCalled();
    finishPick(null);
    await pending;

    characterPicker.pick.and.resolveTo({ id: 'cat', name: 'Catelyn Stark', relativePath: 'cat/cat.md' } as any);
    await component.addMember();
    expect(component.model.characterIds).toEqual(['ned', 'cat']);
    fixture.nativeElement.querySelector('.member-remove').click();
    expect(component.model.characterIds).toEqual(['cat']);

    const navigate = TestBed.inject(Router).navigate as jasmine.Spy;
    const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    component.onKey(esc);
    expect(esc.defaultPrevented).toBeTrue();
    expect(navigate).toHaveBeenCalledWith(['/houses']);

    service.deleteHouse.and.resolveTo();
    const confirm = spyOn(TestBed.inject(ModalService), 'confirm').and.resolveTo(false);
    await component.confirmDelete();
    expect(service.deleteHouse).not.toHaveBeenCalled();
    confirm.and.resolveTo(true);
    navigate.and.callFake(async () => { expect(component.canLeave()).toBeTrue(); return true; });
    await component.confirmDelete();
    expect(service.deleteHouse).toHaveBeenCalledWith('stark', 'ext-1');

    component.house = null; component.changed();
    service.createHouse.and.resolveTo(makeHouse());
    await component.save();
    expect(navigate).toHaveBeenCalledWith(['/house', 'stark'], { replaceUrl: true });
  });
});
