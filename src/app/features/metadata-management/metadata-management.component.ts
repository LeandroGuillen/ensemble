import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';
import { NotificationService } from '../../core/services/notification.service';
import { Component, Input, OnChanges, OnDestroy, OnInit, SimpleChanges, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormControl, FormGroup, Validators } from '@angular/forms';
import { debounceTime, tap } from 'rxjs';
import { MetadataService } from '../../core/services/metadata.service';
import { LoggingService } from '../../core/services/logging.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectIconService } from '../../core/services/project-icon.service';
import { CharacterService } from '../../core/services/character.service';
import { CastService } from '../../core/services/cast.service';
import { LocationService } from '../../core/services/location.service';
import { HouseService } from '../../core/services/house.service';
import { PromptService } from '../../core/services/prompt.service';
import { BackstageService } from '../../core/services/backstage.service';
import { ThemeService } from '../../core/services/theme.service';
import { SkinService } from '../../core/services/skin.service';
import { ColorPaletteService } from '../../core/services/color-palette.service';
import { UpdateService, UpdateStatus } from '../../core/services/update.service';
import { ElectronService } from '../../core/services/electron.service';
import { ZoomService } from '../../core/services/zoom.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { ModalService } from '../../core/services/modal.service';
import { PendingEditsService } from '../../core/services/pending-edits.service';
import { Category, Tag, ProjectSettings, CharacterStyle } from '../../core/interfaces/project.interface';
import { Theme } from '../../core/interfaces/theme.interface';
import { Character } from '../../core/interfaces/character.interface';
import { Skin } from '../../core/interfaces/skin.interface';
import { DEFAULT_SKIN_ID } from '../../core/skins';
import { ColorPaletteConfig } from '../../core/interfaces/color-palette.interface';
import { BASE_COLOR_NAMES } from '../../core/interfaces/color-palette.interface';
import { DEFAULT_BASE_COLORS } from '../../core/utils/color-palette.utils';
import { slugify } from '../../core/utils/slug.utils';
import { characterUsesCategory, characterUsesTag } from '../../core/utils/character-category.utils';
import { requireProject } from '../../core/utils/project.utils';
import {
  DEFAULT_CHARACTER_STYLE_ID,
  DEFAULT_HOUSES_FOLDER,
  DEFAULT_KNOWLEDGE_FOLDER,
  DEFAULT_WORKFLOWS_FOLDER,
} from '../../core/constants/project.constants';
import type { SettingsSectionId } from '../settings/settings-section';
import { SettingsSearchableDirective } from '../settings/settings-searchable.directive';

interface CategoryFormData {
  name: string;
  color: string;
  description?: string;
}

interface TagFormData {
  name: string;
  color: string;
}

type DeleteTargetKind = 'category' | 'tag' | 'character-style';

interface PendingDelete {
  kind: DeleteTargetKind;
  id: string;
  /** Characters (including Lore and drafts) using the category or tag. */
  usedBy?: number;
}

@Component({
    selector: 'app-metadata-management',
    imports: [ProjectReadOnlyDirective, FormsModule, ReactiveFormsModule, SettingsSearchableDirective, DragDropModule],
    templateUrl: './metadata-management.component.html',
    styleUrls: ['./metadata-management.component.scss']
})
export class MetadataManagementComponent implements OnInit, OnChanges, OnDestroy {
  private readonly toasts = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly projectIconService = inject(ProjectIconService);
  private readonly pendingEdits = inject(PendingEditsService);
  /** Edited but not yet saved (the 600 ms autosave debounce is still running). */
  private settingsEditPending = false;
  private projectNameEditPending = false;
  private projectNameSave: Promise<void> = Promise.resolve();
  private unregisterPendingEdits: (() => void) | null = null;

