import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BehaviorSubject, combineLatest } from 'rxjs';
import { Book, Project } from '../interfaces/project.interface';
import { manuscriptChapterCode, parseBookPlan, planChapterProgress } from '../utils/book-plan.utils';
import { isSameOrInsidePath, pathJoin } from '../utils/path.utils';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { NavigationScopeService } from './navigation-scope.service';
import { ProjectService } from './project.service';

/** Chapter counts of a book's plan; `drafted` is null without a manuscript folder. */
export interface BookProgress {
  total: number;
  drafted: number | null;
}

const LAST_BOOK_KEY = 'ensemble:last-book:';

const normalize = (path: string): string => path.replace(/\\/g, '/');

/**
 * The book being worked in, or the last one opened when the user is in The World,
 * with its chapter progress (read from the plan file and the manuscript folder).
 * The classic sidebar shows it as a card.
 */
@Injectable({ providedIn: 'root' })
export class CurrentBookService {
  private readonly projects = inject(ProjectService);
  private readonly scope = inject(NavigationScopeService);
  private readonly electron = inject(ElectronService);
  private readonly watcher = inject(FileWatcherService);

  private readonly bookSubject = new BehaviorSubject<Book | null>(null);
  readonly book$ = this.bookSubject.asObservable();

  private readonly progressSubject = new BehaviorSubject<BookProgress | null>(null);
  /** Progress of the current book; null when it has no plan file (or none was opened yet). */
  readonly progress$ = this.progressSubject.asObservable();

  /** Identity of what the progress was read from, to reload only when it changes. */
  private sourceKey = '';
  private loadToken = 0;
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    combineLatest([this.projects.currentProject$, this.scope.scope$]).pipe(takeUntilDestroyed()).subscribe(([project, scope]) => {
      const find = (id: string | null): Book | undefined => project?.metadata?.books?.find((candidate) => candidate.id === id);
      const open = scope.kind === 'book' ? find(scope.bookId) : undefined;
      if (project && open) this.remember(project.path, open.id);
      const book = open ?? (project ? find(this.lastBookId(project.path)) : undefined) ?? null;
      if (book !== this.bookSubject.value) this.bookSubject.next(book);
      const key = this.keyFor(project, book);
      if (key !== this.sourceKey) {
        this.sourceKey = key;
        void this.loadProgress();
      }
    });
    this.watcher.fileChanges$.pipe(takeUntilDestroyed()).subscribe((event) => this.onFileChange(event));
  }

  /**
   * Reads the current book's progress again. The manuscript folder is usually
   * outside the watched folders, so the sidebar calls this when the window
   * regains focus (a chapter written in another editor).
   */
  refresh(): void {
    if (this.sourceKey) void this.loadProgress();
  }

  private lastBookId(projectPath: string): string | null {
    try {
      return localStorage.getItem(LAST_BOOK_KEY + projectPath);
    } catch {
      return null;
    }
  }

  private remember(projectPath: string, bookId: string): void {
    try {
      localStorage.setItem(LAST_BOOK_KEY + projectPath, bookId);
    } catch { /* Without storage only the open book is known. */ }
  }

  private keyFor(project: Project | null | undefined, book: Book | null): string {
    if (!project || !book) return '';
    return [project.path, book.id, book.plan?.path ?? '', book.plan?.manuscriptDir ?? ''].join('|');
  }

  private onFileChange(event: FileChangeEvent): void {
    const project = this.projects.getCurrentProject();
    const book = this.bookSubject.value;
    if (!project) return;
    if (!book || !this.affectsProgress(project, book, event)) return;
    // Saving a chapter or the plan fires several events; read once they settle.
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => {
      this.reloadTimer = null;
      void this.loadProgress();
    }, 400);
  }

  private async loadProgress(): Promise<void> {
    const token = ++this.loadToken;
    const project = this.projects.getCurrentProject();
    const book = this.bookSubject.value;
    const progress = project && book ? await this.readProgress(project, book) : null;
    if (token === this.loadToken) this.progressSubject.next(progress);
  }

  /** Chapter counts of any book; null when it has no readable plan file. */
  async readProgress(project: Project, book: Book): Promise<BookProgress | null> {
    const planPath = book.plan?.path?.trim();
    if (!planPath) return null;
    try {
      const read = await this.electron.readFile(pathJoin(project.path, planPath));
      if (!read.success) return null;
      const dir = book.plan?.manuscriptDir?.trim();
      const drafted = dir ? await this.draftedCodes(pathJoin(project.path, dir)) : null;
      const counts = planChapterProgress(parseBookPlan(read.content ?? ''), drafted ?? new Set());
      return { total: counts.total, drafted: drafted ? counts.drafted : null };
    } catch {
      return null;
    }
  }

  /** Whether a changed file is the book's plan or inside its manuscript folder. */
  affectsProgress(project: Project, book: Book, event: FileChangeEvent): boolean {
    const planPath = book.plan?.path?.trim();
    if (!planPath) return false;
    const changed = normalize(event.path);
    const dir = book.plan?.manuscriptDir?.trim();
    return changed === normalize(pathJoin(project.path, planPath))
      || (!!dir && isSameOrInsidePath(pathJoin(project.path, dir), changed));
  }

  private async draftedCodes(absoluteDir: string): Promise<Set<string>> {
    const result = await this.electron.readDirectoryRecursive(absoluteDir, '*');
    const codes = new Set<string>();
    for (const file of result.files ?? []) {
      const code = manuscriptChapterCode(file.relativePath);
      if (code) codes.add(code);
    }
    return codes;
  }
}
