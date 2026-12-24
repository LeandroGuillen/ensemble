import { ScopeSearchService } from '../../shared/scope-filter/scope-search.service';
import { ListMotionDirective } from '../../shared/list-motion/list-motion.directive';
import { SagaZoomService } from '../../core/services/saga-zoom.service';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  ViewChild,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BehaviorSubject, combineLatest, map } from 'rxjs';
import { Book } from '../../core/interfaces/project.interface';
import { KnowledgeNote, KnowledgeService } from '../../core/services/knowledge.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import { OTHER_KNOWLEDGE_TYPE } from '../../core/utils/knowledge-file.utils';
import {
  isBlockingDialogOpen,
  isEditableKeyboardTarget,
  isInteractiveKeyboardTarget,
  moveListSelection,
  plainLetterKey,
} from '../../core/utils/list-keyboard.utils';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { ExcerptPipe } from '../../shared/pipes/excerpt.pipe';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';

export type KnowledgeGroupBy = 'type' | 'az';

export interface KnowledgeBookMark {
  id: string;
  label: string;
  color: string;
  linked: boolean;
}

export interface KnowledgeCardItem {
  note: KnowledgeNote;
  /** Index across currently visible cards for keyboard navigation. */
  flatIndex: number;
  /** Compact folder path displayed on the card. */
  displayPath: string;
  /** Book marks when linked to at least one book; empty when "Not in any book". */
  bookMarks: KnowledgeBookMark[];
  /** Accessible summary of linked books. */
  booksAriaLabel: string;
}

export interface KnowledgeGroupSection {
  key: string;
  label: string;
  count: number;
  collapsed: boolean;
  items: KnowledgeCardItem[];
}

interface KnowledgeListViewModel {
  bookId: string;
  groups: KnowledgeGroupSection[];
  flatNotes: KnowledgeNote[];
  totalVisible: number;
  totalInProject: number;
  existingTypes: string[];
  collapsible: boolean;
}

/** Folding type sections activate when there are more than this many types. */
export const FOLDABLE_TYPE_THRESHOLD = 8;