  /** Project identity (General → Project): name and sidebar icon. */
  readonly projectNameControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(200)],
  });
  projectIconUrl: string | null = null;
  projectIconPath: string | null = null;
  changingProjectIcon = false;

  /** Which settings panel section to render (driven by parent Settings page). */
  @Input() activeSection: SettingsSectionId = 'general';
  
  categories: Category[] = [];
  tags: Tag[] = [];
  settings: ProjectSettings | null = null;
  characterStyles: CharacterStyle[] = [];
  newCharacterStyleName = '';
  /** Draft rename values keyed by style id (committed on blur). */
  characterStyleNameDrafts: Record<string, string> = {};
  availableThemes: Theme[] = [];
  currentTheme: Theme | null = null;
  availableSkins: Skin[] = [];
  
  // Color palette management
  colorPalette: ColorPaletteConfig | null = null;
  baseColorNames = BASE_COLOR_NAMES;
  editingBaseColorIndex: number | null = null;
  newExtraColor = '';
  colorPaletteExpanded = true;

  // Form states
  showCategoryForm = false;
  showTagForm = false;
  showCharacterStyleForm = false;
  editingCategory: Category | null = null;
  editingTag: Tag | null = null;

  // Forms
  categoryForm: FormGroup;
  tagForm: FormGroup;
  settingsForm: FormGroup;
  
  // Loading states
  loading = false;
  saving = false;
  savingSettings = false;
  private settingsSaveChain: Promise<void> = Promise.resolve();
  
  // Error handling
  pendingDelete: PendingDelete | null = null;
  private pendingDeleteTimeout: ReturnType<typeof setTimeout> | null = null;

  // Update checking
  updateStatus: UpdateStatus = { status: 'idle' };
  checkingForUpdates = false;
  currentVersion = '—';

  zoomPercent = 100;
  planOutlineSide: 'left' | 'right' = 'left';
  locationDetailsSide: 'left' | 'right' = 'right';

  // Color presets - uses the shared color palette
  colorPresets: string[] = [];

  constructor(
    private metadataService: MetadataService,
    private projectService: ProjectService,
    private characterService: CharacterService,
    private castService: CastService,
    private locationService: LocationService,
    private houseService: HouseService,
    private promptService: PromptService,
    private backstageService: BackstageService,
    private themeService: ThemeService,
    private skinService: SkinService,
    private colorPaletteService: ColorPaletteService,
    private updateService: UpdateService,
    private electronService: ElectronService,
    public zoomService: ZoomService,
    private fb: FormBuilder,
    private logger: LoggingService
    , private modalService: ModalService,
    private preferences: PreferencesService
  ) {
    this.categoryForm = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(100)]],
      color: [DEFAULT_BASE_COLORS[0], [Validators.required, Validators.pattern(/^#[0-9A-Fa-f]{6}$/)]],
      description: ['', [Validators.maxLength(500)]]
    });

    this.tagForm = this.fb.group({
      name: ['', [Validators.required, Validators.maxLength(100)]],
      color: [DEFAULT_BASE_COLORS[2], [Validators.required, Validators.pattern(/^#[0-9A-Fa-f]{6}$/)]]
    });

    this.settingsForm = this.fb.group({
      defaultCategory: ['', Validators.required],
      charactersFolder: ['', [Validators.maxLength(200)]],
      locationsFolder: ['', [Validators.maxLength(200)]],
      promptsFolder: ['', [Validators.maxLength(200)]],
      housesFolder: ['', [Validators.maxLength(200)]],
      workflowsFolder: ['', [Validators.maxLength(200)]],
      knowledgeFolder: ['', [Validators.maxLength(200)]],
      castsFolder: ['', [Validators.maxLength(200)]],
      namesFile: ['', [Validators.maxLength(500)]],
      imagesFolder: ['', [Validators.maxLength(200)]],
      defaultCharacterStyle: [''],
      theme: [''],
      skin: ['']
    });
  }

  setLocationDetailsSide(side: 'left' | 'right'): void {
    this.locationDetailsSide = side;
    this.preferences.setLocationDetailsSide(side);
  }

  setPlanOutlineSide(side: 'left' | 'right'): void {
    this.planOutlineSide = side;
    this.preferences.setPlanOutlineSide(side);
  }

  ngOnInit(): void {
    void this.loadCurrentVersion();

    // Load available themes
    this.availableThemes = this.themeService.getAvailableThemes();
    this.availableSkins = this.skinService.getAvailableSkins();
    
    // Subscribe to current theme changes
    this.themeService.currentTheme$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(theme => {
        this.currentTheme = theme;
      });
    
    // Subscribe to color palette changes
    this.colorPaletteService.palette$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(palette => {
        this.colorPalette = palette;
        if (palette) {
          this.colorPresets = this.colorPaletteService.getAllColors();
        }
      });
    
    // Subscribe to zoom level (for display in General settings)
    this.zoomService.zoomLevel$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.zoomPercent = this.zoomService.getZoomPercent();
      });
    this.zoomPercent = this.zoomService.getZoomPercent();
    this.planOutlineSide = this.preferences.getPlanOutlineSide();
    this.locationDetailsSide = this.preferences.getLocationDetailsSide();

    // Subscribe to update status changes
    this.updateService.updateStatus$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(status => {
        this.updateStatus = status;
        if (status.currentVersion) {
          this.currentVersion = status.currentVersion;
        }
        // Reset checking flag when status changes from checking
        if (status.status !== 'checking') {
          this.checkingForUpdates = false;
        }
      });
    
    this.loadData();
    
    // Subscribe to metadata changes
    this.metadataService.metadata$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(metadata => {
        if (metadata) {
          this.categories = metadata.categories;
          this.tags = metadata.tags;
          this.settings = metadata.settings;
          this.characterStyles = this.projectService.getCharacterStyles();
          this.updateSettingsForm();
        }
      });

    this.settingsForm.valueChanges
      .pipe(
        tap(() => (this.settingsEditPending = true)),
        debounceTime(600),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {
        void this.savePendingSettings();
      });

    this.projectService.currentProject$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(project => {
        const name = project?.metadata?.projectName ?? '';
        if (name !== this.projectNameControl.value.trim()) {
          this.projectNameControl.setValue(name, { emitEvent: false });
        }
        this.projectIconPath = this.projectIconService.getIconPath();
      });
    this.projectNameControl.valueChanges
      .pipe(
        tap(() => (this.projectNameEditPending = true)),
        debounceTime(600),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => void this.savePendingProjectName());
    // Quit / reload / project switch save edits still inside the debounce window.
    this.unregisterPendingEdits = this.pendingEdits.register(() => this.flushPendingEdits(true));
    this.projectIconService.iconUrl$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(url => this.projectIconUrl = url);
  }

  /**
   * Save edits whose autosave debounce has not fired yet (leaving Settings,
   * quit, reload, project switch). With `leaving`, an edit that cannot be
   * saved because its field is invalid says so, since its error is no longer
   * on screen.
   */
  async flushPendingEdits(leaving = false): Promise<void> {
    if (leaving && this.projectNameEditPending && this.projectNameControl.invalid) {
      this.toasts.showError('Project name not saved: it is empty or too long.');
    }
    if (leaving && this.settingsEditPending && this.settingsForm.invalid) {
      this.toasts.showError('Settings not saved: a field has an invalid value.');
    }
    await Promise.all([this.savePendingProjectName(), this.savePendingSettings()]);
  }

  private savePendingProjectName(): Promise<void> {
    if (!this.projectNameEditPending) {
      return this.projectNameSave;
    }
    this.projectNameEditPending = false;
    this.projectNameSave = this.saveProjectName();
    return this.projectNameSave;
  }

  private savePendingSettings(): Promise<void> {
    if (!this.settingsEditPending) {
      return this.settingsSaveChain;
    }
    this.settingsEditPending = false;
    return this.saveSettings();
  }

  private async saveProjectName(): Promise<void> {
    const name = this.projectNameControl.value.trim();
    const current = this.projectService.getCurrentProject();
    if (!current || !name || this.projectNameControl.invalid || name === current.metadata.projectName) {
      return;
    }
    try {
      await this.projectService.updateMetadata({ projectName: name });
    } catch (error) {
      this.logger.error('Failed to rename project:', error);
    }
  }

  async chooseProjectIcon(): Promise<void> {
    if (this.changingProjectIcon) {
      return;
    }
    const imagePath = await this.electronService.selectImage();
    if (!imagePath) {
      return;
    }
    this.changingProjectIcon = true;
    try {
      await this.projectIconService.setIcon(imagePath);
    } catch (error) {
      this.logger.error('Failed to set project icon:', error);
    } finally {
      this.changingProjectIcon = false;
    }
  }

  async resetProjectIcon(): Promise<void> {
    try {
      await this.projectIconService.clearIcon();
    } catch (error) {
      this.logger.error('Failed to reset project icon:', error);
    }
  }

  private async loadCurrentVersion(): Promise<void> {
    try {
      this.currentVersion = await this.electronService.getVersion();
    } catch (error) {
      this.logger.warn('Failed to get app version', error);
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['activeSection'] && this.activeSection === 'appearance') {
      this.colorPaletteExpanded = true;
    }
  }

  ngOnDestroy(): void {
    this.clearPendingDelete();
    this.unregisterPendingEdits?.();
    this.unregisterPendingEdits = null;
    // The debounced autosave dies with the component: save what it would have.
    this.pendingEdits.track(this.flushPendingEdits(true));
  }

  private async loadData(): Promise<void> {
    try {
      this.loading = true;
      
      const project = requireProject(this.projectService.getCurrentProject());
      
      await this.metadataService.loadMetadata(project.path);
    } catch (error) {
      this.logger.error('Failed to load metadata:', error);
      this.toasts.showError(`Failed to load metadata: ${error}`);
    } finally {
      this.loading = false;
    }
  }

  private updateSettingsForm(): void {
    if (this.settings) {
      this.settingsForm.patchValue(
        {
          defaultCategory: this.settings.defaultCategory,
          charactersFolder: this.settings.charactersFolder ?? 'characters',
          locationsFolder: this.settings.locationsFolder ?? 'locations',
          promptsFolder: this.settings.promptsFolder ?? 'prompts',
          housesFolder: this.settings.housesFolder ?? DEFAULT_HOUSES_FOLDER,
          workflowsFolder: this.settings.workflowsFolder ?? DEFAULT_WORKFLOWS_FOLDER,
          knowledgeFolder: this.settings.knowledgeFolder ?? DEFAULT_KNOWLEDGE_FOLDER,
          castsFolder: this.settings.castsFolder ?? 'characters/casts',
          namesFile: this.settings.namesFile ?? 'characters/names.md',
          imagesFolder: this.settings.imagesFolder ?? 'img',
          defaultCharacterStyle:
            this.settings.defaultCharacterStyle ||
            this.characterStyles[0]?.id ||
            DEFAULT_CHARACTER_STYLE_ID,
          theme: this.settings.theme || 'blue-gold',
          skin: this.settings.skin || DEFAULT_SKIN_ID
        },
        { emitEvent: false }
      );
    }
  }

  // Category Management

  showAddCategoryForm(): void {
    this.clearPendingDelete();
    this.showCategoryForm = true;
    this.editingCategory = null;
    const defaultColor = this.colorPresets[0] || DEFAULT_BASE_COLORS[0];
    this.categoryForm.reset({
      name: '',
      color: defaultColor,
      description: ''
    });
  }

  showEditCategoryForm(category: Category): void {
    this.clearPendingDelete();
    this.showCategoryForm = true;
    this.editingCategory = category;
    this.categoryForm.patchValue({
      name: category.name,
      color: category.color,
      description: category.description || ''
    });
  }

  cancelCategoryForm(): void {
    this.clearPendingDelete();
    this.showCategoryForm = false;
    this.editingCategory = null;
    this.categoryForm.reset();
  }

  async saveCategory(): Promise<void> {
    if (this.categoryForm.invalid) {
      this.markFormGroupTouched(this.categoryForm);
      return;
    }

    try {
      this.saving = true;
      
      const formData: CategoryFormData = this.categoryForm.value;

      if (this.editingCategory) {
        await this.metadataService.updateCategory(this.editingCategory.id, formData);
      } else {
        await this.metadataService.addCategory(formData);
      }

      this.cancelCategoryForm();
    } catch (error) {
      this.logger.error('Failed to save category:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  async deleteCategory(category: Category): Promise<void> {
    if (
      !this.canDeleteCategory(category) ||
      !this.beginDeleteConfirmation('category', category.id, () =>
        this.countCharactersUsing((character) => characterUsesCategory(character, category.id))
      )
    ) {
      return;
    }

    try {
      this.saving = true;
      
      await this.metadataService.removeCategory(category.id);
    } catch (error) {
      this.logger.error('Failed to delete category:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  // Tag Management

  showAddTagForm(): void {
    this.clearPendingDelete();
    this.showTagForm = true;
    this.editingTag = null;
    const defaultColor = this.colorPresets[2] || DEFAULT_BASE_COLORS[2];
    this.tagForm.reset({
      name: '',
      color: defaultColor
    });
  }

  showEditTagForm(tag: Tag): void {
    this.clearPendingDelete();
    this.showTagForm = true;
    this.editingTag = tag;
    this.tagForm.patchValue({
      name: tag.name,
      color: tag.color
    });
  }

  cancelTagForm(): void {
    this.clearPendingDelete();
    this.showTagForm = false;
    this.editingTag = null;
    this.tagForm.reset();
  }

  async saveTag(): Promise<void> {
    if (this.tagForm.invalid) {
      this.markFormGroupTouched(this.tagForm);
      return;
    }

    try {
      this.saving = true;
      
      const formData: TagFormData = this.tagForm.value;
      
      if (this.editingTag) {
        await this.metadataService.updateTag(this.editingTag.id, formData);
      } else {
        await this.metadataService.addTag(formData);
      }
      
      this.cancelTagForm();
    } catch (error) {
      this.logger.error('Failed to save tag:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  async deleteTag(tag: Tag): Promise<void> {
    if (
      !this.beginDeleteConfirmation('tag', tag.id, () =>
        this.countCharactersUsing((character) => characterUsesTag(character, tag.id))
      )
    ) {
      return;
    }

    try {
      this.saving = true;
      
      await this.metadataService.removeTag(tag.id);
    } catch (error) {
      this.logger.error('Failed to delete tag:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  // Settings Management

  async saveSettings(): Promise<void> {
    if (this.settingsForm.invalid) {
      return;
    }

    const formData = this.settingsForm.getRawValue();
    const previousSettings = this.settings;
    const save = async () => {
      try {
        this.savingSettings = true;

        // Normalize empty paths to their defaults.
        const charactersFolder = formData.charactersFolder?.trim() || 'characters';
        const locationsFolder = formData.locationsFolder?.trim() || 'locations';
        const promptsFolder = formData.promptsFolder?.trim() || 'prompts';
        const housesFolder = formData.housesFolder?.trim() || DEFAULT_HOUSES_FOLDER;
        const workflowsFolder = formData.workflowsFolder?.trim() || DEFAULT_WORKFLOWS_FOLDER;
        const knowledgeFolder = formData.knowledgeFolder?.trim() || DEFAULT_KNOWLEDGE_FOLDER;
        const castsFolder = formData.castsFolder?.trim() || 'characters/casts';
        const namesFile = formData.namesFile?.trim() || 'characters/names.md';
        const imagesFolder = formData.imagesFolder?.trim() || 'img';
        const defaultCharacterStyle =
          formData.defaultCharacterStyle?.trim() ||
          this.characterStyles[0]?.id ||
          DEFAULT_CHARACTER_STYLE_ID;
        const settingsUpdate = {
          ...formData,
          charactersFolder,
          locationsFolder,
          promptsFolder,
          housesFolder,
          workflowsFolder,
          knowledgeFolder,
          castsFolder,
          namesFile,
          imagesFolder,
          characterStyles: this.characterStyles,
          defaultCharacterStyle
        };

        if (formData.theme && formData.theme !== previousSettings?.theme) {
          await this.themeService.setTheme(formData.theme);
        }
        if (formData.skin && formData.skin !== (previousSettings?.skin || DEFAULT_SKIN_ID)) {
          await this.skinService.setSkin(formData.skin);
        }

        const previousCharactersFolder = previousSettings?.charactersFolder?.trim() || 'characters';
        const previousLocationsFolder = previousSettings?.locationsFolder?.trim() || 'locations';
        const previousPromptsFolder = previousSettings?.promptsFolder?.trim() || 'prompts';
        const previousHousesFolder = previousSettings?.housesFolder?.trim() || DEFAULT_HOUSES_FOLDER;
        const previousCastsFolder = previousSettings?.castsFolder?.trim() || 'characters/casts';
        const previousNamesFile = previousSettings?.namesFile?.trim() || 'characters/names.md';
        await this.metadataService.updateSettings(settingsUpdate);

        if (charactersFolder !== previousCharactersFolder) {
          await this.characterService.forceReloadCharacters();
        }
        if (locationsFolder !== previousLocationsFolder) {
          await this.locationService.forceReloadLocations();
        }
        if (promptsFolder !== previousPromptsFolder) {
          await this.promptService.forceReload();
        }
        if (housesFolder !== previousHousesFolder) {
          await this.houseService.forceReloadHouses();
        }
        if (castsFolder !== previousCastsFolder) {
          await this.castService.forceReloadCasts();
        }
        if (namesFile !== previousNamesFile) {
          await this.backstageService.loadBackstageData();
        }
      } catch (error) {
        this.logger.error('Failed to save settings:', error); // toasts once (see LoggingService.error)
      } finally {
        this.savingSettings = false;
      }
    };
    this.settingsSaveChain = this.settingsSaveChain.then(save, save);
    await this.settingsSaveChain;
  }

  // Character Styles Management

  showAddCharacterStyleForm(): void {
    this.clearPendingDelete();
    this.showCharacterStyleForm = true;
    this.newCharacterStyleName = '';
  }

  cancelCharacterStyleForm(): void {
    this.clearPendingDelete();
    this.showCharacterStyleForm = false;
    this.newCharacterStyleName = '';
  }

  isDefaultCharacterStyle(styleId: string): boolean {
    return this.settingsForm.get('defaultCharacterStyle')?.value === styleId;
  }

  async setDefaultCharacterStyle(style: CharacterStyle): Promise<void> {
    if (this.isDefaultCharacterStyle(style.id)) return;
    this.settingsForm.patchValue({ defaultCharacterStyle: style.id }, { emitEvent: false });
    await this.persistCharacterStyles();
  }

  async addCharacterStyle(): Promise<void> {
    const name = this.newCharacterStyleName.trim();
    if (!name) return;
    const id = slugify(name);
    if (!id) {
      this.toasts.showError('Character style name must produce a valid id');
      return;
    }
    if (this.characterStyles.some((s) => s.id === id)) {
      this.toasts.showError(`Character style "${id}" already exists`);
      return;
    }
    this.characterStyles = [...this.characterStyles, { id, name }];
    this.newCharacterStyleName = '';
    this.showCharacterStyleForm = false;
    if (!this.settingsForm.get('defaultCharacterStyle')?.value) {
      this.settingsForm.patchValue({ defaultCharacterStyle: id }, { emitEvent: false });
    }
    await this.persistCharacterStyles();
  }

  onCharacterStyleNameDraft(styleId: string, name: string): void {
    this.characterStyleNameDrafts[styleId] = name;
  }

  getCharacterStyleDisplayName(style: CharacterStyle): string {
    const draft = this.characterStyleNameDrafts[style.id];
    return draft !== undefined ? draft : style.name;
  }

  async renameCharacterStyle(styleId: string): Promise<void> {
    const draft = this.characterStyleNameDrafts[styleId];
    if (draft === undefined) return;
    const name = draft.trim();
    const style = this.characterStyles.find((s) => s.id === styleId);
    if (!style) {
      delete this.characterStyleNameDrafts[styleId];
      return;
    }
    if (!name) {
      delete this.characterStyleNameDrafts[styleId];
      return;
    }
    delete this.characterStyleNameDrafts[styleId];
    if (name === style.name) return;
    this.characterStyles = this.characterStyles.map((s) =>
      s.id === styleId ? { ...s, name } : s
    );
    await this.persistCharacterStyles();
  }

  async removeCharacterStyle(style: CharacterStyle): Promise<void> {
    if (this.characterStyles.length <= 1) {
      this.toasts.showError('At least one character style is required');
      return;
    }
    if (!this.beginDeleteConfirmation('character-style', style.id)) return;

    this.characterStyles = this.characterStyles.filter((s) => s.id !== style.id);
    const currentDefault = this.settingsForm.get('defaultCharacterStyle')?.value;
    if (currentDefault === style.id) {
      this.settingsForm.patchValue(
        { defaultCharacterStyle: this.characterStyles[0]?.id || DEFAULT_CHARACTER_STYLE_ID },
        { emitEvent: false }
      );
    }
    await this.persistCharacterStyles();
  }

  isDeletePending(kind: DeleteTargetKind, id: string): boolean {
    return this.pendingDelete?.kind === kind && this.pendingDelete.id === id;
  }

  /** Label of a delete button waiting for confirmation; says how many characters use the item. */
  deleteConfirmLabel(kind: DeleteTargetKind, id: string): string {
    const usedBy = this.isDeletePending(kind, id) ? this.pendingDelete?.usedBy : undefined;
    if (usedBy === undefined) {
      return 'Are you sure?';
    }
    if (usedBy === 0) {
      return 'No characters use it. Delete?';
    }
    return `Used by ${usedBy} character${usedBy === 1 ? '' : 's'}. Delete?`;
  }

  private countCharactersUsing(uses: (character: Character) => boolean): number {
    return [
      ...this.characterService.getReferenceCharactersSnapshot(),
      ...this.characterService.getDraftsSnapshot(),
    ].filter(uses).length;
  }

  private beginDeleteConfirmation(kind: DeleteTargetKind, id: string, countUsage?: () => number): boolean {
    if (!this.isDeletePending(kind, id)) {
      this.clearPendingDelete();
      this.pendingDelete = { kind, id, usedBy: countUsage?.() };
      this.pendingDeleteTimeout = setTimeout(() => {
        this.clearPendingDelete();
      }, 3000);
      return false;
    }

    this.clearPendingDelete();
    return true;
  }

  private clearPendingDelete(): void {
    this.pendingDelete = null;
    if (this.pendingDeleteTimeout !== null) {
      clearTimeout(this.pendingDeleteTimeout);
      this.pendingDeleteTimeout = null;
    }
  }

  private async persistCharacterStyles(): Promise<void> {
    try {
      this.saving = true;
      const defaultCharacterStyle =
        this.settingsForm.get('defaultCharacterStyle')?.value ||
        this.characterStyles[0]?.id ||
        DEFAULT_CHARACTER_STYLE_ID;
      await this.metadataService.updateSettings({
        characterStyles: this.characterStyles,
        defaultCharacterStyle,
      });
    } catch (error) {
      this.logger.error('Failed to save character styles:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  // Color Management

  selectColor(color: string, formType: 'category' | 'tag'): void {
    if (formType === 'category') {
      this.categoryForm.patchValue({ color });
    } else {
      this.tagForm.patchValue({ color });
    }
  }

  // Utility Methods

  private markFormGroupTouched(formGroup: FormGroup): void {
    Object.keys(formGroup.controls).forEach(key => {
      const control = formGroup.get(key);
      control?.markAsTouched();
    });
  }

  getFieldError(formGroup: FormGroup, fieldName: string): string | null {
    const field = formGroup.get(fieldName);
    if (field && field.invalid && field.touched) {
      if (field.errors?.['required']) {
        return `${fieldName} is required`;
      }
      if (field.errors?.['maxlength']) {
        return `${fieldName} is too long`;
      }
      if (field.errors?.['pattern']) {
        return `${fieldName} must be a valid hex color`;
      }
    }
    return null;
  }

  isDefaultCategory(categoryId: string): boolean {
    return this.settings?.defaultCategory === categoryId;
  }

  canDeleteCategory(category: Category): boolean {
    return !this.isDefaultCategory(category.id);
  }

  // Drag and Drop (CDK) for Categories / Tags
  onCategoryDropped(event: CdkDragDrop<Category[]>): void {
    if (event.previousIndex === event.currentIndex) {
      return;
    }
    const next = [...this.categories];
    moveItemInArray(next, event.previousIndex, event.currentIndex);
    this.categories = next;
    void this.saveReorderedCategories(next);
  }

  private async saveReorderedCategories(newCategories: Category[]): Promise<void> {
    try {
      this.saving = true;

      const metadata = this.metadataService.getCurrentMetadata();
      if (!metadata) {
        throw new Error('No metadata loaded');
      }

      const updatedMetadata = {
        ...metadata,
        categories: newCategories
      };

      await this.metadataService.saveMetadata(updatedMetadata);
    } catch (error) {
      this.logger.error('Failed to save reordered categories:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  onTagDropped(event: CdkDragDrop<Tag[]>): void {
    if (event.previousIndex === event.currentIndex) {
      return;
    }
    const next = [...this.tags];
    moveItemInArray(next, event.previousIndex, event.currentIndex);
    this.tags = next;
    void this.saveReorderedTags(next);
  }

  private async saveReorderedTags(newTags: Tag[]): Promise<void> {
    try {
      this.saving = true;

      const metadata = this.metadataService.getCurrentMetadata();
      if (!metadata) {
        throw new Error('No metadata loaded');
      }

      const updatedMetadata = {
        ...metadata,
        tags: newTags
      };

      await this.metadataService.saveMetadata(updatedMetadata);
    } catch (error) {
      this.logger.error('Failed to save reordered tags:', error); // toasts once (see LoggingService.error)
    } finally {
      this.saving = false;
    }
  }

  // Color Palette Management

  getBaseColors(): string[] {
    return this.colorPaletteService.getBaseColors();
  }

  getExtraColors(): string[] {
    return this.colorPaletteService.getExtraColors();
  }

  async updateBaseColor(index: number, color: string): Promise<void> {
    try {
      this.saving = true;
      await this.colorPaletteService.updateBaseColor(index, color);
    } catch (error) {
      this.logger.error('Failed to update base color:', error);
      this.toasts.showError(`Failed to update color: ${error}`);
    } finally {
      this.saving = false;
    }
  }

  startEditingBaseColor(index: number): void {
    this.editingBaseColorIndex = index;
  }

  cancelEditingBaseColor(): void {
    this.editingBaseColorIndex = null;
  }

  async saveBaseColor(index: number, color: string): Promise<void> {
    if (!/^#[0-9A-Fa-f]{6}$/.test(color)) {
      this.toasts.showError('Invalid color format. Use hex format like #3498db');
      return;
    }
    await this.updateBaseColor(index, color);
    this.editingBaseColorIndex = null;
  }

  async resetBaseColors(): Promise<void> {
    if (!(await this.modalService.confirm('Your custom base colors will be replaced with the defaults.', 'Reset base colors', { confirmText: 'Reset colors', danger: true }))) {
      return;
    }
    try {
      this.saving = true;
      await this.colorPaletteService.resetBaseColors();
    } catch (error) {
      this.logger.error('Failed to reset base colors:', error);
      this.toasts.showError(`Failed to reset colors: ${error}`);
    } finally {
      this.saving = false;
    }
  }

  async addExtraColor(): Promise<void> {
    if (!this.newExtraColor || !/^#[0-9A-Fa-f]{6}$/.test(this.newExtraColor)) {
      this.toasts.showError('Please enter a valid hex color (e.g., #3498db)');
      return;
    }
    try {
      this.saving = true;
      await this.colorPaletteService.addExtraColor(this.newExtraColor);
      this.newExtraColor = '';
    } catch (error) {
      this.logger.error('Failed to add extra color:', error);
      this.toasts.showError(`Failed to add color: ${error}`);
    } finally {
      this.saving = false;
    }
  }

  async removeExtraColor(color: string): Promise<void> {
    if (!(await this.modalService.confirm(`${color} will be removed from the palette.`, 'Remove color', { confirmText: 'Remove', danger: true }))) {
      return;
    }
    try {
      this.saving = true;
      await this.colorPaletteService.removeExtraColor(color);
    } catch (error) {
      this.logger.error('Failed to remove extra color:', error);
      this.toasts.showError(`Failed to remove color: ${error}`);
    } finally {
      this.saving = false;
    }
  }

  async setThemeOverrides(): Promise<void> {
    if (!this.currentTheme) {
      return;
    }
    const baseColors = this.getBaseColors();
    try {
      this.saving = true;
      await this.colorPaletteService.setThemeOverrides(this.currentTheme.id, baseColors);
    } catch (error) {
      this.logger.error('Failed to set theme overrides:', error);
      this.toasts.showError(`Failed to set theme overrides: ${error}`);
    } finally {
      this.saving = false;
    }
  }

  async removeThemeOverrides(): Promise<void> {
    if (!this.currentTheme) {
      return;
    }
    if (!(await this.modalService.confirm(`Color overrides for the ${this.currentTheme.name} theme will be removed.`, 'Remove overrides', { confirmText: 'Remove overrides', danger: true }))) {
      return;
    }
    try {
      this.saving = true;
      await this.colorPaletteService.removeThemeOverrides(this.currentTheme.id);
    } catch (error) {
      this.logger.error('Failed to remove theme overrides:', error);
      this.toasts.showError(`Failed to remove theme overrides: ${error}`);
    } finally {
      this.saving = false;
    }
  }

  hasThemeOverrides(): boolean {
    if (!this.currentTheme || !this.colorPalette) {
      return false;
    }
    return !!this.colorPalette.themeOverrides?.[this.currentTheme.id];
  }

  // Update checking
  async checkForUpdates(): Promise<void> {
    this.checkingForUpdates = true;
    this.updateStatus = { status: 'checking' };
    
    try {
      const result = await this.updateService.checkForUpdates();
      if (!result.success) {
        this.updateStatus = {
          status: 'error',
          message: 'Failed to check for updates',
          error: result.error
        };
      }
      // The actual status is updated via the updateStatus$ subscription.
    } catch (error: any) {
      this.logger.error('Error checking for updates', error);
      this.updateStatus = {
        status: 'error',
        message: 'Failed to check for updates',
        error: error.message || 'Unknown error'
      };
    } finally {
      this.checkingForUpdates = false;
    }
  }

  getUpdateStatusMessage(): string {
    switch (this.updateStatus.status) {
      case 'checking': return 'Checking…';
      case 'available': return this.updateStatus.version ? `v${this.updateStatus.version} available` : 'Update available';
      case 'not-available': return 'Up to date';
      case 'downloading': return this.updateStatus.progress ? `Downloading ${Math.round(this.updateStatus.progress.percent)}%` : 'Downloading…';
      case 'downloaded': return 'Ready to restart';
      case 'error': return 'Update failed';
      default: return '';
    }
  }

  hasUpdateStatus(): boolean {
    return this.updateStatus.status !== 'idle' && this.updateStatus.status !== 'checking';
  }

  isUpdateAvailable(): boolean {
    return this.updateStatus.status === 'available';
  }

  isUpdateError(): boolean {
    return this.updateStatus.status === 'error';
  }

  get defaultCategorySearchLabel(): string {
    const id = this.settingsForm.get('defaultCategory')?.value || this.settings?.defaultCategory;
    return this.categories.find((c) => c.id === id)?.name || '';
  }

  get themeSearchLabel(): string {
    const id = this.settingsForm.get('theme')?.value || this.currentTheme?.id;
    return this.availableThemes.find((t) => t.id === id)?.name || this.currentTheme?.name || '';
  }

  get skinSearchLabel(): string {
    const id = this.settingsForm.get('skin')?.value || this.skinService.getCurrentSkin().id;
    return this.availableSkins.find((s) => s.id === id)?.name || '';
  }

  get characterStylesLabel(): string {
    return this.characterStyles.map((s) => s.name).join(' ');
  }

  get categoryNamesSearch(): string {
    return this.categories.map((c) => `${c.name} ${c.description || ''}`).join(' ');
  }

  get tagNamesSearch(): string {
    return this.tags.map((t) => t.name).join(' ');
  }
}
