import { Location } from '@angular/common';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormBuilder, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { provideRouter, Router, RouterLink, withHashLocation } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, Subject } from 'rxjs';
import { Character } from '../../core/interfaces';
import {
  AiService, CharacterService, ElectronService, FileWatcherService,
  ImageGenerationService, ImagePickerService, LocationService, LoggingService,
  MetadataHelperService, MetadataService, NotificationService, ProjectService,
} from '../../core/services';
import { CharacterDuplicateService } from '../../core/services/character-duplicate.service';
import { HouseService } from '../../core/services/house.service';
import { ModalService } from '../../core/services/modal.service';
import { WikiLinkRenameService } from '../../core/services/wiki-link-rename.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { TrashStagingError } from '../../core/trash/trash-record-id';
import { MarkdownEditorComponent } from '../../shared/markdown-editor/markdown-editor.component';
import { buildCharacterDeleteMessage, CharacterDeleteMessageDeps } from './character-delete-message.utils';
import { CharacterDetailComponent } from './character-detail.component';

describe('buildCharacterDeleteMessage', () => {
  it('formats character/draft references, handles empty names, and falls back on count error', async () => {
    const countCharacterReferences = jasmine.createSpy('countCharacterReferences');
    const loggerError = jasmine.createSpy('error');
    const deps: CharacterDeleteMessageDeps = { characterService: { countCharacterReferences } as any, logger: { error: loggerError } as any };

    countCharacterReferences.and.resolveTo({
      houses: [{ id: 'h1', name: 'House Stark' }], casts: [{ id: 'c1', name: 'Main Cast' }],
      pinboards: [], plotBoards: [], prompts: [{ id: 'a.md', name: 'Mara Vell' }, { id: 'b.md', name: 'Mara young' }],
    });
    const full = await buildCharacterDeleteMessage('Jon Snow', 'char-1', false, deps);
    expect(full).toContain('delete "Jon Snow"');
    expect(full).toContain('1 house: House Stark');
    expect(full).toContain('1 cast: Main Cast');
    expect(full).toContain('• 2 prompts: Mara Vell, Mara young');
    expect(full).toContain('plot threads and prompts come back only with Undo');

    countCharacterReferences.and.resolveTo({ houses: [], casts: [], pinboards: [], plotBoards: [], prompts: [{ id: 'd.md', name: 'Draft' }] });
    expect(await buildCharacterDeleteMessage('Draft', 'draft-1', true, deps)).toContain('This draft will be removed from:\n• 1 prompt: Draft');

    countCharacterReferences.and.resolveTo({ houses: [], casts: [], pinboards: [], plotBoards: [] });
    const unnamed = await buildCharacterDeleteMessage('', 'char-1', false, deps);
    expect(unnamed).toContain('delete "Unnamed draft"');
    expect(unnamed).not.toContain('will be removed from:');

    countCharacterReferences.and.rejectWith(new Error('Service error'));
    const fallback = await buildCharacterDeleteMessage('Jon Snow', 'char-1', false, deps);
    expect(fallback).toContain('You can undo for 15 seconds.');
    expect(fallback).not.toContain('will be removed from:');
    expect(loggerError).toHaveBeenCalledWith('Failed to count character references', jasmine.any(Error));
  });
});

