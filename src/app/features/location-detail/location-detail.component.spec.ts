import { Location as AngularLocation } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { FormBuilder, Validators } from '@angular/forms';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import {
  ElectronService, ImagePickerService, LocationService, LoggingService,
  MetadataService, ModalService, NotificationService, ProjectService,
} from '../../core/services';
import { BacklinkService } from '../../core/services/backlink.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { RenameCancelledError, WikiLinkRenameService } from '../../core/services/wiki-link-rename.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { TrashStagingError } from '../../core/trash/trash-record-id';
import { LocationDetailComponent } from './location-detail.component';

describe('LocationDetailComponent', () => {
  const setupProto = () => {
    const component: LocationDetailComponent = Object.create(LocationDetailComponent.prototype);
    const update = jasmine.createSpy().and.callFake(async (id, data) => ({ ...data, id }));
    const create = jasmine.createSpy().and.callFake(async data => ({ ...data, id: 'created' }));
    const remove = jasmine.createSpy().and.resolveTo();
    const navigate = jasmine.createSpy().and.resolveTo(true);
    const confirmSpy = jasmine.createSpy().and.resolveTo(true);
    const imagePicker = { handleNavigationAway: jasmine.createSpy().and.returnValue(true) };
    const toasts = { showError: jasmine.createSpy(), showSuccess: jasmine.createSpy() };
    const currentProject = { readOnly: false };
    Object.assign(component, {
      embedded: true, isNewLocation: false, isSaving: false, isLoading: false,
      loadError: '', saveError: '', aliasDraft: '', pendingAutoSave: null, leavePrompt: null,
      locationId: 'a', location: { id: 'a', name: 'Harbor', content: 'Original', aliases: [] },
      locationForm: new FormBuilder().group({
        name: ['Harbor', Validators.required], aliasesText: [''], content: ['Original'],
        mapIcon: [''], destinationMapId: [''], type: ['settlement'], books: [[]], thumbnail: [''],
      }),
      locationService: { createLocation: create, updateLocation: update, deleteLocation: remove },
      linkRename: { run: (_o: unknown, _n: string, _t: string, save: () => Promise<unknown>) => save() },
      projectService: { getCurrentProject: () => currentProject },
      router: { navigate }, modalService: { confirm: confirmSpy },
      notificationService: toasts, toasts, logger: { error: () => {} },
      cdr: { markForCheck: () => {} }, imagePickerService: imagePicker,
    });
    const edit = (content: string) => { component.locationForm.patchValue({ content }); component.locationForm.markAsDirty(); };
    return { component, update, create, remove, navigate, confirmSpy, imagePicker, toasts, currentProject, edit };
  };

  it('serializes autosaves, handles create-then-update, retries failures, blocks read-only, handles renames/destinations/aliases', async () => {
    const { component, update, create, currentProject, edit } = setupProto();

    let finishFirst!: (v: unknown) => void;
    update.and.callFake((id, data) => update.calls.count() === 1 ? new Promise(r => (finishFirst = r)) : Promise.resolve({ ...data, id }));
    edit('First');
    const s1 = component.flushAutoSave(false);
    edit('Second');
    const leaving = component.canLeave();
    finishFirst({ id: 'a', name: 'Harbor', aliases: [], content: 'First' });
    expect(await s1).toBeTrue();
    expect(await leaving).toBeTrue();
    expect(update.calls.mostRecent().args[1].content).toBe('Second');

    update.and.rejectWith(new Error('Disk full'));
    edit('Keep');
    expect(await component.flushAutoSave()).toBeFalse();
    expect(await component.canLeave()).toBeFalse();
    update.and.callFake(async (id, data) => ({ ...data, id }));
    expect(await component.flushAutoSave()).toBeTrue();

    currentProject.readOnly = true;
    edit('RO');
    expect(await component.flushAutoSave()).toBeFalse();
    currentProject.readOnly = false;

    // Destination open saves first; cancelled rename keeps saved name while saving other edits; aliases commit on leave
    component.destinationMaps = [{ id: 'city', name: 'City' }];
    component.activeMapId = 'world';
    const emit = jasmine.createSpy();
    (component as any).destinationOpen = { emit };
    component.locationForm.patchValue({ destinationMapId: 'city' });
    component.locationForm.markAsDirty();
    await component.openDestination();
    expect(emit).toHaveBeenCalledOnceWith('city');

    (component as any).linkRename = { run: async (old: { name: string }, name: string, _t: string, save: () => Promise<unknown>) => { if (name !== old.name) throw new RenameCancelledError(); return save(); } };
    component.locationForm.patchValue({ name: 'In Use', content: 'Notes' });
    component.locationForm.markAsDirty();
    expect(await component.flushAutoSave(false)).toBeTrue();
    expect(component.locationForm.get('name')!.value).toBe('Harbor');

    component.aliasDraft = 'Grey Harbor';
    component.onAliasKeydown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    component.aliasDraft = 'Port';
    expect(await component.canLeave()).toBeTrue();
    expect(update.calls.mostRecent().args[1].aliases).toEqual(['Grey Harbor', 'Port']);

    // Create once then update edits made during create
    let finishCreate!: (v: unknown) => void;
    Object.assign(component, { isNewLocation: true, locationId: null, location: null });
    create.and.returnValue(new Promise(r => (finishCreate = r)));
    edit('One');
    const c1 = component.flushAutoSave(false);
    edit('Two');
    const c2 = component.flushAutoSave(false);
    finishCreate({ id: 'created', name: 'Harbor', aliases: [], content: 'One' });
    await Promise.all([c1, c2]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(update.calls.mostRecent().args[1].content).toBe('Two');
  });

  it('enforces leave guards, save-while-loading block, TrashStagingError filtering, and sidebar blur/popovers', async () => {
    const { component, create, remove, navigate, confirmSpy, imagePicker, toasts, edit } = setupProto();
    component.embedded = false;
    expect(component.canLeave()).toBeTrue();
    expect((component as any).beforeUnload).toBeUndefined();
    imagePicker.handleNavigationAway.and.returnValue(false);
    expect(component.canLeave()).toBeFalse();
    imagePicker.handleNavigationAway.and.returnValue(true);

    edit('Dirty');
    confirmSpy.and.resolveTo(false);
    expect(await component.canLeave(true)).toBeFalse();
    expect(confirmSpy).toHaveBeenCalledWith(jasmine.stringContaining('read-only'), 'Discard Changes', jasmine.objectContaining({ confirmText: 'Discard and close' }));
    confirmSpy.and.returnValue(new Promise(() => {}));
    const p1 = component.canLeave();
    expect(component.canLeave()).toBe(p1);
    (component as any).leavePrompt = null;

    component.isNewLocation = true; component.isLoading = true;
    await component.saveLocation();
    expect(create).not.toHaveBeenCalled();
    component.isLoading = false; component.embedded = true;
    navigate.and.callFake(async () => { expect(component.canLeave()).toBeTrue(); return true; });
    await component.saveLocation();
    expect(navigate).toHaveBeenCalledWith(['/location', 'created'], { queryParamsHandling: 'preserve' });

    confirmSpy.and.resolveTo(true);
    remove.and.rejectWith(new Error('No project'));
    await component.deleteLocation();
    expect(toasts.showError).toHaveBeenCalledOnceWith('No project');
    toasts.showError.calls.reset();
    remove.and.rejectWith(new TrashStagingError('already toasted'));
    await component.deleteLocation();
    expect(toasts.showError).not.toHaveBeenCalled();

    // Embedded template blur commit & help popover
    const loc = { id: 'a', name: 'Harbor', aliases: [], content: '', books: [], type: 'settlement' };
    const upd = jasmine.createSpy().and.callFake(async (_id, payload) => ({ ...loc, ...payload }));
    TestBed.configureTestingModule({ imports: [LocationDetailComponent], providers: [
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'a' })), queryParamMap: of(convertToParamMap({})) } },
      { provide: Router, useValue: { navigate: jasmine.createSpy().and.resolveTo(true) } },
      { provide: AngularLocation, useValue: { back: () => {} } },
      { provide: LocationService, useValue: { loadLocations: async () => {}, getLocationById: () => loc, updateLocation: upd } },
      { provide: ProjectService, useValue: { getCurrentProject: () => ({ path: '/sidebar', metadata: { settings: {} } }) } },
      { provide: MetadataService, useValue: { metadata$: of({ books: [] }) } },
      { provide: LoggingService, useValue: { error: () => {} } },
      { provide: NotificationService, useValue: { showError: () => {}, showSuccess: () => {} } },
      { provide: ModalService, useValue: { confirm: async () => false } },
      { provide: WikiLinkRenameService, useValue: { run: (_o: unknown, _n: string, _t: string, save: () => Promise<unknown>) => save() } },
      { provide: WikiLinkTargetsService, useValue: { targets$: () => of({ resolve: () => null, suggestions: [] }) } },
      { provide: BacklinkService, useValue: { index$: of({}), backlinksFor: () => [], excludedCountFor: () => 0 } },
      { provide: ProjectWriteProtectionService, useValue: { readOnlyPath: null } },
      { provide: ImagePickerService, useValue: { state$: of({ isOpen: false }), close: () => {}, handleNavigationAway: () => true } },
      { provide: ElectronService, useValue: { onBrowserNavigationCommand: () => {}, removeBrowserNavigationCommandListener: () => {} } },
    ] });
    const f = TestBed.createComponent(LocationDetailComponent);
    f.componentRef.setInput('embedded', true);
    f.detectChanges();
    await f.whenStable();
    await new Promise(r => setTimeout(r));
    f.detectChanges();
    const root = f.nativeElement as HTMLElement;
    expect(getComputedStyle(root.querySelector('app-mentioned-in')!).display).toBe('none');
    const name = root.querySelector<HTMLInputElement>('#locationName')!;
    name.focus(); name.value = 'New Harbor'; name.dispatchEvent(new Event('input', { bubbles: true })); name.blur();
    await f.whenStable();
    expect(upd.calls.mostRecent().args[1].name).toBe('New Harbor');
    // The menu holds the rare actions; another name appears only once asked for
    const menu = root.querySelector<HTMLElement>('#location-menu')!;
    root.querySelector<HTMLButtonElement>('.menu-button')!.click();
    expect(menu.matches(':popover-open')).toBeTrue();
    expect(root.querySelector('.alias-input')).toBeNull();
    Array.from(menu.querySelectorAll('button')).find(b => b.textContent!.includes('another name'))!.click();
    f.detectChanges();
    expect(menu.matches(':popover-open')).toBeFalse();
    expect(document.activeElement).toBe(root.querySelector('.alias-input'));

    // One main action: place it, go into its plan, or open the map it leads to
    const action = () => root.querySelector<HTMLButtonElement>('.main-action')?.textContent?.trim();
    expect(action()).toBe('Place on the map');
    f.componentRef.setInput('onMap', true);
    f.detectChanges();
    expect(action()).toBeUndefined();
    f.componentInstance.locationForm.patchValue({ destinationMapId: 'city' }, { emitEvent: false });
    f.componentRef.setInput('destinationMaps', [{ id: 'world', name: 'World' }, { id: 'city', name: 'City' }]);
    f.detectChanges();
    expect(action()).toBe('Open map: City');
    f.componentRef.setInput('planName', 'Harbor');
    f.detectChanges();
    expect(action()).toBe('Zoom in to Harbor');
  });
});
