import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { BehaviorSubject, combineLatest, distinctUntilChanged, filter, map } from 'rxjs';
import { Book, Project } from '../../core/interfaces/project.interface';
import { activeFilterCount } from '../../core/utils/character-filter.utils';
import { getBookDisplayName, getBookSpineLabel, getBookTitle, UNTITLED_BOOK_NAME } from '../../core/utils/book-display.utils';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { ProjectService } from '../../core/services/project.service';
import { NavigationScope, WORLD_SCOPE } from '../../core/utils/navigation-scope.utils';
import { groupShelfBooks, ShelfGroup } from '../../core/utils/shelf-nav.utils';
import {
  activeScopeTab, isWorldTab, ScopeLink, ScopeTab, ScopeTabId, scopeTabs,
  targetBookTab, targetWorldTab,
} from '../../core/utils/scope-tabs.utils';

type ScopeMenu = 'what' | 'where';

/** Wording for the sentence at the left of the tabs; a new tab can add its words here. */
const PAGE_WORDS: Record<string, { word: string; join: string }> = {
  people: { word: 'Everyone', join: 'in' },
  places: { word: 'Places', join: 'in' },
  houses: { word: 'Houses', join: 'in' },
  hierarchies: { word: 'Hierarchies', join: 'in' },
  plan: { word: 'The plan', join: 'of' },
  timeline: { word: 'The timeline', join: 'of' },
  history: { word: 'The history', join: 'of' },
};

function bookLabel(book: Book): string {
  const title = getBookTitle(book);
  return title === UNTITLED_BOOK_NAME ? getBookSpineLabel(book) : title;
}

function pathOf(url: string): string {
  return url.split('#')[0].split('?')[0];
}

@Component({
  selector: 'app-scope-tabs',
  imports: [RouterLink],
  templateUrl: './scope-tabs.component.html',
  styleUrls: ['./scope-tabs.component.scss'],
})
export class ScopeTabsComponent {
  private readonly router = inject(Router);
  readonly navigation = inject(NavigationScopeService);
  private readonly projects = inject(ProjectService);
  private readonly characterFilters = inject(CharacterFilterService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);

  @ViewChild('whatButton') private whatButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('whereButton') private whereButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('whatMenu') private whatMenu?: ElementRef<HTMLElement>;
  @ViewChild('whereMenu') private whereMenu?: ElementRef<HTMLElement>;
  @ViewChild('bookSearch') private bookSearch?: ElementRef<HTMLInputElement>;

  private _url = this.router.url;
  private readonly urlSubject = new BehaviorSubject<string>(this._url);

  scope: NavigationScope = WORLD_SCOPE;
  tabs: ScopeTab[] = [];
  active: ScopeTabId | null = null;
  activeWord = '';
  joinWord = 'in';
  showFiltered = false;
  whereWord = 'the world';
  sentenceText = 'the world';
  books: Book[] = [];
  groups: ShelfGroup[] = [];
  filteredGroups: ShelfGroup[] = [];
  showBookSearch = false;
  bookQuery = '';
  openMenu: ScopeMenu | null = null;
  menuPosition = { left: 8, top: 0 };
  private lastWorldTab: ScopeTabId | null = null;

  get url(): string { return this._url; }
  set url(value: string) {
    if (value === this._url) return;
    this._url = value;
    this.urlSubject.next(value);
  }

