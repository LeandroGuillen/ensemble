import { CdkTrapFocus } from '@angular/cdk/a11y';
import { ConnectedPosition, OverlayModule } from '@angular/cdk/overlay';
import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { distinctUntilChanged, filter, map, startWith, switchMap } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { CharacterFilters } from '../../core/interfaces/project.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { CharacterFilterComponent } from '../character-filter/character-filter.component';
import { SavedFiltersComponent } from '../saved-filters/saved-filters.component';
import { scopeFilterCollection } from './filter-collection';
import { filterPage } from './filter-page';
import { PlaceFilterService } from './place-filter.service';
import { LOCATION_TYPES } from '../../core/interfaces/location.interface';
import { CategoryToggleComponent } from '../category-toggle/category-toggle.component';
import { countScopeFilters } from './scope-filter-matches.service';

@Component({
  selector: 'app-scope-filter',
  imports: [CategoryToggleComponent, CharacterFilterComponent, SavedFiltersComponent, CdkTrapFocus, OverlayModule],
  templateUrl: './scope-filter.component.html',
  styleUrl: './scope-filter.component.scss',
})
export class ScopeFilterComponent {
  readonly bookId = input<string | null>(null);
  private readonly router = inject(Router);
  private readonly service = inject(CharacterFilterService);
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly url$ = this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map(event => event.urlAfterRedirects),
    startWith(this.router.url),
  );
  private readonly collection$ = this.url$.pipe(map(scopeFilterCollection), distinctUntilChanged());
  /** What the text box searches on the open page. */
  readonly page = toSignal(this.url$.pipe(map(filterPage), distinctUntilChanged()), { requireSync: true });
  readonly collection = toSignal(this.collection$, { requireSync: true });
  readonly filters = toSignal(this.collection$.pipe(
    switchMap(collection => this.service.filters$(collection)),
  ), { initialValue: EMPTY_CHARACTER_FILTERS });
  readonly filterLabel = computed(() => ({
    characters: 'Character filters',
    lore: 'Lore filters',
    drawer: 'Drawer filters',
  })[this.collection()]);
  readonly options = toSignal(this.service.options$);
  readonly saved = viewChild(SavedFiltersComponent);
  readonly places = inject(PlaceFilterService);
  readonly placeFilters = toSignal(this.places.filters$, { requireSync: true });
  readonly locationTypes = LOCATION_TYPES;
  readonly pictureOptions = [{ id: 'with', name: 'With image' }, { id: 'without', name: 'Without' }];
  readonly count = computed(() => {
    if (this.page().textOnly) return Number(!!this.filters().searchTerm.trim());
    const { type, picture } = this.placeFilters();
    return countScopeFilters(this.filters(), this.bookId())
      + (this.page().places ? Number(!!type) + Number(!!picture) : 0);
  });
  readonly enabledCategories = computed(() => this.options()?.categories
    .filter(category => !this.filters().disabledCategoryIds.includes(category.id)).map(category => category.id) ?? []);
  readonly open = signal(false);
  readonly positions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
  ];

  patch(changes: Partial<CharacterFilters>): void {
    this.service.patch(this.collection(), changes);
  }

  setCategories(enabled: string[]): void {
    this.patch({ disabledCategoryIds: this.options()?.categories.filter(category => !enabled.includes(category.id))
      .map(category => category.id) ?? [] });
  }

  clear(): void {
    if (this.page().textOnly) this.patch({ searchTerm: '' });
    else this.service.clear(this.collection());
    if (this.page().places) this.places.clear();
  }

  setPlacePicture(value: string): void {
    this.places.patch({ picture: value === 'with' || value === 'without' ? value : '' });
  }

  dismiss(event?: KeyboardEvent): void {
    const owner = event?.target instanceof Element ? event.target.closest('[role="dialog"], [role="menu"]') : null;
    if (event?.defaultPrevented || (owner && !owner.matches('.filter-popover'))) return;
    event?.preventDefault();
    this.open.set(false);
    this.trigger()?.nativeElement.focus();
  }
}
