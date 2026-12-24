import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { ShelfNavComponent } from './shelf-nav.component';
import { ProjectService } from '../../core/services/project.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { PinnedBooksService } from '../../core/services/pinned-books.service';
import { FileWatcherService } from '../../core/services/file-watcher.service';
import { ElectronService } from '../../core/services/electron.service';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { Book, Project } from '../../core/interfaces/project.interface';

@Component({ template: '' })
class EmptyPageComponent {}

describe('ShelfNavComponent', () => {
  let fixture: ComponentFixture<ShelfNavComponent>;
  let scope$: BehaviorSubject<NavigationScope>;
  let pinned$: BehaviorSubject<Book[]>;
  let books: Book[];
  let project: Project;
  let electron: jasmine.SpyObj<ElectronService>;
  let pinnedService: { pinned$: BehaviorSubject<Book[]>; readProgress: jasmine.Spy; affectsProgress: jasmine.Spy };
  let project$: BehaviorSubject<Project>;

  beforeEach(async () => {
    books = Array.from({ length: 24 }, (_, index) => ({ id: `b${index}`, name: `Book ${index}`, color: '#778899', seriesId: `s${Math.floor(index / 6)}`, code: `B${index}` }));
    books[7].coverImage = 'covers/seven.png';
    books[7].plan = { path: 'plans/seven.md', manuscriptDir: 'drafts' } as Book['plan'];
    project = { path: '/fiction', metadata: { projectName: 'Test', version: '1', categories: [], tags: [], settings: { defaultCategory: '' }, books, series: Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, name: `Series ${i}` })), sagas: [], pinnedBookIds: ['b1'] } } as Project;
    scope$ = new BehaviorSubject<NavigationScope>({ kind: 'book', bookId: 'b7' });
    pinned$ = new BehaviorSubject<Book[]>([books[1]]);
    electron = jasmine.createSpyObj('ElectronService', ['getImageAsDataUrl']);
    project$ = new BehaviorSubject(project);
    pinnedService = {
      pinned$,
      readProgress: jasmine.createSpy('readProgress').and.resolveTo({ total: 2, drafted: 1 }),
      affectsProgress: jasmine.createSpy('affectsProgress').and.returnValue(false),
    };
    electron.getImageAsDataUrl.and.resolveTo('data:image/png;base64,abc');
    await TestBed.configureTestingModule({ imports: [ShelfNavComponent], providers: [
      provideRouter([]),
      { provide: ProjectService, useValue: { currentProject$: project$ } },
      { provide: NavigationScopeService, useValue: { scope$, scope: scope$.value } },
      { provide: PinnedBooksService, useValue: pinnedService },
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

  it('folds a long shelf while retaining the active and pinned books', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.group-heading[aria-expanded="true"]').length).toBe(1);
    expect(el.querySelector('.spine.open')?.textContent).toContain('Book 7');
    expect(el.querySelector('.spine.open img')?.getAttribute('src')).toContain('data:image/png');
    expect(el.querySelector('.spine.open')?.textContent).toContain('1 of 2 drafted');
    expect(el.querySelectorAll('.spine').length).toBe(7);
    expect(el.querySelector('.pin')).not.toBeNull();
    (el.querySelector('.group-heading[aria-expanded="false"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.spine').length).toBe(12);
  });

  it('keeps the cover while the project is saved or the window comes back', () => {
    const component = fixture.componentInstance;
    project$.next({ ...project, metadata: { ...project.metadata, books: books.map(book => ({ ...book })) } });
    component.refresh();
    expect(component.coverUrl).toContain('data:image/png');
    expect(component.progress).toEqual({ total: 2, drafted: 1 });
    expect(electron.getImageAsDataUrl).toHaveBeenCalledTimes(1);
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
