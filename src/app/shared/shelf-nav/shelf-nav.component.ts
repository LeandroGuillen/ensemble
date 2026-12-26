import { AfterRenderRef, ChangeDetectorRef, Component, DestroyRef, ElementRef, EventEmitter, HostListener, Injector, Input, Output, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { combineLatest } from 'rxjs';
import { filter } from 'rxjs/operators';
import { Book, Project } from '../../core/interfaces/project.interface';
import { ElectronService } from '../../core/services/electron.service';
import { FileWatcherService } from '../../core/services/file-watcher.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { BookEditDialogService } from '../../core/services/book-edit-dialog.service';
import { BookProgress, CurrentBookService } from '../../core/services/current-book.service';
import { ProjectService } from '../../core/services/project.service';
import { TimelineViewService } from '../../core/services/timeline-view.service';
import { getBookDisplayName, getBookLabel, getBookSpineLabel } from '../../core/utils/book-display.utils';
import { pathJoin } from '../../core/utils/path.utils';
import { groupShelfBooks, ShelfBook, ShelfGroup, visibleShelfBooks } from '../../core/utils/shelf-nav.utils';
import { activeScopeTab, isWorldTab, ScopeLink, ScopeTabId, targetBookTab, targetWorldTab } from '../../core/utils/scope-tabs.utils';
import { ProjectReadOnlyDirective } from '../project-read-only.directive';

interface BookDetails {
  key: string;
  coverUrl: string | null;
  progress: BookProgress | null;
}

const MORE_ITEMS = [
  { label: 'All books', path: '/library' }, { label: 'Casts', path: '/casts' },
  { label: 'Plot Board', path: '/plot-board' }, { label: 'Prompts', path: '/prompts' },
  { label: 'Concepts', path: '/concepts' }, { label: 'Names', path: '/names' },
  { label: 'Project health', path: '/project-health' },
];

@Component({
  selector: 'app-shelf-nav',
  imports: [RouterLink, ProjectReadOnlyDirective],
  templateUrl: './shelf-nav.component.html',
  styleUrls: ['./shelf-nav.component.scss'],
})
export class ShelfNavComponent {
  @Input() collapsed = false;
  @Input() projectIconUrl: string | null = null;
  @Input() projectName = '';
  scrollingShelf = false;
  @Output() expandRequested = new EventEmitter<void>();
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly router = inject(Router);
  private readonly projects = inject(ProjectService);
  private readonly scopeService = inject(NavigationScopeService);
  private readonly currentBooks = inject(CurrentBookService);
  private readonly timelineView = inject(TimelineViewService);
  readonly bookEditDialog = inject(BookEditDialogService);
  private readonly electron = inject(ElectronService);
  private readonly watcher = inject(FileWatcherService);
  project: Project | null = null;
  groups: ShelfGroup[] = [];
  books: Book[] = [];
  activeBook: Book | null = null;
  readonly bookDetails = new Map<string, BookDetails>();
  bookLinks = new Map<string, ScopeLink>();
  worldLink: ScopeLink = targetWorldTab('', null);
  visibleGroups: (ShelfGroup & { visible: ShelfBook[] })[] = [];
  url = this.router.url;
  moreOpen = this.isMoreActive();
  readonly moreItems = MORE_ITEMS;
  private lastWorldTab: ScopeTabId = 'people';
  private readonly foldOverrides = new Map<string, boolean>();
  private readonly visitedSeries = new Set<string>();
  private projectPath = '';
  private coverToken = 0;
  private progressToken = 0;
  private shownCover = '';
  private detailsCleanup?: ReturnType<typeof setTimeout>;
  private scrollRequest?: AfterRenderRef;
  private refreshTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    combineLatest([this.projects.currentProject$, this.scopeService.scope$])
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe(([project, scope]) => {
        const previousBookId = this.activeBook?.id;
        const changedProject = (project?.path ?? '') !== this.projectPath;
        if (changedProject) {
          this.projectPath = project?.path ?? '';
          this.foldOverrides.clear();
          this.visitedSeries.clear();
          this.bookDetails.clear();
        }
        this.project = project;
        this.books = project?.metadata.books ?? [];
        this.groups = groupShelfBooks(this.books, project?.metadata.series ?? [], project?.metadata.sagas ?? []);
        this.activeBook = scope.kind === 'book' ? this.books.find(book => book.id === scope.bookId) ?? null : null;
        if (this.activeBook?.seriesId) this.visitedSeries.add(this.activeBook.seriesId);
        this.updateVisibleGroups();
        this.updateLinks();
        this.cdr.markForCheck();
        if (changedProject || this.activeBook?.id !== previousBookId) {
          this.scrollRequest?.destroy();
          this.scrollRequest = afterNextRender(() => this.scrollActiveIntoView(), { injector: this.injector });
        }
        const key = this.coverKey();
        if (key !== this.shownCover) {
          this.shownCover = key;
          this.openCover();
          clearTimeout(this.detailsCleanup);
          this.detailsCleanup = setTimeout(() => {
            for (const bookId of this.bookDetails.keys()) {
              if (bookId !== this.activeBook?.id) this.bookDetails.delete(bookId);
            }
            this.cdr.markForCheck();
          }, 200);
        }
      });
    this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.url = event.urlAfterRedirects;
        const tab = activeScopeTab(this.url);
        if (this.scopeService.scope.kind === 'world' && tab && isWorldTab(tab)) this.lastWorldTab = tab;
        this.updateLinks();
        if (this.isMoreActive()) this.moreOpen = true;
        this.cdr.markForCheck();
      });
    const initialTab = activeScopeTab(this.url);
    if (this.scopeService.scope.kind === 'world' && initialTab && isWorldTab(initialTab)) this.lastWorldTab = initialTab;
    this.updateLinks();
    this.watcher.fileChanges$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(event => {
      if (!this.activeBook || !this.project || !this.currentBooks.affectsProgress(this.project, this.activeBook, event)) return;
      clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => void this.loadProgress(), 400);
    });
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.refreshTimer);
      clearTimeout(this.detailsCleanup);
    });
  }

  @HostListener('window:focus') refresh(): void { void this.loadProgress(); }
  bookLink(book: Book) { return targetBookTab(book.id, this.url); }
  bookName(book: Book): string { return getBookDisplayName(book); }
  readonly bookTitle = getBookLabel;
  shortLabel(book: Book): string { return getBookSpineLabel(book).slice(0, 4); }
  bookMeta(book: Book): string {
    const statuses: Record<string, string> = { draft: 'Draft', 'in-progress': 'In progress', published: 'Published', archived: 'Archived' };
    return [book.code?.trim(), book.status ? statuses[book.status] : ''].filter(Boolean).join(' · ');
  }
  progressLabel(progress: BookProgress | null | undefined): string {
    if (!progress?.total) return '';
    return progress.drafted === null
      ? `${progress.total} ${progress.total === 1 ? 'chapter' : 'chapters'}`
      : `${progress.drafted} of ${progress.total} drafted`;
  }
  progressPercent(progress: BookProgress | null | undefined): number | null {
    return progress && progress.drafted !== null && progress.total ? Math.round(100 * progress.drafted / progress.total) : null;
  }
  get foldable(): boolean { return (this.project?.metadata.series?.length ?? 0) > 3; }
  isOpen(group: ShelfGroup): boolean {
    return !this.foldable || !group.series || (this.foldOverrides.get(group.id) ?? this.visitedSeries.has(group.id));
  }
  toggleGroup(group: ShelfGroup): void {
    this.foldOverrides.set(group.id, !this.isOpen(group));
    this.updateVisibleGroups();
  }

  revealCover(event: Event): void {
    (event.target as HTMLImageElement).classList.add('loaded');
  }

  private updateVisibleGroups(): void {
    this.visibleGroups = this.groups.map(group => ({
      ...group,
      visible: visibleShelfBooks(group, this.isOpen(group), this.activeBook?.id ?? null),
    }));
  }

  private updateLinks(): void {
    this.worldLink = targetWorldTab(this.url, this.lastWorldTab, this.timelineView.state.lifelines);
    this.bookLinks = new Map(this.books.map(book => [book.id, this.bookLink(book)]));
  }

  isMoreActive(): boolean { return MORE_ITEMS.some(item => this.isActive(item.path)); }
  isActive(path: string): boolean {
    const current = this.url.split(/[?#]/)[0];
    if (path === '/casts') return current === path || current === '/cast' || current.startsWith('/cast/');
    return current === path || current.startsWith(path + '/');
  }
  private scrollActiveIntoView(): void {
    const shelf = this.element.nativeElement.querySelector<HTMLElement>('.shelf-books');
    if (!shelf) return;
    if (this.scrollingShelf) {
      shelf.scrollTo({ top: shelf.scrollTop, behavior: 'instant' });
      this.scrollingShelf = false;
    }
    const active = shelf.querySelector<HTMLElement>('[data-shelf-active="true"]');
    if (!active) return;
    const viewport = shelf.getBoundingClientRect();
    const { top, bottom } = (active.querySelector('.spine-heading') ?? active).getBoundingClientRect();
    if (top >= viewport.top && bottom <= viewport.bottom) return;
    const delta = top < viewport.top ? top - viewport.top : bottom - viewport.bottom;
    this.scrollingShelf = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    shelf.scrollTo({ top: shelf.scrollTop + delta, behavior: this.scrollingShelf ? 'smooth' : 'instant' });
  }

  /** What the open cover shows; anything else in the project can change without reading it again. */
  private coverKey(): string {
    const book = this.activeBook;
    return book ? [this.projectPath, book.id, book.coverImage ?? '', book.plan?.path ?? '', book.plan?.manuscriptDir ?? ''].join('|') : '';
  }

  /** The closing row keeps its artwork while the new book loads independently. */
  private openCover(): void {
    const token = ++this.coverToken;
    const { activeBook: book, project } = this;
    if (!book || !project) return;
    const previous = this.bookDetails.get(book.id);
    const details: BookDetails = previous?.key === this.shownCover
      ? previous : { key: this.shownCover, coverUrl: null, progress: null };
    this.bookDetails.set(book.id, details);
    const cover = book.coverImage?.trim();
    if (cover && !details.coverUrl) {
      void this.electron.getImageAsDataUrl(pathJoin(project.path, cover)).then(url => {
        if (this.destroyRef.destroyed || token !== this.coverToken) return;
        details.coverUrl = url;
        this.cdr.markForCheck();
      }).catch(() => undefined);
    }
    void this.loadProgress();
  }

  private async loadProgress(): Promise<void> {
    const token = ++this.progressToken;
    const { activeBook: book, project } = this;
    if (!book?.plan?.path?.trim() || !project) return;
    const details = this.bookDetails.get(book.id);
    if (!details) return;
    const progress = await this.currentBooks.readProgress(project, book);
    if (this.destroyRef.destroyed || token !== this.progressToken || book.id !== this.activeBook?.id) return;
    details.progress = progress;
    this.cdr.markForCheck();
  }
}
