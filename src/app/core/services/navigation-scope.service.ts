import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { combineLatest, Observable } from 'rxjs';
import { distinctUntilChanged, filter, map, scan, shareReplay, startWith } from 'rxjs/operators';
import { Book } from '../interfaces/project.interface';
import { NavigationScope, resolveNavigationScope, sameNavigationScope, WORLD_SCOPE } from '../utils/navigation-scope.utils';
import { ProjectService } from './project.service';

/**
 * Current navigation scope (the world or one book), derived from the URL.
 * To change it, navigate; there is no setter.
 */
@Injectable({ providedIn: 'root' })
export class NavigationScopeService {
  private readonly router = inject(Router);
  private readonly projects = inject(ProjectService);
  private current: NavigationScope = WORLD_SCOPE;

  /** Emits the current scope at once, then on change. A book that no longer exists reads as the world. */
  readonly scope$: Observable<NavigationScope> = combineLatest([
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects),
      startWith(this.router.url),
      // A page that belongs to no scope keeps the scope it was opened from.
      scan((previous: NavigationScope, url) => resolveNavigationScope(url, previous), WORLD_SCOPE),
    ),
    this.projects.currentProject$,
  ]).pipe(
    map(([scope, project]) =>
      scope.kind === 'book' && !project?.metadata.books?.some(book => book.id === scope.bookId) ? WORLD_SCOPE : scope),
    distinctUntilChanged(sameNavigationScope),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  constructor() {
    // Follow navigation from start-up, not from the first subscriber.
    this.scope$.subscribe(scope => (this.current = scope));
  }

  get scope(): NavigationScope {
    return this.current;
  }

  /** The book being worked in, or null in the world. */
  get book(): Book | null {
    const scope = this.current;
    if (scope.kind === 'world') return null;
    return this.projects.getCurrentProject()?.metadata.books.find(book => book.id === scope.bookId) ?? null;
  }
}
