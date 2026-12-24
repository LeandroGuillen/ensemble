import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { Character } from '../../core/interfaces/character.interface';
import { BackstageService } from '../../core/services/backstage.service';
import { CastService } from '../../core/services/cast.service';
import { CharacterService } from '../../core/services/character.service';
import { ColorPaletteService } from '../../core/services/color-palette.service';
import { ElectronService } from '../../core/services/electron.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { LoggingService } from '../../core/services/logging.service';
import { MetadataService } from '../../core/services/metadata.service';
import { ModalService } from '../../core/services/modal.service';
import { NotificationService } from '../../core/services/notification.service';
import { PendingEditsService } from '../../core/services/pending-edits.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { ProjectIconService } from '../../core/services/project-icon.service';
import { ProjectService } from '../../core/services/project.service';
import { PromptService } from '../../core/services/prompt.service';
import { SkinService } from '../../core/services/skin.service';
import { ThemeService } from '../../core/services/theme.service';
import { UpdateService } from '../../core/services/update.service';
import { ZoomService } from '../../core/services/zoom.service';
import { SETTINGS_FIELD_INDEX } from '../settings/settings-field-index';
import { SettingsSearchService } from '../settings/settings-search.service';
import { MetadataManagementComponent } from './metadata-management.component';

