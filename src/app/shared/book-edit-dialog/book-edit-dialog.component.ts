import { CdkTrapFocus } from '@angular/cdk/a11y';
import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Book } from '../../core/interfaces/project.interface';
import { BookEditActionsService, BookFormData } from '../../core/services/book-edit-actions.service';
import { BookEditDialogService } from '../../core/services/book-edit-dialog.service';
import { BookPlanService } from '../../core/services/book-plan.service';
import { LoggingService } from '../../core/services/logging.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { getBookDisplayName } from '../../core/utils/book-display.utils';
import { BookEditorComponent } from '../../features/library-management/components/book-editor/book-editor.component';

/** The Edit Book dialog, over whichever page is open. Created each time it opens. */
@Component({
  selector: 'app-book-edit-dialog',
  imports: [CdkTrapFocus, BookEditorComponent],
  template: `
    @if (book; as book) {
      <div cdkTrapFocus [cdkTrapFocusAutoCapture]="true">
      <app-book-editor [book]="book" [seriesList]="metadata?.series ?? []" [sagasList]="metadata?.sagas ?? []"
        [isVisible]="true" [saving]="saving()"
        (save)="save(book, $event)" (cancel)="dialog.close()" (delete)="remove($event)" />
      </div>
    }
  `,
})
export class BookEditDialogComponent {
  readonly dialog = inject(BookEditDialogService);
  private readonly actions = inject(BookEditActionsService);
  private readonly bookPlan = inject(BookPlanService);
  private readonly notifications = inject(NotificationService);
  private readonly logger = inject(LoggingService);
  private readonly router = inject(Router);
  private readonly scope = inject(NavigationScopeService);

  readonly metadata = inject(ProjectService).getCurrentProject()?.metadata;
  /** As it was when the dialog opened: a project save meanwhile must not reset the form. */
  readonly book = this.metadata?.books?.find((book) => book.id === this.dialog.bookId()) ?? null;
  readonly saving = signal(false);

  async save(book: Book, data: BookFormData): Promise<void> {
    if (this.saving()) return;
    // The plan page keeps its file open: write its edits first, then follow a changed plan path.
    const planPage = this.planPageBook() === book.id;
    this.saving.set(true);
    try {
      if (planPage) await this.bookPlan.flush();
      await this.actions.save(book, data);
      this.dialog.close();
      this.notifications.showSuccess('Book updated successfully');
      if (planPage && this.planPageBook() === book.id) {
        await this.bookPlan.open(book.id);
        await this.bookPlan.refreshDrafts();
      }
    } catch (error) {
      this.logger.error('Failed to save book:', error);
      this.notifications.showError(`Failed to save book: ${error}`);
    } finally {
      this.saving.set(false);
    }
  }

  async remove(book: Book): Promise<void> {
    if (this.saving()) return;
    const scope = this.scope.scope;
    this.saving.set(true);
    try {
      if (!(await this.actions.confirmAndDelete(book))) return;
      this.dialog.close();
      this.notifications.showSuccess(`Book "${getBookDisplayName(book)}" deleted successfully`);
      if (scope.kind === 'book' && scope.bookId === book.id) await this.router.navigate(['/library']);
    } catch (error) {
      this.logger.error('Failed to delete book:', error);
      this.notifications.showError(`Failed to delete book: ${error}`);
    } finally {
      this.saving.set(false);
    }
  }

  private planPageBook(): string | null {
    const [, page, id] = this.router.url.split(/[?#]/)[0].split('/');
    return page === 'book' && id ? decodeURIComponent(id) : null;
  }
}
