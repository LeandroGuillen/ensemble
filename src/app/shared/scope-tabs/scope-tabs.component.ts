import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs/operators';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { NavigationScope, WORLD_SCOPE } from '../../core/utils/navigation-scope.utils';
import { activeScopeTab, scopeTabs } from '../../core/utils/scope-tabs.utils';
import { getBookSpineLabel, getBookTitle } from '../../core/utils/book-display.utils';
import { ScopeFilterComponent } from '../scope-filter/scope-filter.component';

@Component({
  selector: 'app-scope-tabs',
  imports: [RouterLink, ScopeFilterComponent],
  templateUrl: './scope-tabs.component.html',
  styleUrls: ['./scope-tabs.component.scss'],
})
export class ScopeTabsComponent {
  private readonly router = inject(Router);
  readonly navigation = inject(NavigationScopeService);
  private readonly destroyRef = inject(DestroyRef);
  scope: NavigationScope = WORLD_SCOPE;
  url = this.router.url;

  constructor() {
    this.navigation.scope$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(scope => this.scope = scope);
    this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(event => this.url = event.urlAfterRedirects);
  }

  get tabs() { return scopeTabs(this.scope); }
  get active() { return activeScopeTab(this.url); }
  get scopeName(): string {
    const book = this.navigation.book;
    return book ? (getBookTitle(book) === 'Untitled' ? getBookSpineLabel(book) : getBookTitle(book)) : 'The World';
  }
  get color(): string { return this.navigation.book?.color || 'var(--color-accent-primary)'; }
  get isHierarchy(): boolean { return this.url.split(/[?#]/)[0] === '/hierarchies'; }
}
