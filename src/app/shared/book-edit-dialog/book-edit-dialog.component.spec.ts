import { CdkTrapFocus } from '@angular/cdk/a11y';
import { Component, EventEmitter, Input, Output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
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
  let fixture: ComponentFixture<BookEditDialogComponent>;
  let component: BookEditDialogComponent;
  let dialog: BookEditDialogService;
  let actions: jasmine.SpyObj<BookEditActionsService>;
  let plan: jasmine.SpyObj<BookPlanService>;
  let toasts: jasmine.SpyObj<NotificationService>;
  let router: { url: string; navigate: jasmine.Spy };
  let scope: { scope: unknown };

  beforeEach(() => {
    actions = jasmine.createSpyObj('BookEditActionsService', ['save', 'confirmAndDelete']);
    plan = jasmine.createSpyObj('BookPlanService', ['flush', 'open', 'refreshDrafts']);
    toasts = jasmine.createSpyObj('NotificationService', ['showSuccess', 'showError']);
    router = { url: '/characters?book=a', navigate: jasmine.createSpy('navigate').and.resolveTo(true) };
    scope = { scope: { kind: 'book', bookId: 'a' } };
    TestBed.configureTestingModule({ imports: [BookEditDialogComponent], providers: [
      { provide: BookEditActionsService, useValue: actions },
      { provide: BookPlanService, useValue: plan },
      { provide: NotificationService, useValue: toasts },
      { provide: ProjectService, useValue: { getCurrentProject: () => ({ metadata: { books: [book], series: [], sagas: [] } }) } },
      { provide: NavigationScopeService, useValue: scope },
      { provide: Router, useValue: router },
    ] });
    TestBed.overrideComponent(BookEditDialogComponent, { set: { imports: [CdkTrapFocus, StubEditorComponent] } });
    dialog = TestBed.inject(BookEditDialogService);
    dialog.open('a');
    fixture = TestBed.createComponent(BookEditDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('saves from any page and leaves the plan alone', async () => {
    await component.save(book, data);
    expect(actions.save).toHaveBeenCalledOnceWith(book, data);
    expect(dialog.bookId()).toBeNull();
    expect(plan.flush).not.toHaveBeenCalled();
    expect(plan.open).not.toHaveBeenCalled();
  });

  it('writes the open plan before saving and follows a changed plan file', async () => {
    router.url = '/book/a?view=timeline';
    actions.save.and.callFake(async () => { expect(plan.flush).toHaveBeenCalled(); return book; });
    await component.save(book, data);
    expect(plan.open).toHaveBeenCalledOnceWith('a');
    expect(plan.refreshDrafts).toHaveBeenCalled();
  });

  it('stays open when saving fails', async () => {
    actions.save.and.rejectWith(new Error('code in use'));
    await component.save(book, data);
    expect(dialog.bookId()).toBe('a');
    expect(toasts.showError.calls.mostRecent().args[0]).toContain('code in use');
  });

  it('leaves the page of a deleted book, and stays when the delete is cancelled', async () => {
    actions.confirmAndDelete.and.resolveTo(false);
    await component.remove(book);
    expect(dialog.bookId()).toBe('a');
    expect(router.navigate).not.toHaveBeenCalled();
    actions.confirmAndDelete.and.resolveTo(true);
    await component.remove(book);
    expect(dialog.bookId()).toBeNull();
    expect(router.navigate).toHaveBeenCalledOnceWith(['/library']);
  });
});
