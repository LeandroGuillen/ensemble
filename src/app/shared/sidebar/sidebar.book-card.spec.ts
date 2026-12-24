import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { SidebarComponent } from './sidebar.component';
import { ProjectService } from '../../core/services';
import { Book } from '../../core/interfaces/project.interface';
import { ElectronService } from '../../core/services/electron.service';
import { BookProgress, CurrentBookService } from '../../core/services/current-book.service';
import { UpdateService } from '../../core/services/update.service';
import { NotificationService } from '../../core/services/notification.service';
import { CharacterEditDialogService } from '../../core/services/character-edit-dialog.service';
import { ThemeService } from '../../core/services/theme.service';
import { SkinService } from '../../core/services/skin.service';
import { CommandPaletteService } from '../command-palette/command-palette.service';
import { KeyboardShortcutsService } from '../keyboard-shortcuts-dialog/keyboard-shortcuts.service';

describe('SidebarComponent current book card', () => {
  const ashes: Book = { id: 'a', name: 'Ashes of Vell', code: 'sr2', color: '#e5a855', status: 'in-progress' };

  let fixture: ComponentFixture<SidebarComponent>;
  let book$: BehaviorSubject<Book | null>;
  let progress$: BehaviorSubject<BookProgress | null>;
  let refresh: jasmine.Spy;
  let navigate: jasmine.Spy;

  const el = (): HTMLElement => fixture.nativeElement;
  const render = (): void => {
    fixture.componentRef.changeDetectorRef.markForCheck();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    localStorage.setItem('navigationLayout', 'classic');
    localStorage.setItem('sidebar-collapsed', 'false');
    spyOnProperty(window, 'innerWidth', 'get').and.returnValue(1440);
    book$ = new BehaviorSubject<Book | null>(null);
    progress$ = new BehaviorSubject<BookProgress | null>(null);
    refresh = jasmine.createSpy('refresh');

    await TestBed.configureTestingModule({
      imports: [SidebarComponent],
      providers: [
        provideRouter([]),
        { provide: UpdateService, useValue: { updateStatus$: of({ status: 'idle' }) } },
        { provide: ProjectService, useValue: { currentProject$: of({ name: 'Test Project' }) } },
        { provide: CurrentBookService, useValue: { book$, progress$, refresh } },
        { provide: ElectronService, useValue: { getVersion: () => Promise.resolve('1.0.0') } },
        { provide: NotificationService, useValue: jasmine.createSpyObj('NotificationService', ['showError']) },
        { provide: CharacterEditDialogService, useValue: jasmine.createSpyObj('CharacterEditDialogService', ['openCreateDraft']) },
        { provide: CommandPaletteService, useValue: jasmine.createSpyObj('CommandPaletteService', ['open']) },
        { provide: KeyboardShortcutsService, useValue: jasmine.createSpyObj('KeyboardShortcutsService', ['open']) },
        { provide: ThemeService, useValue: { getAvailableThemes: () => [], currentTheme$: of(null), setTheme: () => Promise.resolve() } },
        { provide: SkinService, useValue: { getAvailableSkins: () => [], currentSkin$: of({ id: 'classic', name: 'Classic' }), setSkin: () => Promise.resolve() } },
      ],
    }).compileComponents();

    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(SidebarComponent);
    fixture.detectChanges();
  });

  afterEach(() => { localStorage.removeItem('sidebar-collapsed'); localStorage.removeItem('navigationLayout'); });

  it('shows no card before any book is opened', () => {
    expect(el().querySelector('[data-testid="sidebar-book"]')).toBeNull();
  });

  it('puts the current book between the World and Story sections', () => {
    book$.next(ashes);
    progress$.next({ total: 32, drafted: 14 });
    render();

    const sections = Array.from(el().querySelectorAll('.sidebar-nav > .nav-section'));
    expect(sections[1].querySelector('.section-label')?.textContent).toBe('World');
    expect(sections[2].getAttribute('data-testid')).toBe('sidebar-book');
    expect(sections[3].querySelector('.section-label')?.textContent).toBe('Story');

    const card = sections[2];
    expect(card.querySelector('.book-name')?.textContent).toBe('Ashes of Vell');
    expect(card.querySelector('.book-meta')?.textContent).toBe('sr2 · In progress');
    expect(card.querySelector('[data-testid="sidebar-book-progress"]')?.textContent).toBe('14 of 32 drafted');
    expect(card.querySelector('.book-progress')?.getAttribute('aria-valuenow')).toBe('14');
  });

  it('shows only the chapter count without a manuscript folder and no bar', () => {
    book$.next(ashes);
    progress$.next({ total: 1, drafted: null });
    render();

    expect(el().querySelector('[data-testid="sidebar-book-progress"]')?.textContent).toBe('1 chapter');
    expect(el().querySelector('.book-progress')).toBeNull();
  });

  it('opens the plan and the story time', () => {
    book$.next(ashes);
    render();

    const quick = el().querySelectorAll<HTMLButtonElement>('.book-quick button');
    quick[0].click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'a'], {});
    quick[1].click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'a'], { queryParams: { view: 'timeline' } });
  });

  it('reads the progress again when the window regains focus', () => {
    window.dispatchEvent(new Event('focus'));
    expect(refresh).not.toHaveBeenCalled();
    book$.next(ashes);
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows the book as a tile on the collapsed rail', () => {
    book$.next(ashes);
    render();
    fixture.componentInstance.toggleCollapse();
    render();

    expect(el().querySelector('.book-card')).toBeNull();
    const tile = el().querySelector<HTMLButtonElement>('.book-tile-item')!;
    expect(tile.getAttribute('aria-label')).toBe('Open book sr2 — Ashes of Vell');
    tile.click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'a'], {});
  });
});
