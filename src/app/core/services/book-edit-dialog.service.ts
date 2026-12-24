import { Injectable, signal } from '@angular/core';

/** Opens the Edit Book dialog for a book from any page (`BookEditDialogComponent` shows it). */
@Injectable({ providedIn: 'root' })
export class BookEditDialogService {
  private readonly editing = signal<string | null>(null);
  /** Id of the book being edited; null while the dialog is closed. */
  readonly bookId = this.editing.asReadonly();

  open(bookId: string): void {
    this.editing.set(bookId);
  }

  close(): void {
    this.editing.set(null);
  }
}