describe('MetadataManagementComponent', () => {
  const settings = {
    defaultCategory: 'main-character', charactersFolder: 'characters', locationsFolder: 'locations',
    promptsFolder: 'prompts', housesFolder: 'houses', workflowsFolder: 'comfyui-workflows',
    knowledgeFolder: 'worldbuilding', castsFolder: 'characters/casts', namesFile: 'characters/names.md',
    imagesFolder: 'img', defaultCharacterStyle: 'default', theme: 'blue-gold', skin: 'classic',
  };

  let fixture: ComponentFixture<MetadataManagementComponent>;
  let component: MetadataManagementComponent;
  let project: BehaviorSubject<any>;
  let metadataService: any;
  let projectService: any;
  let promptService: { forceReload: jasmine.Spy };
  let houseService: { forceReloadHouses: jasmine.Spy };
  let logger: { error: jasmine.Spy; warn: jasmine.Spy };
  let toasts: { showError: jasmine.Spy };

  beforeEach(async () => {
    project = new BehaviorSubject<any>({ path: '/tmp/p', metadata: { projectName: 'The Lantern Coast', settings } });
    metadataService = {
      metadata$: new BehaviorSubject<any>({ categories: [], tags: [], settings }),
      loadMetadata: jasmine.createSpy().and.resolveTo(), updateSettings: jasmine.createSpy().and.resolveTo(),
      addCategory: jasmine.createSpy().and.resolveTo(), updateCategory: jasmine.createSpy().and.resolveTo(),
      removeCategory: jasmine.createSpy().and.resolveTo(), removeTag: jasmine.createSpy().and.resolveTo(),
    };
    projectService = {
      currentProject$: project, getCurrentProject: jasmine.createSpy().and.callFake(() => project.value),
      getCharacterStyles: () => [{ id: 'default', name: 'Default' }],
      updateMetadata: jasmine.createSpy().and.callFake(async (u: any) => project.next({ ...project.value, metadata: { ...project.value.metadata, ...u } })),
    };
    promptService = { forceReload: jasmine.createSpy().and.resolveTo() };
    houseService = { forceReloadHouses: jasmine.createSpy().and.resolveTo() };
    logger = { error: jasmine.createSpy(), warn: jasmine.createSpy() };
    toasts = { showError: jasmine.createSpy() };

    const char = (o: Partial<Character>): Character => ({ id: 'x', name: 'X', category: 'main-character', tags: [], books: [], ...o }) as Character;
    await TestBed.configureTestingModule({
      imports: [MetadataManagementComponent],
      providers: [
        { provide: MetadataService, useValue: metadataService },
        { provide: ProjectService, useValue: projectService },
        { provide: ProjectIconService, useValue: { getIconPath: () => null, iconUrl$: of(null) } },
        { provide: CharacterService, useValue: {
          forceReloadCharacters: jasmine.createSpy().and.resolveTo(),
          getReferenceCharactersSnapshot: () => [
            char({ id: 'ilse', bookCategories: { lc1: 'antagonist' }, bookTags: { lc2: ['tide-touched'] } }),
            char({ id: 'saffi', tags: ['tide-touched'] }), char({ id: 'olm', category: 'antagonist' }),
          ],
          getDraftsSnapshot: () => [char({ id: 'wren', bookTags: { lc1: ['tide-touched'] } })],
        } },
        { provide: CastService, useValue: { forceReloadCasts: jasmine.createSpy().and.resolveTo() } },
        { provide: LocationService, useValue: { forceReloadLocations: jasmine.createSpy().and.resolveTo() } },
        { provide: HouseService, useValue: houseService },
        { provide: PromptService, useValue: promptService },
        { provide: BackstageService, useValue: { loadBackstageData: jasmine.createSpy().and.resolveTo() } },
        { provide: ThemeService, useValue: { getAvailableThemes: () => [], currentTheme$: of(null), setTheme: jasmine.createSpy().and.resolveTo() } },
        { provide: SkinService, useValue: { getAvailableSkins: () => [], setSkin: jasmine.createSpy().and.resolveTo() } },
        { provide: ColorPaletteService, useValue: { palette$: of(null), getAllColors: () => [] } },
        { provide: UpdateService, useValue: { updateStatus$: of({ status: 'idle' }) } },
        { provide: ElectronService, useValue: { getVersion: () => Promise.resolve('0.0.0') } },
        { provide: ZoomService, useValue: { zoomLevel$: of(1), getZoomPercent: () => 100 } },
        { provide: PreferencesService, useValue: { getLocationDetailsSide: () => 'right', setLocationDetailsSide: () => undefined, getPlanOutlineSide: () => 'left', setPlanOutlineSide: () => undefined } },
        { provide: ModalService, useValue: {} },
        { provide: LoggingService, useValue: logger },
        { provide: NotificationService, useValue: toasts },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MetadataManagementComponent);
    component = fixture.componentInstance;
    component.activeSection = 'categories';
    spyOn<any>(component, 'loadData').and.resolveTo();
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
  });

  it('handles tag/category delete usage counts, category add/edit without folder fields, and settings search', async () => {
    const tag = { id: 'tide-touched', name: 'Tide Touched', color: '#0ff' };
    await component.deleteTag(tag);
    expect(component.deleteConfirmLabel('tag', tag.id)).toBe('Used by 3 characters. Delete?');
    await component.deleteTag(tag);
    expect(metadataService.removeTag).toHaveBeenCalledOnceWith('tide-touched');

    await component.deleteCategory({ id: 'antagonist', name: 'Antagonist', color: '#000' });
    expect(component.deleteConfirmLabel('category', 'antagonist')).toBe('Used by 2 characters. Delete?');
    await component.deleteCategory({ id: 'mentor', name: 'Mentor', color: '#111' });
    expect(component.deleteConfirmLabel('category', 'mentor')).toBe('No characters use it. Delete?');

    component.showAddCategoryForm();
    component.categoryForm.patchValue({ name: 'Hero', color: '#123456' });
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[formControlName="folderMode"]')).toBeNull();
    await component.saveCategory();
    expect(metadataService.addCategory).toHaveBeenCalledOnceWith({ name: 'Hero', color: '#123456', description: '' });

    const legacy = { id: 'hero', name: 'Hero', color: '#123456', folderMode: 'specify' as const, folderPath: 'heroes' };
    component.categories = [legacy];
    component.showEditCategoryForm(legacy);
    component.categoryForm.patchValue({ name: 'Heroes' });
    await component.saveCategory();
    expect(metadataService.updateCategory).toHaveBeenCalledOnceWith('hero', { name: 'Heroes', color: '#123456', description: '' });

    const search = TestBed.inject(SettingsSearchService);
    const field = SETTINGS_FIELD_INDEX.find(f => f.id === 'categories')!;
    search.setQuery('folder mode');
    expect(search.matches(field.label, ...field.keywords)).toBeFalse();
  });

  it('flushes pending autosaves on leave/flushAll, normalizes blanks, and reports invalid or rejected values', fakeAsync(() => {
    const pendingEdits = TestBed.inject(PendingEditsService);
    component.projectNameControl.setValue('Renamed');
    component.settingsForm.patchValue({ promptsFolder: 'prompt-lib', housesFolder: 'noble', workflowsFolder: 'wf', knowledgeFolder: 'notes' });
    tick(200);
    let flushed = false;
    void pendingEdits.flushAll().then(() => (flushed = true));
    flushMicrotasks();
    expect(flushed).toBeTrue();
    expect(projectService.updateMetadata).toHaveBeenCalledOnceWith({ projectName: 'Renamed' });
    expect(promptService.forceReload).toHaveBeenCalledTimes(1);
    expect(houseService.forceReloadHouses).toHaveBeenCalledTimes(1);

    // Blank normalization + in-flight save wait on destroy
    let finishWrite!: () => void;
    projectService.updateMetadata.and.returnValue(new Promise<void>(r => (finishWrite = r)));
    component.projectNameControl.setValue('Renamed 2');
    component.settingsForm.patchValue({ housesFolder: '  ', workflowsFolder: '', knowledgeFolder: ' ' });
    tick(200);
    fixture.destroy();
    let done = false;
    void pendingEdits.flushAll().then(() => (done = true));
    flushMicrotasks();
    expect(done).toBeFalse();
    finishWrite();
    flushMicrotasks();
    expect(done).toBeTrue();
    expect(metadataService.updateSettings.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({ housesFolder: 'houses', workflowsFolder: 'comfyui-workflows', knowledgeFolder: 'worldbuilding' }),
    );

    // Invalid + rejected folder on destroy
    const f2 = TestBed.createComponent(MetadataManagementComponent);
    spyOn<any>(f2.componentInstance, 'loadData').and.resolveTo();
    f2.detectChanges();
    f2.componentInstance.projectNameControl.setValue('');
    f2.componentInstance.settingsForm.patchValue({ promptsFolder: 'x'.repeat(201) });
    tick(200);
    f2.destroy();
    flushMicrotasks();
    expect(toasts.showError).toHaveBeenCalledWith('Project name not saved: it is empty or too long.');
    expect(toasts.showError).toHaveBeenCalledWith('Settings not saved: a field has an invalid value.');

    metadataService.updateSettings.and.rejectWith(new Error('Invalid (..)'));
    const f3 = TestBed.createComponent(MetadataManagementComponent);
    spyOn<any>(f3.componentInstance, 'loadData').and.resolveTo();
    f3.detectChanges();
    f3.componentInstance.settingsForm.patchValue({ promptsFolder: '../outside' });
    tick(200);
    f3.destroy();
    flushMicrotasks();
    expect(logger.error).toHaveBeenCalledWith('Failed to save settings:', jasmine.any(Error));
  }));
});