describe('CharacterDetailComponent', () => {
  const fb = new FormBuilder();

  function createUnit(overrides: Record<string, any> = {}) {
    const characterService = jasmine.createSpyObj('CharacterService', [
      'updateCharacter', 'saveBookPage', 'promoteDraft', 'createDraft', 'moveToDraft',
      'deleteCharacter', 'countCharacterReferences', 'getBookPageFilePath', 'getBookPageContent',
    ]);
    const notification = jasmine.createSpyObj('NotificationService', ['showSuccess', 'showError', 'showWarning']);
    const modal = { confirm: jasmine.createSpy('confirm').and.resolveTo(true) };
    const router = jasmine.createSpyObj('Router', ['navigate', 'navigateByUrl']);
    const imagePickerService = jasmine.createSpyObj('ImagePickerService', ['handleNavigationAway', 'open', 'close']);
    imagePickerService.handleNavigationAway.and.returnValue(true);
    router.navigate.and.resolveTo(true);
    router.navigateByUrl.and.resolveTo(true);
    characterService.countCharacterReferences.and.resolveTo({ houses: [], casts: [], pinboards: [], plotBoards: [] });
    characterService.saveBookPage.and.resolveTo();
    characterService.getBookPageFilePath.and.returnValue('/project/characters/ada/ada.b1.md');
    const character = { id: 'ada', name: 'Ada', filePath: '/project/characters/ada/ada.md', books: ['b1'] };
    characterService.updateCharacter.and.resolveTo(character);

    const component: any = Object.assign(Object.create(CharacterDetailComponent.prototype), {
      fb, character, currentProject: { path: '/project' },
      characterForm: fb.group({ name: ['Ada'], category: ['person'], tags: [[]], books: [['b1']], content: ['General'] }),
      isEditing: true, isDraftMode: false, isLoreMode: false, isSaving: false, activeContentTab: 'main',
      bookPageData: { b1: { exists: true, content: 'New book notes' } }, bookPageOriginalContent: { b1: 'Old book notes' },
      externalMainConflict: false, externalBookConflicts: new Set<string>(),
      aliases: [], aliasDraft: '', bookCategoriesMap: {}, bookTagsMap: {}, bookThumbnailsMap: {}, thumbnailsMap: {}, leavePrompt: null,
      linkRename: { run: async (_o: unknown, _n: string, _r: string, save: () => Promise<unknown>) => save() },
      characterService, notificationService: notification, modalService: modal, router, imagePickerService,
      logger: jasmine.createSpyObj('LoggingService', ['error']), cdr: jasmine.createSpyObj('ChangeDetectorRef', ['markForCheck']),
      ...overrides,
    });
    return { component: component as CharacterDetailComponent, characterService, notification, modal, router, imagePickerService };
  }

  it('validates Lore vs Character forms and serializes born, died and residence rows', () => {
    const { component } = createUnit({ isLoreMode: true });
    component.characterForm = (component as any).createForm();
    component.characterForm.patchValue({ name: 'Founder' });
    expect(component.characterForm.valid).toBeTrue();
    component.setLoreMode(false);
    expect(component.characterForm.valid).toBeFalse();
    component.characterForm.patchValue({ category: 'person', born: ' 312 ', died: '' });
    component.residence = [{ from: '312', place: 'saltmere' }, { from: '322', place: 'undertide', note: ' lost ' }, { from: '330', place: '' }];
    const data = (component as any).buildFormData();
    expect(data.lore).toBeFalse();
    expect(data.born).toBe('312');
    expect(data.died).toBeUndefined();
    expect(data.residence).toEqual([{ from: '312', place: 'saltmere' }, { from: '322', place: 'undertide', note: 'lost' }]);
    component.setLoreMode(true);
    expect((component as any).buildFormData().lore).toBeTrue();
    component.characterForm.patchValue({ name: '' });
    expect(component.characterForm.valid).toBeFalse();
  });

  it('saves book pages on submit, keeps edits on write failure, and blocks external conflicts', async () => {
    const ok = createUnit();
    await ok.component.onSubmit();
    expect(ok.characterService.saveBookPage).toHaveBeenCalledOnceWith('ada', 'b1', 'New book notes');
    expect(ok.component.bookPageOriginalContent['b1']).toBe('New book notes');
    expect(ok.router.navigate).toHaveBeenCalled();

    const fail = createUnit();
    fail.characterService.saveBookPage.and.rejectWith(new Error('Disk full'));
    await fail.component.onSubmit();
    expect(fail.component.bookPageOriginalContent['b1']).toBe('Old book notes');
    expect(fail.notification.showError).toHaveBeenCalled();
    expect(fail.router.navigate).not.toHaveBeenCalled();

    const conflict = createUnit();
    conflict.component.externalBookConflicts.add('b1');
    await conflict.component.onSubmit();
    expect(conflict.characterService.updateCharacter).not.toHaveBeenCalled();
    expect(conflict.characterService.saveBookPage).not.toHaveBeenCalled();
  });

  it('promotes drafts and switches Character/Lore/Draft collections with history replacement and guards', async () => {
    // Draft -> Lore without category saves book page first & ignores departing reload
    const lore = createUnit({ isDraftMode: true });
    lore.component.characterForm.patchValue({ category: '' });
    lore.characterService.promoteDraft.and.resolveTo({ id: 'ada', name: 'Ada', lore: true });
    lore.characterService.getDraftById = jasmine.createSpy('getDraftById');
    lore.router.navigate.and.callFake(async () => { await (lore.component as any).loadCharacter('ada'); return true; });
    await lore.component.convertDraft('lore');
    expect(lore.characterService.saveBookPage).toHaveBeenCalledBefore(lore.characterService.promoteDraft);
    expect(lore.characterService.getDraftById).not.toHaveBeenCalled();
    expect(lore.router.navigate.calls.allArgs()).toEqual([
      [['/characters'], { queryParams: { lore: 'true' }, replaceUrl: true }], [['/character', 'ada']],
    ]);

    // Missing category blocks Characters; external conflict blocks Lore; failed promote keeps new draft open
    const blocked = createUnit({ isDraftMode: true });
    blocked.component.characterForm.patchValue({ category: '' });
    await blocked.component.convertDraft('characters');
    blocked.component.externalBookConflicts.add('b1');
    await blocked.component.convertDraft('lore');
    expect(blocked.notification.showError).toHaveBeenCalledTimes(2);
    expect(blocked.characterService.promoteDraft).not.toHaveBeenCalled();

    const retry = createUnit({ isDraftMode: true, isEditing: false, character: null });
    retry.characterService.createDraft.and.resolveTo({ id: 'new-draft', name: 'Ada' });
    retry.characterService.promoteDraft.and.rejectWith(new Error('Move failed'));
    await retry.component.convertDraft('lore');
    expect((retry.component.character as any)?.id).toBe('new-draft');
    expect(retry.component.isEditing).toBeTrue();

    // Character <-> Lore replaces history; setCollection defers draft/promote until submit
    const toLore = createUnit({ isLoreMode: true });
    await toLore.component.onSubmit();
    expect(toLore.router.navigate).toHaveBeenCalledOnceWith(['/characters'], { queryParams: { lore: 'true' }, replaceUrl: true });

    const toChars = createUnit({ isLoreMode: false });
    toChars.component.character = { ...toChars.component.character, lore: true } as any;
    await toChars.component.onSubmit();
    expect(toChars.router.navigate).toHaveBeenCalledOnceWith(['/characters'], { queryParams: undefined, replaceUrl: true });

    const toDraft = createUnit();
    toDraft.characterService.moveToDraft.and.resolveTo({ id: 'ada', name: 'Ada' });
    toDraft.component.setCollection('draft');
    expect(toDraft.characterService.moveToDraft).not.toHaveBeenCalled();
    await toDraft.component.onSubmit();
    expect(toDraft.characterService.saveBookPage).toHaveBeenCalledBefore(toDraft.characterService.moveToDraft);
    expect(toDraft.router.navigate).toHaveBeenCalledOnceWith(['/characters'], { queryParams: { drawer: 'true' }, replaceUrl: true });

    const draftPick = createUnit({ isDraftMode: true });
    draftPick.characterService.promoteDraft.and.resolveTo({ id: 'ada', name: 'Ada', lore: true });
    draftPick.component.setCollection('lore');
    await draftPick.component.onSubmit();
    expect(draftPick.characterService.promoteDraft).toHaveBeenCalledOnceWith('ada', 'lore');

    const draftStay = createUnit({ isDraftMode: true });
    draftStay.component.setCollection('characters');
    draftStay.component.setCollection('draft');
    await draftStay.component.onSubmit();
    expect(draftStay.characterService.promoteDraft).not.toHaveBeenCalled();
    expect(draftStay.characterService.updateCharacter).toHaveBeenCalled();
  });

  it('handles external file conflicts/refreshes, delete errors, and description wiki links', async () => {
    const { component, characterService, notification, router, modal } = createUnit({
      bookPageData: { b1: { exists: true, content: 'old' } }, bookPageOriginalContent: { b1: 'old' },
    });
    component.characterForm.markAsDirty();
    const reload = spyOn(component as any, 'loadCharacter').and.resolveTo();
    await (component as any).handleExternalFileChange({ type: 'change', path: '/project/characters/ada/ada.md' });
    await component.onSubmit();
    expect(component.externalMainConflict).toBeTrue();
    expect(reload).not.toHaveBeenCalled();
    expect(characterService.updateCharacter).not.toHaveBeenCalled();

    characterService.getBookPageContent.and.resolveTo('from Obsidian');
    await (component as any).handleExternalFileChange({ type: 'change', path: '/project/characters/ada/ada.b1.md' });
    expect(component.bookPageData['b1'].content).toBe('from Obsidian');
    component.bookPageData['b1'].content = 'mine';
    await (component as any).handleExternalFileChange({ type: 'change', path: '/project/characters/ada/ada.b1.md' });
    expect(component.externalBookConflicts.has('b1')).toBeTrue();

    notification.showError.calls.reset();
    characterService.deleteCharacter.and.rejectWith(new Error('No project'));
    await component.deleteCharacter();
    expect(notification.showError).toHaveBeenCalledOnceWith('No project');
    notification.showError.calls.reset();
    characterService.deleteCharacter.and.rejectWith(new TrashStagingError('already toasted'));
    await component.deleteCharacter();
    expect(notification.showError).not.toHaveBeenCalled();

    component.characterForm.markAsPristine();
    modal.confirm.calls.reset();
    for (const href of ['#/character?name=New&fromLink=1', '#/character/ben', '#/character-draft/d1', '#/house/h1', '#/location/l1']) {
      await component.openDescriptionLink(href);
      expect(router.navigateByUrl).toHaveBeenCalledWith(href.slice(1));
    }
    expect(modal.confirm).not.toHaveBeenCalled();
    router.navigateByUrl.calls.reset();
    await component.openDescriptionLink('#/character/ada');
    await component.openDescriptionLink('https://example.com');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('guards unsaved edits via modal (never window.confirm) and allows single concurrent Duplicate', async () => {
    const { component, modal, imagePickerService } = createUnit({ hasAnyBookPageDirty: jasmine.createSpy().and.returnValue(false) });
    const native = spyOn(window, 'confirm');
    expect((component as any).beforeUnload).toBeUndefined();
    expect(component.canLeave()).toBeTrue();
    imagePickerService.handleNavigationAway.and.returnValue(false);
    expect(component.canLeave()).toBeFalse();
    imagePickerService.handleNavigationAway.and.returnValue(true);
    component.isSaving = true;
    expect(component.canLeave()).toBeFalse();
    component.isSaving = false;

    component.characterForm.markAsDirty();
    modal.confirm.and.resolveTo(false);
    expect(await component.canLeave()).toBeFalse();
    expect(native).not.toHaveBeenCalled();
    expect(await component.canLeave(true)).toBeFalse();
    expect(modal.confirm).toHaveBeenCalledWith(jasmine.stringContaining('read-only'), 'Discard Changes', jasmine.objectContaining({ confirmText: 'Discard and close' }));
    modal.confirm.and.resolveTo(true);
    expect(await component.canLeave()).toBeTrue();

    component.characterForm.markAsPristine();
    (component.hasAnyBookPageDirty as jasmine.Spy).and.returnValue(true);
    modal.confirm.calls.reset();
    modal.confirm.and.returnValue(new Promise(() => {}));
    expect(component.canLeave()).toBe(component.canLeave());
    expect(modal.confirm).toHaveBeenCalledTimes(1);

    const dup = createUnit({ hasAnyBookPageDirty: () => false, character: { id: 'd1', name: '', draft: true } });
    const guardStates: Array<boolean | Promise<boolean>> = [];
    let release!: () => void;
    const duplicate = jasmine.createSpy('duplicate').and.callFake(async () => {
      guardStates.push(dup.component.canLeave());
      await new Promise<void>(r => (release = r));
      return null;
    });
    (dup.component as any).characterDuplicate = { duplicate };
    const first = dup.component.duplicateCharacter();
    await dup.component.duplicateCharacter();
    release();
    await first;
    expect(guardStates).toEqual([true]);
    expect(duplicate).toHaveBeenCalledTimes(1);
    expect(dup.component.isDuplicating).toBeFalse();
  });

  it('opens image picker for missing styles and ignores stale book preview responses', async () => {
    const open = jasmine.createSpy().and.resolveTo(undefined);
    const getFileStats = jasmine.createSpy().and.callFake(async (p: string) =>
      p === '/project/images/main.png' ? { success: true, stats: { isFile: true } } : { success: false });
    const { component } = createUnit({
      styleSelectionRequest: 0, selectedStyleId: 'realistic', activeContentTab: 'first',
      thumbnailsMap: { realistic: 'images/main.png', ink: 'images/deleted.png' },
      bookThumbnailsMap: { first: { watercolor: 'images/missing.png' } },
      writeProtection: { readOnlyPath: null }, imagePickerService: { open, close: jasmine.createSpy(), snapshot: {} },
      electronService: { getFileStats }, getCharacterProjectRelativeDirectory: () => 'characters/example',
      refreshThumbnailPreviews: jasmine.createSpy().and.resolveTo(undefined),
    });

    for (const styleId of ['sketch', 'ink', 'watercolor']) {
      open.calls.reset();
      await component.selectStyle(styleId);
      expect(open).toHaveBeenCalledTimes(1);
      expect(component.selectedStyleId).toBe('realistic');
      component.closeImagePicker();
    }
    await component.selectStyle('sketch');
    component.onImageSelected({ relativePath: 'images/sketch.png' } as any);
    expect(component.selectedStyleId).toBe('sketch');
    expect(component.bookThumbnailsMap['first']['sketch']).toBe('[[images/sketch.png]]');

    open.calls.reset();
    await component.selectStyle('realistic');
    expect(component.selectedStyleId).toBe('realistic');
    expect(open).not.toHaveBeenCalled();

    let finishFirst!: (v: string) => void;
    const prev = createUnit({
      thumbnailPreviewRequest: 0, thumbnailPreviewUrls: new Map([['realistic', 'old']]),
      characterStyles: [{ id: 'realistic', name: 'Realistic' }],
      thumbnailsMap: { realistic: 'images/main.png' }, bookThumbnailsMap: { first: { realistic: 'images/first.png' } },
      electronService: { getImageAsDataUrl: (p: string) => p.endsWith('/first.png') ? new Promise<string>(r => { finishFirst = r; }) : Promise.resolve('main-picture') },
    });
    const firstLoad = prev.component.refreshThumbnailPreviews('first');
    expect(prev.component.thumbnailPreviewUrls.size).toBe(0);
    await prev.component.refreshThumbnailPreviews('second');
    finishFirst('late-first-book');
    await firstLoad;
    expect(prev.component.getStylePreviewUrl('realistic')).toBe('main-picture');
  });
});

describe('CharacterDetailComponent UI & routing', () => {
  const project = { path: '/test-project', metadata: { settings: {} } };
  let source: Character;
  let copy: Character;

  async function setupRouter() {
    source = { id: 'source', name: 'Saffi Reed', category: '', tags: [], books: [] } as unknown as Character;
    copy = { ...source, id: 'copy', name: 'Saffi Reed (copy)' };
    await TestBed.configureTestingModule({
      imports: [CharacterDetailComponent],
      providers: [
        provideRouter([
          { path: 'characters', component: CharacterDetailComponent },
          { path: 'character/:id', component: CharacterDetailComponent },
          { path: 'character-draft/:id', component: CharacterDetailComponent, data: { draft: true } },
        ], withHashLocation()),
        { provide: CharacterService, useValue: {
          getCharacterById: (id: string) => id === copy.id ? copy : source, getDraftById: (id: string) => id === copy.id ? copy : source,
          refreshCharacter: async (id: string) => id === copy.id ? copy : source, duplicateCharacter: async () => copy, getRecordNames: () => [source.name],
        } },
        { provide: ProjectService, useValue: {
          currentProject$: of(project), getCurrentProject: () => project, getCategories: () => [], getTags: () => [],
          getCharacterStyles: () => [], getDefaultCharacterStyle: () => '', getLastCharacterListStyle: () => null,
        } },
        { provide: LocationService, useValue: { getLocations: () => of([]), loadLocations: async () => {}, getLocationsSnapshot: () => [] } },
        { provide: HouseService, useValue: { loadHouses: async () => {}, getSnapshot: () => [] } },
        { provide: WikiLinkTargetsService, useValue: { targets$: () => of({ resolve: () => null, suggestions: [] }) } },
        { provide: WikiLinkRenameService, useValue: {} },
        { provide: FileWatcherService, useValue: { fileChanges$: new Subject() } },
        { provide: AiService, useValue: { getAiSettings: () => of(null) } },
        { provide: MetadataService, useValue: { getBooks: () => [] } },
        { provide: ElectronService, useValue: { setBrowserNavigationInterception: () => {} } },
        { provide: ImagePickerService, useValue: { close: () => {} } },
        ...[LoggingService, NotificationService, ImageGenerationService, MetadataHelperService, ModalService]
          .map(provide => ({ provide, useValue: { showSuccess: () => {}, showError: (m: string) => fail(m), error: () => {} } })),
      ],
    }).overrideComponent(CharacterDetailComponent, {
      set: { imports: [FormsModule, ReactiveFormsModule, RouterLink, MarkdownEditorComponent], schemas: [NO_ERRORS_SCHEMA] },
    }).compileComponents();
  }

  async function settle(harness: RouterTestingHarness): Promise<void> {
    for (let i = 0; i < 2; i++) { harness.detectChanges(); await new Promise<void>(r => setTimeout(r, 0)); await harness.fixture.whenStable(); }
    harness.detectChanges();
  }

  it('preserves #name focus across async load and resets book portrait overrides', async () => {
    await setupRouter();
    spyOn(CharacterDetailComponent.prototype, 'ngOnInit').and.stub();
    const fixture = TestBed.createComponent(CharacterDetailComponent);
    const component = fixture.componentInstance;
    component.currentProject = project as any;
    fixture.autoDetectChanges();
    await fixture.whenStable();

    const input = fixture.nativeElement.querySelector('#name') as HTMLInputElement;
    input.focus();
    await new Promise<void>(r => setTimeout(() => {
      component.characterForm.patchValue({ name: 'Ada', category: 'lead', tags: ['brave'], content: 'Loaded description' });
      component.categories = [{ id: 'lead', name: 'Lead', color: '#3498db' }];
      component.tags = [{ id: 'brave', name: 'Brave', color: '#3498db' }];
      component.selectedStyleId = 'portrait';
      component.thumbnailPreviewUrls.set('portrait', 'data:image/png;base64,iVBORw0KGgo=');
      (component as any).cdr.markForCheck();
      r();
    }, 0));
    await fixture.whenStable();

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('Ada');
    expect(fixture.nativeElement.querySelector('.hero-thumb img')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#content .cm-content').textContent).toContain('Loaded description');

    Object.assign(component, {
      books: [{ id: 'first', name: 'First book', color: '#3498db' }],
      contentTabs: [{ id: 'main', label: 'General' }, { id: 'first', label: 'First book' }],
      activeContentTab: 'first', thumbnailsMap: { portrait: 'main.png' }, bookThumbnailsMap: { first: { portrait: 'first.png' } },
    });
    spyOn(component, 'getBookName').and.returnValue('First book');
    spyOn(component, 'refreshThumbnailPreviews').and.resolveTo();
    (component as any).cdr.markForCheck();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.portrait-scope').textContent).toContain('Picture for First book');
    (fixture.nativeElement.querySelector('.portrait-scope button') as HTMLButtonElement).click();
    (component as any).cdr.markForCheck();
    fixture.detectChanges();
    expect(component.bookThumbnailsMap['first']).toBeUndefined();
    expect(fixture.nativeElement.querySelector('.portrait-scope').textContent).toContain('Using main picture');
  });

  it('shows duplicate notices across page/service actions, retains across routes, and never resurrects after dismissal', async () => {
    await setupRouter();
    const harness = await RouterTestingHarness.create();
    const note = () => harness.routeNativeElement!.querySelector('.duplicate-note');

    const page = await harness.navigateByUrl('/character/source', CharacterDetailComponent);
    await settle(harness);
    await page.duplicateCharacter();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/character/copy');
    expect(note()?.textContent).toContain('Copy of Saffi Reed');
    const location = TestBed.inject(Location);
    expect((location.getState() as any).duplicatedFrom).toBe(source.name);

    const input = harness.routeNativeElement!.querySelector('#name') as HTMLInputElement;
    input.blur();
    await (harness.routeDebugElement!.componentInstance as any).loadCharacter('copy');
    await settle(harness);
    expect(note()).not.toBeNull();
    expect(document.activeElement).not.toBe(input);

    await harness.navigateByUrl('/characters');
    await settle(harness);
    await harness.navigateByUrl('/character/copy');
    await settle(harness);
    expect(note()?.textContent).toContain('Copy of Saffi Reed');

    (note()!.querySelector('button') as HTMLButtonElement).click();
    await settle(harness);
    expect(note()).toBeNull();
    expect((location.getState() as any).duplicatedFrom).toBeUndefined();

    await TestBed.inject(Router).navigate(['/character', 'copy'], { state: { duplicatedFrom: source.name } });
    await settle(harness);
    expect(note()).toBeNull();

    source = { ...source, draft: true };
    copy = { ...copy, id: 'copy-draft', draft: true };
    await harness.navigateByUrl('/character-draft/source');
    await settle(harness);
    await TestBed.inject(CharacterDuplicateService).duplicate(source);
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe('/character-draft/copy-draft');
    expect(note()?.textContent).toContain('Copy of Saffi Reed');
  });
});