@Component({
  selector: 'app-knowledge-list',
  imports: [ListMotionDirective, ProjectReadOnlyDirective, FormsModule, RouterLink, PageHeaderComponent, ExcerptPipe],
  templateUrl: './knowledge-list.component.html',
  styleUrls: ['./knowledge-list.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KnowledgeListComponent implements OnInit {
  private readonly sagaZoom = inject(SagaZoomService);
  private readonly knowledge = inject(KnowledgeService);
  private readonly projects = inject(ProjectService);
  private readonly toasts = inject(NotificationService);
  private readonly protection = inject(ProjectWriteProtectionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly scopeSearch = inject(ScopeSearchService);

  @ViewChild('newNoteNameInput') private newNoteNameInput?: ElementRef<HTMLInputElement>;

  private readonly searchSubject = new BehaviorSubject<string>('');
  private readonly groupBySubject = new BehaviorSubject<KnowledgeGroupBy>('type');
  private readonly collapsedTypesSubject = new BehaviorSubject<ReadonlySet<string>>(new Set());

  search = '';
  groupBy: KnowledgeGroupBy = 'type';
  bookId = '';
  groups: KnowledgeGroupSection[] = [];
  readonly groupMotionKey = (group: KnowledgeGroupSection) => group.key;
  readonly noteMotionKey = (item: KnowledgeGroupSection['items'][number]) => item.note.id;
  flatNotes: KnowledgeNote[] = [];
  totalVisible = 0;
  totalInProject = 0;
  existingTypes: string[] = [];
  collapsible = false;

  loading = true;
  errorMessage: string | null = null;
  selectedIndex = -1;

  creating = false;
  creatingSubmitting = false;
  newNoteName = '';
  newNoteType = '';

  get readOnly(): boolean {
    return !!this.protection.readOnlyPath;
  }

  ngOnInit(): void {
    combineLatest([
      this.knowledge.notes$,
      this.projects.currentProject$,
      this.route.queryParamMap,
      this.searchSubject,
      this.groupBySubject,
      this.collapsedTypesSubject,
    ])
      .pipe(
        map(([notes, project, params, search, groupBy, collapsedTypes]) =>
          this.buildViewModel(
            notes,
            project?.metadata.books ?? [],
            params.get('book')?.trim() || '',
            search,
            groupBy,
            collapsedTypes
          )
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((vm) => {
        const scopeChanged = vm.bookId !== this.bookId;
        this.bookId = vm.bookId;
        this.groups = vm.groups;
        this.flatNotes = vm.flatNotes;
        this.totalVisible = vm.totalVisible;
        this.totalInProject = vm.totalInProject;
        this.existingTypes = vm.existingTypes;
        this.collapsible = vm.collapsible;
        if (scopeChanged || this.selectedIndex >= this.flatNotes.length) {
          this.selectedIndex = -1;
        }
        this.cdr.markForCheck();
      });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      if (params.get('new') === '1' && !this.readOnly) {
        this.openCreateForm();
        const nextParams = { ...this.route.snapshot.queryParams };
        delete nextParams['new'];
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: nextParams,
          replaceUrl: true,
        });
      }
    });

    this.scopeSearch.term$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(term => {
      if (term !== null && term !== this.search) this.onSearchChange(term);
    });

    void this.refresh();
  }

  onSearchChange(value: string): void {
    this.search = value;
    this.selectedIndex = -1;
    this.searchSubject.next(value);
  }

  clearSearch(): void {
    if (this.scopeSearch.active) this.scopeSearch.clear();
    else this.onSearchChange('');
  }

  onGroupByChange(value: KnowledgeGroupBy): void {
    this.groupBy = value;
    this.selectedIndex = -1;
    this.groupBySubject.next(value);
  }

  toggleGroup(typeKey: string): void {
    if (!this.collapsible) return;
    const next = new Set(this.collapsedTypesSubject.value);
    if (next.has(typeKey)) next.delete(typeKey);
    else next.add(typeKey);
    this.selectedIndex = -1;
    this.collapsedTypesSubject.next(next);
  }

  async refresh(): Promise<void> {
    this.loading = true;
    this.errorMessage = null;
    this.cdr.markForCheck();
    try {
      await this.knowledge.load(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.errorMessage = message;
      this.toasts.showError(message);
    } finally {
      this.loading = false;
      this.cdr.markForCheck();
    }
  }

  openCreateForm(): void {
    if (this.readOnly) return;
    this.creating = true;
    this.newNoteName = '';
    this.newNoteType = '';
    this.cdr.markForCheck();
    setTimeout(() => {
      this.newNoteNameInput?.nativeElement.focus();
    }, 0);
  }

  cancelCreateForm(): void {
    this.creating = false;
    this.creatingSubmitting = false;
    this.newNoteName = '';
    this.newNoteType = '';
    this.cdr.markForCheck();
  }

  async submitNewNote(): Promise<void> {
    if (this.readOnly || this.creatingSubmitting) return;
    const name = this.newNoteName.trim();
    if (!name) return;
    this.creatingSubmitting = true;
    this.cdr.markForCheck();
    try {
      const created = await this.knowledge.createNote(
        name,
        this.newNoteType,
        this.bookId ? [this.bookId] : []
      );
      this.creating = false;
      this.newNoteName = '';
      this.newNoteType = '';
      this.openNote(created);
    } catch (error) {
      this.toasts.showError(error instanceof Error ? error.message : String(error));
    } finally {
      this.creatingSubmitting = false;
      this.cdr.markForCheck();
    }
  }

  noteQueryParams(note: KnowledgeNote): Record<string, string> {
    return this.bookId ? { path: note.id, book: this.bookId } : { path: note.id };
  }

  openNote(note: KnowledgeNote): void {
    void this.router.navigate(['/knowledge/note'], {
      queryParams: this.noteQueryParams(note),
    });
  }

  @HostListener('document:keydown', ['$event'])
  handleKeyboardEvent(event: KeyboardEvent): void {
    if (this.sagaZoom?.blocksPageShortcut(event)) return;
    if (event.key === 'Escape' && this.creating && !isBlockingDialogOpen()) {
      event.preventDefault();
      this.cancelCreateForm();
      return;
    }

    if (isBlockingDialogOpen() || isEditableKeyboardTarget(event.target)) {
      return;
    }

    const list = this.flatNotes;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.length === 0) return;
      this.selectedIndex = moveListSelection(
        this.selectedIndex,
        event.key === 'ArrowDown' ? 'down' : 'up',
        list.length
      );
      this.scrollToSelectedNote();
      this.cdr.markForCheck();
      return;
    }

    if (
      event.key === 'Enter' &&
      this.selectedIndex >= 0 &&
      !isInteractiveKeyboardTarget(event.target)
    ) {
      event.preventDefault();
      const selected = list[this.selectedIndex];
      if (selected) {
        this.openNote(selected);
      }
      return;
    }

    if (plainLetterKey(event) === 'n' && !this.readOnly) {
      event.preventDefault();
      this.openCreateForm();
    }
  }

  private scrollToSelectedNote(): void {
    if (this.selectedIndex < 0) return;
    setTimeout(() => {
      const element = document.querySelector(
        `.knowledge-card[data-index="${this.selectedIndex}"]`
      ) as HTMLElement | null;
      element?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 0);
  }

  private buildViewModel(
    notes: readonly KnowledgeNote[],
    books: readonly Book[],
    bookId: string,
    search: string,
    groupBy: KnowledgeGroupBy,
    collapsedTypes: ReadonlySet<string>
  ): KnowledgeListViewModel {
    const existingTypes = this.knowledge.getExistingTypes(notes);
    const query = search.trim().toLowerCase();

    const filtered = notes.filter((note) => {
      if (bookId && !note.books.includes(bookId)) return false;
      if (!query) return true;
      return (
        note.name.toLowerCase().includes(query) ||
        note.body.toLowerCase().includes(query) ||
        note.type.toLowerCase().includes(query) ||
        note.folderPath.toLowerCase().includes(query)
      );
    });

    const sorted = [...filtered].sort((a, b) => {
      const byName = a.name.localeCompare(b.name, undefined, {
        sensitivity: 'base',
        numeric: true,
      });
      return byName !== 0 ? byName : a.id.localeCompare(b.id);
    });

    const bookById = new Map(books.map((book) => [book.id, book]));

    const buildCard = (note: KnowledgeNote, flatIndex: number): KnowledgeCardItem => {
      const displayPath = groupBy === 'type' ? note.subPath : note.subPath || note.type;
      const { bookMarks, booksAriaLabel } = this.buildBookMarks(note, books, bookById);
      return { note, flatIndex, displayPath, bookMarks, booksAriaLabel };
    };

    if (groupBy === 'az') {
      const items = sorted.map((note, idx) => buildCard(note, idx));
      const groups: KnowledgeGroupSection[] = items.length
        ? [{ key: 'all', label: 'All knowledge', count: items.length, collapsed: false, items }]
        : [];
      return {
        bookId,
        groups,
        flatNotes: sorted,
        totalVisible: sorted.length,
        totalInProject: notes.length,
        existingTypes,
        collapsible: false,
      };
    }

    const byType = new Map<string, KnowledgeNote[]>();
    for (const note of sorted) {
      const list = byType.get(note.type);
      if (list) list.push(note);
      else byType.set(note.type, [note]);
    }

    const typeKeys = [...byType.keys()].sort((a, b) => {
      if (a === OTHER_KNOWLEDGE_TYPE && b !== OTHER_KNOWLEDGE_TYPE) return 1;
      if (b === OTHER_KNOWLEDGE_TYPE && a !== OTHER_KNOWLEDGE_TYPE) return -1;
      return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
    });

    const collapsible = typeKeys.length > FOLDABLE_TYPE_THRESHOLD;
    const flatNotes: KnowledgeNote[] = [];
    const groups: KnowledgeGroupSection[] = [];

    for (const typeKey of typeKeys) {
      const typeNotes = byType.get(typeKey)!;
      const collapsed = collapsible && collapsedTypes.has(typeKey);
      const items: KnowledgeCardItem[] = [];
      if (!collapsed) {
        for (const note of typeNotes) {
          const flatIndex = flatNotes.length;
          flatNotes.push(note);
          items.push(buildCard(note, flatIndex));
        }
      }
      groups.push({
        key: typeKey,
        label: typeKey,
        count: typeNotes.length,
        collapsed,
        items,
      });
    }

    return {
      bookId,
      groups,
      flatNotes,
      totalVisible: sorted.length,
      totalInProject: notes.length,
      existingTypes,
      collapsible,
    };
  }

  private buildBookMarks(
    note: KnowledgeNote,
    books: readonly Book[],
    bookById: ReadonlyMap<string, Book>
  ): { bookMarks: KnowledgeBookMark[]; booksAriaLabel: string } {
    if (note.books.length === 0) {
      return { bookMarks: [], booksAriaLabel: 'Not in any book' };
    }

    const linkedSet = new Set(note.books);
    const marks: KnowledgeBookMark[] = [];
    const linkedLabels: string[] = [];

    for (const book of books) {
      const linked = linkedSet.has(book.id);
      const label = getBookDisplayName(book);
      if (linked) linkedLabels.push(label);
      marks.push({
        id: book.id,
        label,
        color: book.color || 'var(--color-accent-primary)',
        linked,
      });
    }

    for (const id of note.books) {
      if (!bookById.has(id)) {
        linkedLabels.push(id);
        marks.push({
          id,
          label: id,
          color: 'var(--color-text-muted)',
          linked: true,
        });
      }
    }

    return {
      bookMarks: marks,
      booksAriaLabel: `In books: ${linkedLabels.join(', ')}`,
    };
  }
}
