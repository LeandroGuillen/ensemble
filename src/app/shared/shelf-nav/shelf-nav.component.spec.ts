import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { ShelfNavComponent } from './shelf-nav.component';
import { ProjectService } from '../../core/services/project.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { CurrentBookService } from '../../core/services/current-book.service';
import { BookEditDialogService } from '../../core/services/book-edit-dialog.service';
import { FileWatcherService } from '../../core/services/file-watcher.service';
import { ElectronService } from '../../core/services/electron.service';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { Book, Project } from '../../core/interfaces/project.interface';

@Component({ template: '' })
class EmptyPageComponent {}

describe('ShelfNavComponent', () => {
  let fixture: ComponentFixture<ShelfNavComponent>;
  let scope$: BehaviorSubject<NavigationScope>;
  let books: Book[];
  let project: Project;
  let electron: jasmine.SpyObj<ElectronService>;
  let currentBooks: { readProgress: jasmine.Spy; affectsProgress: jasmine.Spy };
  let project$: BehaviorSubject<Project>;

  beforeEach(async () => {
    books = Array.from({ length: 24 }, (_, index) => ({ id: `b${index}`, name: `Book ${index}`, color: '#778899', seriesId: `s${Math.floor(index / 6)}`, code: `B${index}` }));
    books[7].coverImage = 'covers/seven.png';
    books[7].plan = { path: 'plans/seven.md', manuscriptDir: 'drafts' } as Book['plan'];
    project = { path: '/fiction', metadata: { projectName: 'Test', version: '1', categories: [], tags: [], settings: { defaultCategory: '' }, books, series: Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, name: `Series ${i}` })), sagas: [] } } as Project;
    scope$ = new BehaviorSubject<NavigationScope>({ kind: 'book', bookId: 'b7' });
    electron = jasmine.createSpyObj('ElectronService', ['getImageAsDataUrl']);
    project$ = new BehaviorSubject(project);
    currentBooks = {
      readProgress: jasmine.createSpy('readProgress').and.resolveTo({ total: 2, drafted: 1 }),
      affectsProgress: jasmine.createSpy('affectsProgress').and.returnValue(false),
    };
    electron.getImageAsDataUrl.and.resolveTo('data:image/png;base64,abc');
    await TestBed.configureTestingModule({ imports: [ShelfNavComponent], providers: [
      provideRouter([]),
      { provide: ProjectService, useValue: { currentProject$: project$ } },
      { provide: NavigationScopeService, useValue: { scope$, scope: scope$.value } },
      { provide: CurrentBookService, useValue: currentBooks },
      { provide: FileWatcherService, useValue: { fileChanges$: new Subject() } },
      { provide: ElectronService, useValue: electron },
    ] }).compileComponents();
    fixture = TestBed.createComponent(ShelfNavComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 0));
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
  });

  it('folds a long shelf while retaining the open book', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.group-heading[aria-expanded="true"]').length).toBe(1);
    expect(el.querySelector('.spine.open')?.textContent).toContain('Book 7');
    expect(el.querySelector('.spine.open img')?.getAttribute('src')).toContain('data:image/png');
    expect(el.querySelector('.spine.open')?.textContent).toContain('1 of 2 drafted');
    expect(el.querySelectorAll('.spine').length).toBe(6);
    (el.querySelector('.group-heading[aria-expanded="false"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.spine').length).toBe(12);
  });

  it('edits the open book from its card, without opening a link', () => {
    const el = fixture.nativeElement as HTMLElement;
    const buttons = el.querySelectorAll<HTMLButtonElement>('.spine-edit');
    expect(buttons.length).toBe(1);
    expect(buttons[0].closest('a')).toBeNull();
    expect(buttons[0].parentElement!.querySelector('.spine.open')).not.toBeNull();
    buttons[0].click();
    expect(TestBed.inject(BookEditDialogService).bookId()).toBe('b7');
  });

  it('keeps the cover while the project is saved or the window comes back', () => {
    const component = fixture.componentInstance;
    project$.next({ ...project, metadata: { ...project.metadata, books: books.map(book => ({ ...book })) } });
    component.refresh();
    expect(component.bookDetails.get('b7')?.coverUrl).toContain('data:image/png');
    expect(component.bookDetails.get('b7')?.progress).toEqual({ total: 2, drafted: 1 });
    expect(electron.getImageAsDataUrl).toHaveBeenCalledTimes(1);
  });

  it('keeps the title nodes and reserves details before the incoming cover and progress arrive', async () => {
    const el = fixture.nativeElement as HTMLElement;
    const oldTitle = el.querySelector('.spine.open .spine-title');
    const newTitle = el.querySelector('.spine[href="/book/b8"] .spine-title');
    const worldHeight = el.querySelector('.world')!.getBoundingClientRect().height;
    books[8].coverImage = 'covers/eight.png';
    books[8].plan = { path: 'plans/eight.md' };
    scope$.next({ kind: 'book', bookId: 'b8' });
    fixture.detectChanges();

    expect(el.querySelector('.spine[href="/book/b7"] .spine-title')).toBe(oldTitle);
    expect(el.querySelector('.spine.open .spine-title')).toBe(newTitle);
    expect(el.querySelector('.spine.open .cover-slot img')).toBeNull();
    expect(el.querySelector('.spine.open .cover-slot')).not.toBeNull();
    expect(el.querySelector('.spine.open .progress-label')?.textContent).toBe('');
    expect(el.querySelector('.spine[href="/book/b7"] .cover-image')).not.toBeNull();

    const details = el.querySelector('.spine.open .spine-details-content')!;
    const reservedHeight = details.getBoundingClientRect().height;
    await Promise.resolve();
    fixture.detectChanges();
    expect(details.querySelector('.cover-image')).not.toBeNull();
    expect(details.querySelector('.progress-label')?.textContent).toBe('1 of 2 drafted');
    expect(details.getBoundingClientRect().height).toBe(reservedHeight);

    scope$.next({ kind: 'world' });
    fixture.detectChanges();
    expect(el.querySelector('.world')!.getBoundingClientRect().height).toBe(worldHeight);
  });

  it('shows every book in a scrollable collapsed rail and expands More', () => {
    fixture.componentRef.setInput('collapsed', true);
    const expand = spyOn(fixture.componentInstance.expandRequested, 'emit');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.rail-book').length).toBe(24);
    (el.querySelector('.rail-more') as HTMLButtonElement).click();
    expect(expand).toHaveBeenCalled();
  });

  it('opens More from its full-width button and keeps its closed links out of reach', () => {
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector('.more-toggle') as HTMLButtonElement;
    const items = el.querySelector('.more-items') as HTMLElement;
    expect(toggle.offsetWidth).toBe(toggle.parentElement!.clientWidth);
    expect(items.inert).toBeTrue();
    toggle.click();
    fixture.detectChanges();
    expect(items.inert).toBeFalse();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('remembers the last world tab during the session', async () => {
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: 'houses', component: EmptyPageComponent }, { path: 'book/:id', component: EmptyPageComponent }]);
    const navigation = TestBed.inject(NavigationScopeService) as any;
    navigation.scope = { kind: 'world' };
    scope$.next(navigation.scope);
    await router.navigateByUrl('/houses');
    navigation.scope = { kind: 'book', bookId: 'b7' };
    scope$.next(navigation.scope);
    await router.navigateByUrl('/book/b7');
    expect(fixture.componentInstance.worldLink.path).toBe('/houses');
  });

  it('keeps the current collection when targeting another book and marks More', () => {
    const component = fixture.componentInstance;
    component.url = '/location/town?book=b7';
    expect(component.bookLink(books[1]).path).toBe('/locations');
    expect(component.bookLink(books[1]).queryParams).toEqual({ book: 'b1' });
    component.url = '/plot-board/one';
    expect(component.isMoreActive()).toBeTrue();
    expect(component.bookLink(books[1]).path).toBe('/book/b1');
  });
});
