import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { Book, Project } from '../../core/interfaces/project.interface';
import { ProjectService } from '../../core/services';
import { BookEditDialogService } from '../../core/services/book-edit-dialog.service';
import { CharacterEditDialogService } from '../../core/services/character-edit-dialog.service';
import { BookProgress, CurrentBookService } from '../../core/services/current-book.service';
import { ElectronService } from '../../core/services/electron.service';
import { FileWatcherService } from '../../core/services/file-watcher.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { NotificationService } from '../../core/services/notification.service';
import { SkinService } from '../../core/services/skin.service';
import { ThemeService } from '../../core/services/theme.service';
import { UpdateService, UpdateStatus } from '../../core/services/update.service';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { CommandPaletteService } from '../command-palette/command-palette.service';
import { KeyboardShortcutsService } from '../keyboard-shortcuts-dialog/keyboard-shortcuts.service';
import { ShelfNavComponent } from '../shelf-nav/shelf-nav.component';
import { SidebarComponent } from './sidebar.component';

@Component({ template: '' })
class EmptyPageComponent {}

describe('SidebarComponent and ShelfNavComponent', () => {
  const ashes: Book = { id: 'a', name: 'Ashes of Vell', code: 'sr2', color: '#e5a855', status: 'in-progress' };
  let width: number;
  let status$: BehaviorSubject<UpdateStatus>;
  let book$: BehaviorSubject<Book | null>;
  let progress$: BehaviorSubject<BookProgress | null>;
  let refresh: jasmine.Spy;

  beforeEach(async () => {
    localStorage.setItem('navigationLayout', 'classic');
    localStorage.removeItem('sidebar-collapsed');
    width = 1440;
    spyOnProperty(window, 'innerWidth', 'get').and.callFake(() => width);
    status$ = new BehaviorSubject<UpdateStatus>({ status: 'idle' });
    book$ = new BehaviorSubject<Book | null>(null);
    progress$ = new BehaviorSubject<BookProgress | null>(null);
    refresh = jasmine.createSpy();

    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [
        provideRouter([]),
        { provide: UpdateService, useValue: jasmine.createSpyObj('UpdateService', ['checkForUpdates', 'downloadUpdate', 'quitAndInstall'], { updateStatus$: status$.asObservable() }) },
        { provide: ProjectService, useValue: { currentProject$: of({ metadata: { projectName: 'Test Project', books: [] } }) } },
        { provide: CurrentBookService, useValue: { book$, progress$, refresh } },
        { provide: ElectronService, useValue: { getVersion: () => Promise.resolve('1.21.17') } },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
        { provide: CharacterEditDialogService, useValue: jasmine.createSpyObj('CharacterEditDialogService', ['openCreateDraft']) },
        { provide: CommandPaletteService, useValue: jasmine.createSpyObj('CommandPaletteService', ['open']) },
        { provide: KeyboardShortcutsService, useValue: jasmine.createSpyObj('KeyboardShortcutsService', ['open']) },
        { provide: ThemeService, useValue: { getAvailableThemes: () => [], currentTheme$: of(null), setTheme: () => Promise.resolve() } },
        { provide: SkinService, useValue: { getAvailableSkins: () => [], currentSkin$: of({ id: 'classic', name: 'Classic' }), setSkin: () => Promise.resolve() } },
      ],
    }).compileComponents();
  });

  afterEach(() => { localStorage.removeItem('sidebar-collapsed'); localStorage.removeItem('navigationLayout'); });

  it('renders update control states, current book card/progress/quick nav/rail tile, and classic Knowledge link', () => {
    localStorage.setItem('sidebar-collapsed', 'false');
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(SidebarComponent);
    const el: HTMLElement = fixture.nativeElement;
    const render = () => { fixture.componentRef.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
    fixture.detectChanges();

    const cases: Array<[UpdateStatus, string, string, boolean, string | null]> = [
      [{ status: 'idle' }, '#icon-circle-check', 'Up to date. Check for updates', false, null],
      [{ status: 'checking' }, '#icon-hourglass', 'Checking for updates', true, 'true'],
      [{ status: 'available', version: '9.9.9' }, '#icon-download', 'Download update v9.9.9', false, null],
      [{ status: 'downloading', version: '9.9.9', progress: { percent: 42, transferred: 42, total: 100 } }, '#icon-download', 'Downloading update 42%', true, 'true'],
      [{ status: 'downloaded', version: '9.9.9' }, '#icon-power', 'Restart to apply update v9.9.9', false, null],
      [{ status: 'error' }, '#icon-alert-triangle', 'Update failed. Click to check again', false, null],
    ];
    for (const [status, icon, label, disabled, busy] of cases) {
      status$.next(status);
      render();
      const btn = el.querySelector<HTMLButtonElement>('button.update-control')!;
      expect(btn.querySelector('use')?.getAttribute('href')).toBe(icon);
      expect(btn.getAttribute('aria-label')).toBe(label);
      expect(btn.disabled).toBe(disabled);
      expect(btn.getAttribute('aria-busy')).toBe(busy);
    }
    expect(el.querySelector('button.nav-item[aria-label="Knowledge"]')).not.toBeNull();

    // Book card, focus refresh, quick nav, collapsed tile
    expect(el.querySelector('[data-testid="sidebar-book"]')).toBeNull();
    book$.next(ashes);
    progress$.next({ total: 32, drafted: 14 });
    render();
    expect(el.querySelector('[data-testid="sidebar-book-progress"]')?.textContent).toBe('14 of 32 drafted');
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
    const quick = el.querySelectorAll<HTMLButtonElement>('.book-quick button');
    quick[0].click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'a'], {});
    quick[1].click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'a'], { queryParams: { view: 'timeline' } });
    progress$.next({ total: 1, drafted: null });
    render();
    expect(el.querySelector('[data-testid="sidebar-book-progress"]')?.textContent).toBe('1 chapter');
    fixture.componentInstance.toggleCollapse();
    render();
    el.querySelector<HTMLButtonElement>('.book-tile-item')!.click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'a'], {});
  });

  it('adapts to window width, opens narrow overlay, drives shelf popover menu, and maps active routes', () => {
    width = 1200;
    const c = TestBed.createComponent(SidebarComponent).componentInstance;
    expect(c.isCollapsed).toBeTrue();
    width = 1440; c.onWindowResize();
    expect(c.isCollapsed).toBeFalse();
    c.toggleCollapse();
    expect(localStorage.getItem('sidebar-collapsed')).toBe('true');

    localStorage.removeItem('sidebar-collapsed');
    width = 900;
    const f2 = TestBed.createComponent(SidebarComponent);
    f2.detectChanges();
    f2.componentInstance.toggleCollapse();
    expect(f2.componentInstance.isOverlay).toBeTrue();
    f2.componentInstance.onKeydown(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(f2.componentInstance.isOverlay).toBeFalse();

    for (const [url, route, cur] of [['/characters', '/characters', 'page'], ['/character/1', '/characters', 'location'], ['/book/lc2?line=4', '/library', 'location']] as const) {
      c.currentRoute = url;
      expect(c.isActive(route)).toBeTrue();
      expect(c.ariaCurrent(route)).toBe(cur);
    }

    f2.destroy();
    localStorage.setItem('navigationLayout', 'shelf');
    width = 1440;
    const f3 = TestBed.createComponent(SidebarComponent);
    f3.componentInstance.navigationLayout.setLayout('shelf');
    f3.detectChanges();
    const el = f3.nativeElement as HTMLElement;
    const trigger = el.querySelector<HTMLButtonElement>('.settings-control')!;
    const menu = el.querySelector<HTMLElement>('#sidebar-settings-menu')!;
    trigger.click();
    f3.detectChanges();
    expect(menu.matches(':popover-open')).toBeTrue();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items[1]);
    items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(menu.matches(':popover-open')).toBeFalse();
    expect(document.activeElement).toBe(trigger);
  });

  it('ShelfNavComponent folds long shelves, caches covers, edits open book, toggles More, and preserves collection links', async () => {
    TestBed.resetTestingModule();
    const books: Book[] = Array.from({ length: 24 }, (_, i) => ({ id: `b${i}`, name: `Book ${i}`, color: '#789', seriesId: `s${Math.floor(i / 6)}`, code: `B${i}` }));
    books[7].coverImage = 'covers/seven.png';
    books[7].plan = { path: 'plans/seven.md', manuscriptDir: 'drafts' } as Book['plan'];
    const project = { path: '/f', metadata: { projectName: 'T', version: '1', categories: [], tags: [], settings: { defaultCategory: '' }, books, series: Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, name: `S${i}` })), sagas: [] } } as Project;
    const scope$ = new BehaviorSubject<NavigationScope>({ kind: 'book', bookId: 'b7' });
    const project$ = new BehaviorSubject(project);
    const electron = jasmine.createSpyObj('ElectronService', ['getImageAsDataUrl']);
    electron.getImageAsDataUrl.and.resolveTo('data:image/png;base64,abc');
    await TestBed.configureTestingModule({ imports: [ShelfNavComponent], providers: [
      provideRouter([{ path: 'houses', component: EmptyPageComponent }, { path: 'book/:id', component: EmptyPageComponent }]),
      { provide: ProjectService, useValue: { currentProject$: project$ } },
      { provide: NavigationScopeService, useValue: { scope$, scope: scope$.value } },
      { provide: CurrentBookService, useValue: { readProgress: jasmine.createSpy().and.resolveTo({ total: 2, drafted: 1 }), affectsProgress: () => false } },
      { provide: FileWatcherService, useValue: { fileChanges$: new Subject() } },
      { provide: ElectronService, useValue: electron },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(ShelfNavComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise(r => setTimeout(r, 0));
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelectorAll('.spine').length).toBe(6);
    el.querySelector<HTMLButtonElement>('.group-heading[aria-expanded="false"]')!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.spine').length).toBe(12);
    el.querySelector<HTMLButtonElement>('.spine-edit')!.click();
    expect(TestBed.inject(BookEditDialogService).bookId()).toBe('b7');
    project$.next({ ...project, metadata: { ...project.metadata, books: books.map(b => ({ ...b })) } });
    fixture.componentInstance.refresh();
    expect(electron.getImageAsDataUrl).toHaveBeenCalledTimes(1);

    const moreItems = el.querySelector<HTMLElement>('.more-items')!;
    expect(moreItems.inert).toBeTrue();
    el.querySelector<HTMLButtonElement>('.more-toggle')!.click();
    fixture.detectChanges();
    expect(moreItems.inert).toBeFalse();

    fixture.componentInstance.url = '/location/town?book=b7';
    expect(fixture.componentInstance.bookLink(books[1])).toEqual(jasmine.objectContaining({ path: '/locations', queryParams: { book: 'b1' } }));
    fixture.componentInstance.url = '/plot-board/one';
    expect(fixture.componentInstance.isMoreActive()).toBeTrue();
    fixture.componentRef.setInput('collapsed', true);
    fixture.detectChanges();
    expect(el.querySelectorAll('.rail-book').length).toBe(24);
  });
});
