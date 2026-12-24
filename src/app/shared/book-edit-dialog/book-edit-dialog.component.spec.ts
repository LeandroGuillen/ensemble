import { CdkTrapFocus } from '@angular/cdk/a11y';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Book } from '../../core/interfaces/project.interface';
import { BookEditActionsService, BookFormData } from '../../core/services/book-edit-actions.service';
import { BookEditDialogService } from '../../core/services/book-edit-dialog.service';
import { BookPlanService } from '../../core/services/book-plan.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { NotificationService } from '../../core/services/notification.service';
import { ProjectService } from '../../core/services/project.service';
import { BookEditDialogComponent } from './book-edit-dialog.component';

@Component({ selector: 'app-book-editor', template: '' })
class StubEditorComponent {
  @Input() book: Book | null = null;
  @Input() seriesList: unknown[] = [];
  @Input() sagasList: unknown[] = [];
  @Input() isVisible = false;
  @Input() saving = false;
  @Output() save = new EventEmitter<BookFormData>();
  @Output() cancel = new EventEmitter<void>();
  @Output() delete = new EventEmitter<Book>();
}

describe('BookEditDialogComponent', () => {
  const book = { id: 'a', name: 'Ashes', color: '#111' } as Book;
  const data = { name: 'Embers', color: '#111' } as BookFormData;

  it('saves, flushes/reopens plan on book routes, handles errors, and navigates on delete', async () => {
    const actions = jasmine.createSpyObj<BookEditActionsService>('BookEditActionsService', ['save', 'confirmAndDelete']);
    const plan = jasmine.createSpyObj<BookPlanService>('BookPlanService', ['flush', 'open', 'refreshDrafts']);
    const toasts = jasmine.createSpyObj<NotificationService>('NotificationService', ['showSuccess', 'showError']);
    const router = { url: '/characters?book=a', navigate: jasmine.createSpy('navigate').and.resolveTo(true) };
    TestBed.configureTestingModule({ imports: [BookEditDialogComponent], providers: [
      { provide: BookEditActionsService, useValue: actions },
      { provide: BookPlanService, useValue: plan },
      { provide: NotificationService, useValue: toasts },
      { provide: ProjectService, useValue: { getCurrentProject: () => ({ metadata: { books: [book], series: [], sagas: [] } }) } },
      { provide: NavigationScopeService, useValue: { scope: { kind: 'book', bookId: 'a' } } },
      { provide: Router, useValue: router },
    ] });
    TestBed.overrideComponent(BookEditDialogComponent, { set: { imports: [CdkTrapFocus, StubEditorComponent] } });
    const dialog = TestBed.inject(BookEditDialogService);
    const fixture = TestBed.createComponent(BookEditDialogComponent);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    // Save from non-book page
    dialog.open('a');
    await component.save(book, data);
    expect(actions.save).toHaveBeenCalledOnceWith(book, data);
    expect(dialog.bookId()).toBeNull();
    expect(plan.flush).not.toHaveBeenCalled();

    // Save from book page flushes before save and refreshes plan
    dialog.open('a');
    router.url = '/book/a?view=timeline';
    actions.save.and.callFake(async () => { expect(plan.flush).toHaveBeenCalled(); return book; });
    await component.save(book, data);
    expect(plan.open).toHaveBeenCalledOnceWith('a');
    expect(plan.refreshDrafts).toHaveBeenCalled();

    // Save failure keeps dialog open and toasts
    dialog.open('a');
    actions.save.and.rejectWith(new Error('code in use'));
    await component.save(book, data);
    expect(dialog.bookId()).toBe('a');
    expect(toasts.showError.calls.mostRecent().args[0]).toContain('code in use');

    // Delete cancelled vs confirmed
    actions.confirmAndDelete.and.resolveTo(false);
    await component.remove(book);
    expect(router.navigate).not.toHaveBeenCalled();
    actions.confirmAndDelete.and.resolveTo(true);
    await component.remove(book);
    expect(dialog.bookId()).toBeNull();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/library']);
  });
});
