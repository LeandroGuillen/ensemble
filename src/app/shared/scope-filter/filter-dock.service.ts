import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { PreferencesService } from '../../core/services/preferences.service';

/** Pages that list or draw what the filter narrows. Editing pages keep their full width. */
const DOCK_PAGES = new Set(['characters', 'locations', 'world-map', 'houses', 'hierarchies', 'knowledge', 'timeline', 'casts', 'prompts']);

export function canDockFilter(url: string): boolean {
  const [path, query = ''] = url.split('#')[0].split('?');
  const [, page, detail] = path.split('/');
  if (page === 'book') return new URLSearchParams(query).get('view') === 'timeline';
  return DOCK_PAGES.has(page) && !detail;
}

/** Pinning the filter panel to the right side of the window. Remembered on this computer. */
@Injectable({ providedIn: 'root' })
export class FilterDockService {
  private readonly preferences = inject(PreferencesService);
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(
    filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    map(event => event.urlAfterRedirects),
  ), { initialValue: this.router.url });
  private readonly layout = toSignal(inject(NavigationLayoutService).layout$);
  /** Narrower windows have no room beside the page: the filter opens over it as usual. */
  private readonly wide = signal(true);
  private readonly pinnedState = signal(this.preferences.getFilterPinned());

  readonly pinned = this.pinnedState.asReadonly();
  readonly docked = computed(() => this.pinned() && this.wide() && this.layout() === 'shelf' && canDockFilter(this.url()));
  /** The side panel of a selected record lies over the pinned filter. */
  readonly covered = signal(false);
  /** Raised to put the cursor in the pinned filter's text box. */
  readonly focusRequests = signal(0);

  constructor() {
    const query = window.matchMedia('(width >= 1100px)');
    const update = () => this.wide.set(query.matches);
    update();
    query.addEventListener('change', update);
    inject(DestroyRef).onDestroy(() => query.removeEventListener('change', update));
  }

  togglePin(): void {
    this.pinnedState.update(pinned => !pinned);
    this.preferences.setFilterPinned(this.pinned());
  }

  focus(): void { this.focusRequests.update(count => count + 1); }
}
