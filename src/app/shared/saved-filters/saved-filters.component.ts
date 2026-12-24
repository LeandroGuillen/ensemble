import { CdkMenuModule } from '@angular/cdk/menu';
import { Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, switchMap } from 'rxjs';
import type { CharacterFilterPreset, CharacterFilters } from '../../core/interfaces/project.interface';
import { CharacterCollection, CharacterFilterService } from '../../core/services/character-filter.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import {
  CharacterFilterOptions, EMPTY_CHARACTER_FILTERS, activeFilterCount, resolveCharacterFilterPreset,
} from '../../core/utils/character-filter.utils';
import { ProjectReadOnlyDirective } from '../project-read-only.directive';
import { autoFilterName, sameCharacterFilters, uniqueFilterName } from './saved-filters.utils';

@Component({
  selector: 'app-saved-filters',
  imports: [CdkMenuModule, ProjectReadOnlyDirective],
  templateUrl: './saved-filters.component.html',
  styleUrl: './saved-filters.component.scss',
})
export class SavedFiltersComponent {
  readonly collection = input<CharacterCollection>('characters');
  readonly bookId = input<string | null>(null);
  readonly options = input<CharacterFilterOptions | null>(null);

  /** Whether this row holds the save button; the filter popover keeps it in its footer. */
  readonly saveInRow = input(true);

  private readonly service = inject(CharacterFilterService);
  private readonly protection = inject(ProjectWriteProtectionService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  private readonly filters$ = toObservable(this.collection).pipe(
    distinctUntilChanged(),
    switchMap(collection => this.service.filters$(collection)),
  );
  private readonly filters = toSignal(this.filters$, { initialValue: EMPTY_CHARACTER_FILTERS });
  readonly presets = toSignal(this.service.presets$, { initialValue: [] as CharacterFilterPreset[] });

  readonly notice = signal('');
  readonly editingId = signal<string | null>(null);
  readonly editName = signal('');
  readonly busy = signal(false);
  /** Just deleted: a dialog would open behind the filter popover, so deleting offers Undo instead. */
  readonly deleted = signal<CharacterFilterPreset | null>(null);

  private readonly scopeBook = computed(() => this.bookId() || null);
  readonly hasActiveFilter = computed(() => activeFilterCount(
    this.scopeBook() ? { ...this.filters(), selectedBook: '' } : this.filters(),
    this.collection() === 'drawer',
  ) > 0);
  readonly activeIds = computed(() => new Set(this.presets()
    .filter(preset => sameCharacterFilters(preset.filters, this.filters(), this.scopeBook()))
    .map(preset => preset.id)));
  readonly showSave = computed(() => this.hasActiveFilter() && this.presets()
    .every(preset => !sameCharacterFilters(preset.filters, this.filters(), this.scopeBook())));
  readonly visible = computed(() => this.presets().length > 0 || !!this.deleted()
    || (this.saveInRow() ? this.hasActiveFilter() : !!this.notice()));

  get readOnly(): boolean {
    return !!this.protection.readOnlyPath;
  }

  apply(preset: CharacterFilterPreset): void {
    this.deleted.set(null);
    this.notice.set('');
    if (sameCharacterFilters(preset.filters, this.filters(), this.scopeBook())) {
      this.service.clear(this.collection());
      return;
    }
    const options = this.options();
    if (!options) return;
    const { filters, notice } = resolveCharacterFilterPreset(preset, options);
    this.notice.set(notice);
    if (!filters) return;
    if (this.scopeBook()) filters.selectedBook = this.filters().selectedBook;
    this.service.set(this.collection(), filters);
  }

  async save(): Promise<void> {
    const options = this.options();
    if (this.readOnly || this.busy() || !options || !this.hasActiveFilter()) return;
    this.deleted.set(null);
    const filters = this.filtersForSave();
    const name = uniqueFilterName(
      autoFilterName(filters, options, this.scopeBook()),
      this.presets().map(preset => preset.name),
    );
    this.notice.set('');
    this.busy.set(true);
    try {
      const { selection, notice } = await this.service.savePreset(name, filters, options);
      if (notice) this.notice.set(notice);
      if (selection) this.startEditing(selection, name);
    } catch (error) {
      this.notice.set(`Could not save filter: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.busy.set(false);
    }
  }

  async update(preset: CharacterFilterPreset): Promise<void> {
    const options = this.options();
    if (this.readOnly || this.busy() || !options || !this.hasActiveFilter()) return;
    this.notice.set('');
    this.busy.set(true);
    try {
      const { notice } = await this.service.updatePreset(preset.id, this.filtersForSave(), options);
      if (notice) this.notice.set(notice);
    } catch (error) {
      this.notice.set(`Could not update filter: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.busy.set(false);
    }
  }

  startRename(preset: CharacterFilterPreset): void {
    if (this.readOnly) return;
    this.notice.set('');
    this.startEditing(preset.id, preset.name);
  }

  onEditInput(event: Event): void {
    this.editName.set((event.target as HTMLInputElement).value);
  }

  async commitRename(preset: CharacterFilterPreset): Promise<void> {
    if (this.editingId() !== preset.id) return;
    const name = this.editName().trim();
    this.editingId.set(null);
    this.editName.set('');
    if (this.readOnly || !name || name === preset.name) return;
    this.notice.set('');
    try {
      const { notice } = await this.service.renamePreset(preset.id, name);
      if (notice) this.notice.set(notice);
    } catch (error) {
      this.notice.set(`Could not rename filter: ${error instanceof Error ? error.message : error}`);
    }
  }

  cancelRename(event?: Event): void {
    event?.preventDefault();
    this.editingId.set(null);
    this.editName.set('');
  }

  onEditKeydown(event: KeyboardEvent, preset: CharacterFilterPreset): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void this.commitRename(preset);
    } else if (event.key === 'Escape') {
      this.cancelRename(event);
    }
  }

  async remove(preset: CharacterFilterPreset): Promise<void> {
    if (this.readOnly || this.busy()) return;
    this.notice.set('');
    this.busy.set(true);
    try {
      const { selection, notice } = await this.service.deletePreset(preset.id);
      if (notice) this.notice.set(notice);
      if (selection !== undefined) this.deleted.set(preset);
    } catch (error) {
      this.notice.set(`Could not delete filter: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.busy.set(false);
    }
  }

  async undoDelete(): Promise<void> {
    const preset = this.deleted();
    const options = this.options();
    if (!preset || !options || this.readOnly || this.busy()) return;
    this.busy.set(true);
    try {
      const { selection, notice } = await this.service.savePreset(preset.name, preset.filters, options);
      this.notice.set(notice ?? '');
      if (selection) this.deleted.set(null);
    } catch (error) {
      this.notice.set(`Could not restore filter: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.busy.set(false);
    }
  }

  private filtersForSave(): CharacterFilters {
    const filters = this.filters();
    return this.scopeBook() ? { ...filters, selectedBook: '' } : filters;
  }

  private startEditing(id: string, name: string): void {
    this.editingId.set(id);
    this.editName.set(name);
    setTimeout(() => {
      const input = this.host.nativeElement.querySelector<HTMLInputElement>('.saved-edit');
      if (!input) return;
      input.focus();
      input.select();
    }, 0);
  }
}
