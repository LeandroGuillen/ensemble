import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { distinctUntilChanged, filter, map, startWith, switchMap } from 'rxjs';
import { CharacterFilters } from '../../core/interfaces/project.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { scopeFilterCollection } from './filter-collection';
import { filterPage } from './filter-page';
import { PlaceFilterService } from './place-filter.service';
import { countScopeFilters } from './scope-filter-matches.service';

/** The filter of the open page, for the top bar's button and the panel (floating or pinned). */
@Injectable({ providedIn: 'root' })
export class ScopeFilterStateService {
  private readonly router = inject(Router);
  private readonly service = inject(CharacterFilterService);
  private readonly places = inject(PlaceFilterService);
  private readonly url$ = this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map(event => event.urlAfterRedirects),
    startWith(this.router.url),
  );
  private readonly collection$ = this.url$.pipe(map(scopeFilterCollection), distinctUntilChanged());

  readonly bookId = toSignal(inject(NavigationScopeService).scope$.pipe(
    map(scope => scope.kind === 'book' ? scope.bookId : null),
  ), { initialValue: null });
  /** What the text box searches on the open page. */
  readonly page = toSignal(this.url$.pipe(map(filterPage), distinctUntilChanged()), { requireSync: true });
  readonly collection = toSignal(this.collection$, { requireSync: true });
  readonly filters = toSignal(this.collection$.pipe(
    switchMap(collection => this.service.filters$(collection)),
  ), { initialValue: EMPTY_CHARACTER_FILTERS });
  readonly placeFilters = toSignal(this.places.filters$, { requireSync: true });
  readonly count = computed(() => {
    if (this.page().textOnly) return Number(!!this.filters().searchTerm.trim());
    const { type, picture } = this.placeFilters();
    return countScopeFilters(this.filters(), this.bookId())
      + (this.page().places ? Number(!!type) + Number(!!picture) : 0);
  });

  patch(changes: Partial<CharacterFilters>): void {
    this.service.patch(this.collection(), changes);
  }

  clear(): void {
    if (this.page().textOnly) this.patch({ searchTerm: '' });
    else this.service.clear(this.collection());
    if (this.page().places) this.places.clear();
  }
}
