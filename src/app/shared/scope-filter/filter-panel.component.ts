import { Component, computed, inject, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { LOCATION_TYPES } from '../../core/interfaces/location.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { CategoryToggleComponent } from '../category-toggle/category-toggle.component';
import { CharacterFilterComponent } from '../character-filter/character-filter.component';
import { SavedFiltersComponent } from '../saved-filters/saved-filters.component';
import { FilterDockService } from './filter-dock.service';
import { PlaceFilterService } from './place-filter.service';
import { ScopeFilterStateService } from './scope-filter-state.service';

/** The filter's controls, shown under the top bar's Filter button or pinned at the side. */
@Component({
  selector: 'app-filter-panel',
  imports: [CategoryToggleComponent, CharacterFilterComponent, SavedFiltersComponent],
  templateUrl: './filter-panel.component.html',
  styleUrl: './filter-panel.component.scss',
})
export class FilterPanelComponent {
  readonly state = inject(ScopeFilterStateService);
  readonly dock = inject(FilterDockService);
  readonly places = inject(PlaceFilterService);
  readonly options = toSignal(inject(CharacterFilterService).options$);
  readonly saved = viewChild(SavedFiltersComponent);
  readonly locationTypes = LOCATION_TYPES;
  readonly pictureOptions = [{ id: 'with', name: 'With image' }, { id: 'without', name: 'Without' }];
  readonly enabledCategories = computed(() => this.options()?.categories
    .filter(category => !this.state.filters().disabledCategoryIds.includes(category.id)).map(category => category.id) ?? []);

  setCategories(enabled: string[]): void {
    this.state.patch({ disabledCategoryIds: this.options()?.categories.filter(category => !enabled.includes(category.id))
      .map(category => category.id) ?? [] });
  }

  setPlacePicture(value: string): void {
    this.places.patch({ picture: value === 'with' || value === 'without' ? value : '' });
  }
}