  constructor() {
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(event => this.url = event.urlAfterRedirects);

    const filterActive$ = this.characterFilters.filters$('characters').pipe(
      map(filters => activeFilterCount(filters) > 0),
      distinctUntilChanged(),
    );
    combineLatest([this.urlSubject, this.navigation.scope$, this.projects.currentProject$, filterActive$])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([url, scope, project, filtered]) => this.updateState(url, scope, project, filtered));
  }

  get color(): string { return this.navigation.book?.color || 'var(--color-accent-primary)'; }
  get isHierarchy(): boolean { return pathOf(this.url) === '/hierarchies'; }

  bookTitle(book: Book): string { return bookLabel(book); }
  setBookQuery(value: string): void {
    this.bookQuery = value;
    const query = value.trim().toLowerCase();
    this.filteredGroups = query
      ? this.groups.map(group => ({
          ...group,
          books: group.books.filter(({ book }) => getBookDisplayName(book).toLowerCase().includes(query)),
        })).filter(group => group.books.length)
      : this.groups;
    this.cdr.markForCheck();
  }
  onBookSearch(event: Event): void { this.setBookQuery((event.target as HTMLInputElement).value); }

  toggleMenu(menu: ScopeMenu, event: MouseEvent): void {
    event.stopPropagation();
    if (this.openMenu === menu) {
      this.closeMenu(true);
      return;
    }
    this.closeMenu(false);
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const viewportWidth = window.innerWidth || 1024;
    this.menuPosition = {
      left: Math.max(8, Math.min(rect.left, viewportWidth - 280)),
      top: rect.bottom + 4,
    };
    if (menu === 'where') this.setBookQuery('');
    this.openMenu = menu;
    this.cdr.markForCheck();
    const popover = menu === 'what' ? this.whatMenu?.nativeElement : this.whereMenu?.nativeElement;
    popover?.showPopover?.();
    if (menu === 'where' && this.showBookSearch) this.bookSearch?.nativeElement.focus();
    else this.focusMenuItem(menu, 0);
  }

  openTab(tab: ScopeTab): void {
    this.navigate(tab);
  }

  selectBook(bookId: string): void {
    this.navigate(targetBookTab(bookId, this.url));
  }

  selectWorld(): void {
    this.navigate(targetWorldTab(this.url, this.lastWorldTab));
  }

  onMenuKeydown(event: KeyboardEvent, menu: ScopeMenu): void {
    const root = menu === 'what' ? this.whatMenu?.nativeElement : this.whereMenu?.nativeElement;
    if (!root) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.closeMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      this.closeMenu(false);
      return;
    }

    const search = this.bookSearch?.nativeElement;
    if (event.target === search) {
      const firstBook = root.querySelector<HTMLElement>('.scope-menu-book');
      if (event.key === 'Enter' && firstBook) {
        event.preventDefault();
        event.stopPropagation();
        firstBook.click();
      } else if (event.key === 'ArrowDown' && firstBook) {
        event.preventDefault();
        event.stopPropagation();
        firstBook.focus();
      } else if (event.key === 'ArrowUp') {
        const items = root.querySelectorAll<HTMLElement>('.scope-menu-item');
        const last = items[items.length - 1];
        if (last) {
          event.preventDefault();
          event.stopPropagation();
          last.focus();
        }
      } else if (event.key !== 'Escape') {
        return;
      }
      return;
    }

    if (event.key === 'Enter' && event.target instanceof HTMLElement && event.target.classList.contains('scope-menu-item')) {
      event.preventDefault();
      event.stopPropagation();
      event.target.click();
      return;
    }

    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>('.scope-menu-item'));
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = current < 0 ? 0 : (current + 1) % items.length;
    } else {
      next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    this.closeMenu(false);
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.openMenu) {
      event.preventDefault();
      this.closeMenu(true);
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.closeMenu(false);
  }

  private updateState(url: string, scope: NavigationScope, project: Project | null, filtered: boolean): void {
    this.scope = scope;
    this.active = activeScopeTab(url);
    this.tabs = scopeTabs(scope);
    const metadata = project?.metadata;
    this.books = metadata?.books ?? [];
    this.groups = groupShelfBooks(this.books, metadata?.series ?? [], metadata?.sagas ?? []);
    this.showBookSearch = this.books.length > 8;
    this.setBookQuery(this.bookQuery);

    const pageKey = this.active ? (pathOf(url) === '/hierarchies' ? 'hierarchies' : this.active) : null;
    const words = pageKey ? PAGE_WORDS[pageKey] : undefined;
    const activeTab = this.active ? this.tabs.find(tab => tab.id === this.active) : undefined;
    this.activeWord = this.active ? (words?.word ?? activeTab?.label ?? '') : '';
    this.joinWord = words?.join ?? 'in';
    const scopeBook = scope.kind === 'book'
      ? (this.books.find(book => book.id === scope.bookId)
        ?? (this.navigation.book?.id === scope.bookId ? this.navigation.book : null))
      : null;
    this.whereWord = scopeBook ? bookLabel(scopeBook) : 'the world';
    this.showFiltered = this.active === 'people' && filtered;
    this.sentenceText = this.activeWord
      ? `${this.activeWord}${this.showFiltered ? ', filtered' : ''} ${this.joinWord} ${this.whereWord}`
      : this.whereWord;
    if (scope.kind === 'world' && this.active && isWorldTab(this.active)) this.lastWorldTab = this.active;
    this.cdr.markForCheck();
  }

  private navigate(link: ScopeLink): void {
    this.closeMenu(false);
    void this.router.navigate(link.commands ?? [link.path], { queryParams: link.queryParams ?? {} });
  }

  private focusMenuItem(menu: ScopeMenu, index: number): void {
    const root = menu === 'what' ? this.whatMenu?.nativeElement : this.whereMenu?.nativeElement;
    const items = root ? Array.from(root.querySelectorAll<HTMLElement>('.scope-menu-item')) : [];
    items[index]?.focus();
  }

  private closeMenu(returnFocus: boolean): void {
    const menu = this.openMenu;
    if (!menu) return;
    const trigger = menu === 'what' ? this.whatButton?.nativeElement : this.whereButton?.nativeElement;
    const popover = menu === 'what' ? this.whatMenu?.nativeElement : this.whereMenu?.nativeElement;
    this.openMenu = null;
    this.cdr.markForCheck();
    try {
      popover?.hidePopover?.();
    } catch {
      // The menu was already closed by the browser.
    }
    if (returnFocus) trigger?.focus();
  }
}
