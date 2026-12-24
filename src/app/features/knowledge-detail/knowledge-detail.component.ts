import { SagaZoomService } from '../../core/services/saga-zoom.service';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  HostListener,
  OnDestroy,
  OnInit,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Book } from '../../core/interfaces/project.interface';
import {
  KnowledgeConflictError,
  KnowledgeNote,
  KnowledgeService,
} from '../../core/services/knowledge.service';
import { ModalService } from '../../core/services/modal.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { ProjectWriteProtectionService } from '../../core/services/project-write-protection.service';
import { WikiLinkTargetsService } from '../../core/services/wiki-link-targets.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import { OTHER_KNOWLEDGE_TYPE, normalizeKnowledgeId } from '../../core/utils/knowledge-file.utils';
import { ResolvedWikiLink, WikiLinkSuggestion } from '../../core/utils/wiki-links.utils';
import { MarkdownEditorComponent } from '../../shared/markdown-editor/markdown-editor.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { ProjectReadOnlyDirective } from '../../shared/project-read-only.directive';

@Component({
  selector: 'app-knowledge-detail',
  imports: [
    ProjectReadOnlyDirective,
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    MarkdownEditorComponent,
  ],
  templateUrl: './knowledge-detail.component.html',
  styleUrls: ['./knowledge-detail.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KnowledgeDetailComponent implements OnInit, OnDestroy {
  private readonly sagaZoom = inject(SagaZoomService);
  private readonly knowledge = inject(KnowledgeService);
  private readonly projects = inject(ProjectService);
  private readonly wikiLinkTargets = inject(WikiLinkTargetsService);
  private readonly modal = inject(ModalService);
  private readonly toasts = inject(NotificationService);
  private readonly protection = inject(ProjectWriteProtectionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  get readOnly(): boolean {
    return !!this.protection.readOnlyPath;
  }

  linkResolver: (target: string) => ResolvedWikiLink | null = () => null;
  linkSuggestions: WikiLinkSuggestion[] = [];

  note: KnowledgeNote | null = null;
  books: Book[] = [];
  existingTypes: string[] = [];

  bookId = '';
  nameModel = '';
  bodyModel = '';
  selectedBooks: string[] = [];
  moveTargetType = '';

  loading = true;
  saving = false;
  moving = false;
  dirty = false;
  conflict = false;
  deleted = false;
  notFound = false;

  private leavePrompt: Promise<boolean> | null = null;
  private request = 0;

  ngOnInit(): void {
    this.wikiLinkTargets
      .targets$('character')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ resolve, suggestions }) => {
        this.linkResolver = resolve;
        this.linkSuggestions = suggestions;
        this.cdr.markForCheck();
      });

    this.projects.currentProject$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((project) => {
        this.books = project?.metadata.books ?? [];
        this.cdr.markForCheck();
      });

    this.knowledge.notes$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((notes) => {
        this.existingTypes = this.knowledge.getExistingTypes(notes);
        if (!this.note || this.saving || this.moving || this.loading) {
          this.cdr.markForCheck();
          return;
        }
        const latest = notes.find((item) => item.id === this.note!.id);
        if (!latest) {
          this.deleted = true;
          this.conflict = true;
          this.cdr.markForCheck();
          return;
        }
        if (latest.raw === this.note.raw) {
          this.cdr.markForCheck();
          return;
        }
        if (this.dirty) {
          this.conflict = true;
        } else {
          this.accept(latest);
        }
        this.cdr.markForCheck();
      });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        this.bookId = params.get('book')?.trim() || '';
        const path = params.get('path') || '';
        void this.open(path);
      });
  }

  get displayName(): string {
    return this.nameModel.trim() || this.note?.name || 'Knowledge note';
  }

  get backQueryParams(): Record<string, string> {
    return this.bookId ? { book: this.bookId } : {};
  }

  get moveOptions(): string[] {
    const set = new Set<string>(this.existingTypes);
    set.add(OTHER_KNOWLEDGE_TYPE);
    return [...set].sort((a, b) => {
      if (a === OTHER_KNOWLEDGE_TYPE && b !== OTHER_KNOWLEDGE_TYPE) return 1;
      if (b === OTHER_KNOWLEDGE_TYPE && a !== OTHER_KNOWLEDGE_TYPE) return -1;
      return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
    });
  }

  get missingBooks(): string[] {
    return this.selectedBooks.filter((id) => !this.books.some((book) => book.id === id));
  }

  bookName(book: Book): string {
    return getBookDisplayName(book);
  }

  changed(): void {
    this.dirty = true;
  }

  toggleBook(bookId: string): void {
    if (this.readOnly) return;
    this.selectedBooks = this.selectedBooks.includes(bookId)
      ? this.selectedBooks.filter((id) => id !== bookId)
      : [...this.selectedBooks, bookId];
    this.changed();
  }

  async save(force = false): Promise<void> {
    if (this.readOnly) return;
    if (!this.note || this.saving || this.moving || this.loading) return;
    if (!force && (this.conflict || this.deleted)) return;

    const trimmedName = this.nameModel.trim();
    if (!trimmedName) {
      this.toasts.showError('Enter a name for the note.');
      return;
    }

    this.saving = true;
    this.cdr.markForCheck();
    try {
      const previousId = this.note.id;
      const saved = await this.knowledge.saveChanges(
        this.note.id,
        {
          body: this.bodyModel,
          books: this.selectedBooks,
          name: trimmedName,
        },
        this.note.raw,
        { force }
      );
      this.accept(saved);
      this.saving = false;
      if (saved.id !== previousId) {
        await this.router.navigate(['/knowledge/note'], {
          queryParams: this.bookId ? { path: saved.id, book: this.bookId } : { path: saved.id },
          replaceUrl: true,
        });
      }
    } catch (error) {
      if (error instanceof KnowledgeConflictError) {
        this.conflict = true;
        if (error.diskContent === null) this.deleted = true;
      }
      this.toasts.showError(error instanceof Error ? error.message : String(error));
    } finally {
      this.saving = false;
      this.cdr.markForCheck();
    }
  }

  async reloadFromDisk(): Promise<void> {
    if (
      this.dirty &&
      !(await this.modal.confirm(
        'Discard your unsaved changes and reload this note from disk?',
        'Reload note',
        { confirmText: 'Discard and reload', cancelText: 'Keep editing' }
      ))
    ) {
      return;
    }
    const id = this.note?.id || this.route.snapshot.queryParamMap.get('path') || '';
    try {
      await this.knowledge.load(true);
      await this.open(id);
    } catch (error) {
      this.toasts.showError(error instanceof Error ? error.message : String(error));
    }
  }

  async keepMine(): Promise<void> {
    await this.save(true);
  }

  async moveToType(): Promise<void> {
    if (this.readOnly || !this.note || this.saving || this.moving || this.conflict || this.deleted) {
      return;
    }
    const target = this.moveTargetType.trim() || OTHER_KNOWLEDGE_TYPE;
    if (target.toLowerCase() === this.note.type.toLowerCase() && !this.note.subPath) {
      return;
    }

    if (this.dirty) {
      const saveFirst = await this.modal.confirm(
        'Save your unsaved changes before moving this note to another type?',
        'Save and move',
        { confirmText: 'Save and move', cancelText: 'Cancel' }
      );
      if (!saveFirst) return;
      await this.save();
      if (this.dirty || this.conflict || !this.note) return;
    }

    this.moving = true;
    this.cdr.markForCheck();
    try {
      const moved = await this.knowledge.moveToType(this.note.id, target);
      this.accept(moved);
      this.moving = false;
      await this.router.navigate(['/knowledge/note'], {
        queryParams: this.bookId ? { path: moved.id, book: this.bookId } : { path: moved.id },
        replaceUrl: true,
      });
    } catch (error) {
      this.toasts.showError(error instanceof Error ? error.message : String(error));
    } finally {
      this.moving = false;
      this.cdr.markForCheck();
    }
  }

  async confirmDelete(): Promise<void> {
    if (this.readOnly || !this.note || this.saving || this.moving || this.conflict || this.deleted) {
      return;
    }
    const ok = await this.modal.confirm(
      `Delete "${this.note.name}"?\n\nThe Markdown file moves to the system Trash. Its folder is kept. You can undo for 15 seconds.`,
      'Delete note',
      { confirmText: 'Delete', danger: true }
    );
    if (ok) await this.delete();
  }

  cancel(): void {
    void this.router.navigate(['/knowledge'], { queryParams: this.backQueryParams });
  }

  async openDescriptionLink(href: string): Promise<void> {
    if (!/^#\/(character-draft|character|location|house)(?:\/|\?)/.test(href)) return;
    await this.router.navigateByUrl(href.slice(1));
  }

  canLeave(discardAndClose = false): boolean | Promise<boolean> {
    if (!discardAndClose && (this.saving || this.moving)) return false;
    if (!this.dirty) return true;
    this.leavePrompt ??= this.modal
      .confirm(
        discardAndClose
          ? 'This project is read-only. Discard your unsaved changes and close?'
          : 'You have unsaved changes. Are you sure you want to leave?',
        'Discard Changes',
        {
          confirmText: discardAndClose ? 'Discard and close' : 'Discard',
          cancelText: 'Keep Editing',
          danger: false,
        }
      )
      .finally(() => {
        this.leavePrompt = null;
      });
    return this.leavePrompt;
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (this.sagaZoom?.blocksPageShortcut(event)) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      if (document.querySelector('.modal-overlay, .command-palette-backdrop, .shortcuts-backdrop')) {
        return;
      }
      event.preventDefault();
      void this.save();
      return;
    }
    if (
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      !this.saving &&
      !this.moving &&
      !document.querySelector('.modal-overlay, .command-palette-backdrop, .shortcuts-backdrop')
    ) {
      event.preventDefault();
      this.cancel();
    }
  }

  ngOnDestroy(): void {
    ++this.request;
  }

  private async open(rawPath: string): Promise<void> {
    const id = normalizeKnowledgeId(rawPath);
    if (this.note && this.note.id === id && !this.deleted && !this.conflict) {
      this.loading = false;
      this.cdr.markForCheck();
      return;
    }

    const request = ++this.request;
    this.loading = true;
    this.note = null;
    this.dirty = false;
    this.conflict = false;
    this.deleted = false;
    this.notFound = false;
    this.cdr.markForCheck();

    try {
      const project = this.projects.getCurrentProject();
      if (!project) throw new Error('Select a project first.');
      if (!id) {
        this.notFound = true;
        return;
      }
      await this.knowledge.load();
      if (request !== this.request || this.destroyRef.destroyed) return;
      const found = this.knowledge.getById(id);
      if (!found) {
        this.notFound = true;
        return;
      }
      this.accept(found);
    } catch (error) {
      if (request === this.request) {
        this.toasts.showError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (request === this.request && !this.destroyRef.destroyed) {
        this.loading = false;
        this.cdr.markForCheck();
      }
    }
  }

  private accept(note: KnowledgeNote): void {
    this.note = note;
    this.nameModel = note.name;
    this.bodyModel = note.body;
    this.selectedBooks = [...note.books];
    this.moveTargetType = note.type;
    this.dirty = false;
    this.conflict = false;
    this.deleted = false;
    this.notFound = false;
  }

  private async delete(): Promise<void> {
    if (this.readOnly || !this.note || this.saving || this.moving || this.conflict) return;
    this.saving = true;
    this.cdr.markForCheck();
    try {
      await this.knowledge.deleteNote(this.note.id, this.note.raw);
      this.dirty = false;
      this.saving = false;
      await this.router.navigate(['/knowledge'], { queryParams: this.backQueryParams });
    } catch (error) {
      if (error instanceof KnowledgeConflictError) {
        this.conflict = true;
      }
      this.toasts.showError(error instanceof Error ? error.message : String(error));
    } finally {
      this.saving = false;
      this.cdr.markForCheck();
    }
  }
}
