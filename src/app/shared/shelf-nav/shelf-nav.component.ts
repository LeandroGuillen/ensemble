import { ChangeDetectorRef, Component, DestroyRef, ElementRef, EventEmitter, HostListener, Input, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { combineLatest } from 'rxjs';
import { filter } from 'rxjs/operators';
import { Book, Project } from '../../core/interfaces/project.interface';
import { ElectronService } from '../../core/services/electron.service';
import { FileWatcherService } from '../../core/services/file-watcher.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { PinnedBookProgress, PinnedBooksService } from '../../core/services/pinned-books.service';
import { ProjectService } from '../../core/services/project.service';
import { getBookDisplayName, getBookSpineLabel, getBookTitle } from '../../core/utils/book-display.utils';
import { manuscriptChapterCode, parseBookPlan, planChapterProgress } from '../../core/utils/book-plan.utils';
import { isSameOrInsidePath, pathJoin } from '../../core/utils/path.utils';
import { groupShelfBooks, ShelfGroup, visibleShelfBooks } from '../../core/utils/shelf-nav.utils';
import { activeScopeTab, isWorldTab, ScopeTabId, targetBookTab, targetWorldTab } from '../../core/utils/scope-tabs.utils';

const MORE_ITEMS = [
  { label: 'All books', path: '/library' }, { label: 'Casts', path: '/casts' },
  { label: 'Plot Board', path: '/plot-board' }, { label: 'Prompts', path: '/prompts' },
  { label: 'Concepts', path: '/concepts' }, { label: 'Names', path: '/names' },
  { label: 'Project health', path: '/project-health' },
];

@Component({
  selector: 'app-shelf-nav',
  imports: [RouterLink],
  templateUrl: './shelf-nav.component.html',
  styleUrls: ['./shelf-nav.component.scss'],
})
export class ShelfNavComponent {
  @Input() collapsed = false;
  @Output() expandRequested = new EventEmitter<void>();
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly router = inject(Router);
  private readonly projects = inject(ProjectService);
  private readonly scopeService = inject(NavigationScopeService);
  private readonly pinnedBooks = inject(PinnedBooksService);
  private readonly electron = inject(ElectronService);
  private readonly watcher = inject(FileWatcherService);
  project: Project | null = null;
  groups: ShelfGroup[] = [];
  books: Book[] = [];
  pinned = new Set<string>();
  activeBook: Book | null = null;
  coverUrl: string | null = null;
  progress: PinnedBookProgress | null = null;
  url = this.router.url;
  moreOpen = this.isMoreActive();
  readonly moreItems = MORE_ITEMS;
  private lastWorldTab: ScopeTabId = 'people';
  private readonly foldOverrides = new Map<string, boolean>();
  private projectPath = '';
  private loadToken = 0;
  private refreshTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    combineLatest([this.projects.currentProject$, this.scopeService.scope$, this.pinnedBooks.pinned$])
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe(([project, scope, pinned]) => {
        if ((project?.path ?? '') !== this.projectPath) {
          this.projectPath = project?.path ?? '';
          this.foldOverrides.clear();
        }
        const previous = this.activeBook;
        this.project = project;
        this.books = project?.metadata.books ?? [];
        this.groups = groupShelfBooks(this.books, project?.metadata.series ?? [], project?.metadata.sagas ?? []);
        this.pinned = new Set(pinned.map(book => book.id));
        this.activeBook = scope.kind === 'book' ? this.books.find(book => book.id === scope.bookId) ?? null : null;
        this.cdr.markForCheck();
        if (previous !== this.activeBook) {
          void this.loadActiveBook();
          setTimeout(() => this.scrollActiveIntoView());
        }
      });
    this.pinnedBooks.progress$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(progress => {
      if (this.activeBook && this.project?.metadata.pinnedBookIds?.[0] === this.activeBook.id) { this.progress = progress; this.cdr.markForCheck(); }
    });
    this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.url = event.urlAfterRedirects;
        const tab = activeScopeTab(this.url);
        if (this.scopeService.scope.kind === 'world' && tab && isWorldTab(tab)) this.lastWorldTab = tab;
        if (this.isMoreActive()) this.moreOpen = true;
        this.cdr.markForCheck();
      });
    const initialTab = activeScopeTab(this.url);
    if (this.scopeService.scope.kind === 'world' && initialTab && isWorldTab(initialTab)) this.lastWorldTab = initialTab;
    this.watcher.fileChanges$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(event => {
      const book = this.activeBook, project = this.project;
      if (!book || !project) return;
      const plan = book.plan?.path && pathJoin(project.path, book.plan.path);
      const dir = book.plan?.manuscriptDir && pathJoin(project.path, book.plan.manuscriptDir);
      if ((plan && event.path.replace(/\\/g, '/') === plan.replace(/\\/g, '/')) || (dir && isSameOrInsidePath(dir, event.path))) {
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => void this.loadActiveBook(), 400);
      }
    });
    this.destroyRef.onDestroy(() => clearTimeout(this.refreshTimer));
  }

  @HostListener('window:focus') refresh(): void { void this.loadActiveBook(); }
  get worldLink() { return targetWorldTab(this.lastWorldTab); }
  bookLink(book: Book) { return targetBookTab(book.id, this.url); }
  bookName(book: Book): string { return getBookDisplayName(book); }
  bookTitle(book: Book): string { return getBookTitle(book) === 'Untitled' ? getBookSpineLabel(book) : getBookTitle(book); }
  shortLabel(book: Book): string { return getBookSpineLabel(book).slice(0, 4); }
  bookMeta(book: Book): string {
    const statuses: Record<string, string> = { draft: 'Draft', 'in-progress': 'In progress', published: 'Published', archived: 'Archived' };
    return [book.code?.trim(), book.status ? statuses[book.status] : ''].filter(Boolean).join(' · ');
  }
  get progressLabel(): string | null {
    if (!this.progress?.total) return null;
    return this.progress.drafted === null ? `${this.progress.total} ${this.progress.total === 1 ? 'chapter' : 'chapters'}` : `${this.progress.drafted} of ${this.progress.total} drafted`;
  }
  get progressPercent(): number | null {
    return this.progress && this.progress.drafted !== null && this.progress.total ? Math.round(100 * this.progress.drafted / this.progress.total) : null;
  }
  get foldable(): boolean { return (this.project?.metadata.series?.length ?? 0) > 3; }
  isOpen(group: ShelfGroup): boolean {
    return !this.foldable || !group.series || (this.foldOverrides.get(group.id) ?? group.id === this.activeBook?.seriesId);
  }
  toggleGroup(group: ShelfGroup): void { this.foldOverrides.set(group.id, !this.isOpen(group)); }
  visibleBooks(group: ShelfGroup) { return visibleShelfBooks(group, this.isOpen(group), this.activeBook?.id ?? null, this.pinned); }
  isMoreActive(): boolean { return MORE_ITEMS.some(item => this.isActive(item.path)); }
  isActive(path: string): boolean {
    const current = this.url.split(/[?#]/)[0];
    if (path === '/casts') return current === path || current === '/cast' || current.startsWith('/cast/');
    return current === path || current.startsWith(path + '/');
  }
  private scrollActiveIntoView(): void {
    this.element.nativeElement.querySelector<HTMLElement>('[data-shelf-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }
  private async loadActiveBook(): Promise<void> {
    const token = ++this.loadToken, book = this.activeBook, project = this.project;
    this.coverUrl = null;
    this.progress = null;
    if (!book || !project) return;
    const cover = book.coverImage?.trim();
    if (cover) {
      void this.electron.getImageAsDataUrl(pathJoin(project.path, cover)).then(url => {
        if (!this.destroyRef.destroyed && token === this.loadToken) { this.coverUrl = url; this.cdr.markForCheck(); }
      }).catch(() => undefined);
    }
    const plan = book.plan?.path?.trim();
    if (!plan) return;
    try {
      const read = await this.electron.readFile(pathJoin(project.path, plan));
      if (!read.success) return;
      const dir = book.plan?.manuscriptDir?.trim();
      const files = dir ? await this.electron.readDirectoryRecursive(pathJoin(project.path, dir), '*') : null;
      const codes = new Set((files?.files ?? []).map(file => manuscriptChapterCode(file.relativePath)).filter((code): code is string => !!code));
      const counts = planChapterProgress(parseBookPlan(read.content ?? ''), codes);
      if (!this.destroyRef.destroyed && token === this.loadToken) {
        this.progress = { total: counts.total, drafted: dir && files?.success ? counts.drafted : null };
        this.cdr.markForCheck();
      }
    } catch { /* A missing plan or image simply has no preview. */ }
  }
}
