import { Injectable, Injector, inject } from '@angular/core';
import { distinctUntilChanged, map, of, shareReplay, switchMap } from 'rxjs';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';

/** Text typed in the top bar's Filter. In the shelf it replaces each page's own search box. */
@Injectable({ providedIn: 'root' })
export class ScopeSearchService {
  private readonly injector = inject(Injector);
  private readonly layout = inject(NavigationLayoutService);

  /** Whether pages leave searching to the top bar. */
  get active(): boolean { return this.layout.layout === 'shelf'; }

  /** The trimmed text, or null in the classic layout, where pages keep their own box. */
  readonly term$ = this.layout.layout$.pipe(
    switchMap(layout => layout === 'shelf'
      ? this.injector.get(CharacterFilterService).filters$('characters').pipe(map(filters => filters.searchTerm.trim()))
      : of(null)),
    distinctUntilChanged(),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  clear(): void {
    this.injector.get(CharacterFilterService).patch('characters', { searchTerm: '' });
  }
}
