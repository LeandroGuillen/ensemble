import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { Book, CharacterFilters, Project } from '../../core/interfaces/project.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { ProjectService } from '../../core/services/project.service';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { ScopeTabsComponent } from './scope-tabs.component';

@Component({ template: '', standalone: true })
class BlankPageComponent {}

function project(books: Book[], series: { id: string; name: string }[] = []): Project {
  return {
    path: '/fake/scope-tabs',
    metadata: {
      projectName: 'Rook', version: '1', categories: [], tags: [], books, series,
      settings: { defaultCategory: 'crew' },
    },
  };
}

const book = (id: string, name: string, extra: Partial<Book> = {}): Book =>
  ({ id, name, color: '#123456', ...extra });

describe('ScopeTabsComponent', () => {
  it('renders real links, marks the active record tab, and scrolls only the tabs when narrow', async () => {
    const scope$ = new BehaviorSubject<NavigationScope>({ kind: 'world' });
    await TestBed.configureTestingModule({ imports: [ScopeTabsComponent], providers: [
      provideRouter([]), { provide: NavigationScopeService, useValue: { scope$, book: null } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(ScopeTabsComponent);
    fixture.componentInstance.url = '/hierarchies';
    fixture.componentRef.location.nativeElement.style.width = '760px';
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.scope-tab.active')?.textContent).toBe('Houses');
    expect(el.querySelector('.scope-tab.active')?.getAttribute('aria-current')).toBe('page');
    expect(el.querySelector('.house-switch')).toBeNull();
    expect(el.querySelector('a[href="/timeline"]')).not.toBeNull();
    const row = el.querySelector('.scope-tabs') as HTMLElement;
    const links = Array.from(row.querySelectorAll<HTMLElement>('.scope-tab'));
    expect(row.getBoundingClientRect().height).toBe(44);
    expect(links.every(link => link.getBoundingClientRect().top === links[0].getBoundingClientRect().top)).toBeTrue();
    const search = row.querySelector<HTMLButtonElement>('.scope-search')!;
    const filter = row.querySelector('app-scope-filter')!;
    const rightGap = () => row.getBoundingClientRect().right - filter.getBoundingClientRect().right;
    const initialRightGap = rightGap();
    const tabs = row.querySelector<HTMLElement>('.scope-links')!;
    expect(getComputedStyle(tabs).overflowX).toBe('auto');
    fixture.componentRef.location.nativeElement.style.width = '320px';
    expect(tabs.scrollWidth).toBeGreaterThan(tabs.clientWidth);
    expect(rightGap()).toBeCloseTo(initialRightGap, 0);
    expect(getComputedStyle(search.querySelector('span')!).display).toBe('none');
  });

  describe('sentence and menus', () => {
    let project$: BehaviorSubject<Project | null>;
    let scope$: BehaviorSubject<NavigationScope>;
    let filters$: BehaviorSubject<CharacterFilters>;
    let clear: jasmine.Spy;

    async function setup(url: string, current: NavigationScope, books = [book('b1', 'Tidebreak')], series: { id: string; name: string }[] = []) {
      project$ = new BehaviorSubject<Project | null>(project(books, series));
      scope$ = new BehaviorSubject<NavigationScope>(current);
      filters$ = new BehaviorSubject<CharacterFilters>({ ...EMPTY_CHARACTER_FILTERS });
      clear = jasmine.createSpy('clear').and.callFake(() => filters$.next(EMPTY_CHARACTER_FILTERS));
      await TestBed.configureTestingModule({
        imports: [ScopeTabsComponent],
        providers: [
          provideRouter([{ path: 'book/:id', component: BlankPageComponent }]),
          { provide: NavigationScopeService, useValue: { scope$, book: null } },
          { provide: ProjectService, useValue: { currentProject$: project$ } },
          { provide: CharacterFilterService, useValue: { filters$: () => filters$, options$: of(undefined), presets$: of([]), clear } },
        ],
      }).compileComponents();
      const fixture = TestBed.createComponent(ScopeTabsComponent);
      fixture.componentInstance.url = url;
      fixture.nativeElement.style.width = '1200px';
      fixture.detectChanges();
      return fixture;
    }

    it('reads as a sentence for each page and clears filters from the suffix', async () => {
      const fixture = await setup('/characters?book=b1', { kind: 'book', bookId: 'b1' });
      const el = fixture.nativeElement as HTMLElement;
      const sentence = () => el.querySelector('.scope-sentence')?.textContent?.replace(/\s+/g, ' ').trim();
      expect(sentence()).toBe('Everyone in Tidebreak');
      expect(Array.from(el.querySelectorAll('.sentence-word')).map(word => word.textContent?.trim()))
        .toEqual(['Everyone', 'Tidebreak']);

      filters$.next({ ...EMPTY_CHARACTER_FILTERS, selectedTags: ['crew'] });
      fixture.detectChanges();
      expect(sentence()).toContain('Everyone in Tidebreak, filtered');
      el.querySelector<HTMLButtonElement>('.clear-filter')!.click();
      fixture.detectChanges();
      expect(clear).toHaveBeenCalledWith('characters');
      expect(el.querySelector('.sentence-suffix')).toBeNull();

      scope$.next({ kind: 'book', bookId: 'b1' });
      fixture.componentInstance.url = '/book/b1';
      fixture.detectChanges();
      expect(sentence()).toBe('The plan of Tidebreak');

      fixture.componentInstance.url = '/book/b1?view=timeline';
      fixture.detectChanges();
      expect(sentence()).toBe('The timeline of Tidebreak');

      fixture.componentInstance.url = '/hierarchies';
      fixture.detectChanges();
      expect(sentence()).toBe('Hierarchies in Tidebreak');

      scope$.next({ kind: 'world' });
      fixture.componentInstance.url = '/timeline';
      fixture.detectChanges();
      expect(sentence()).toBe('The timeline of the world');
      expect(el.querySelector('.sentence-suffix')).toBeNull();
    });

    it('reserves Plan’s space in the world and opens the command palette from Search', async () => {
      const fixture = await setup('/characters', { kind: 'world' });
      const el = fixture.nativeElement as HTMLElement;
      const position = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().left;
      const selectors = ['.scope-tab.active', '.scope-sentence', '.scope-search', 'app-scope-filter'];
      const worldPositions = selectors.map(position);
      scope$.next({ kind: 'book', bookId: 'b1' });
      fixture.detectChanges();
      expect(selectors.map(position)).toEqual(worldPositions);
      const open = spyOn(fixture.componentInstance.palette, 'open');
      el.querySelector<HTMLButtonElement>('.scope-search')!.click();
      expect(open).toHaveBeenCalled();
    });

    it('updates the suffix when a book filter becomes the current scope', async () => {
      const fixture = await setup('/characters', { kind: 'world' });
      const el = fixture.nativeElement as HTMLElement;
      filters$.next({ ...EMPTY_CHARACTER_FILTERS, selectedBook: 'b1' });
      fixture.detectChanges();
      expect(el.querySelector('.sentence-suffix')).not.toBeNull();

      scope$.next({ kind: 'book', bookId: 'b1' });
      fixture.detectChanges();
      expect(el.querySelector('.sentence-suffix')).toBeNull();
    });

    it('shows only the WHERE part on pages with no active tab', async () => {
      const fixture = await setup('/prompts', { kind: 'book', bookId: 'b1' });
      const el = fixture.nativeElement as HTMLElement;
      const words = Array.from(el.querySelectorAll('.sentence-word'));
      expect(words.map(word => word.textContent?.trim())).toEqual(['Tidebreak']);
      expect(el.querySelector('.sentence-join')).toBeNull();
    });

    it('opens the WHAT menu with the tabs of the current scope and follows their links', async () => {
      const fixture = await setup('/book/b1', { kind: 'book', bookId: 'b1' });
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate').and.resolveTo(true);
      const el = fixture.nativeElement as HTMLElement;
      const what = el.querySelectorAll<HTMLButtonElement>('.sentence-word')[0];
      what.click();
      fixture.detectChanges();
      const menu = el.querySelector('#scope-what-menu') as HTMLElement;
      expect(what.getAttribute('aria-expanded')).toBe('true');
      expect(menu.matches(':popover-open')).toBeTrue();
      expect(Array.from(menu.querySelectorAll('.scope-menu-item')).map(item => item.textContent?.trim()))
        .toEqual(['People', 'Places', 'Houses', 'Knowledge', 'Timeline', 'Plan']);
      expect(document.activeElement).toBe(menu.querySelector('.scope-menu-item'));
      const timeline = Array.from(menu.querySelectorAll<HTMLButtonElement>('.scope-menu-item'))
        .find(item => item.textContent?.trim() === 'Timeline')!;
      timeline.click();
      expect(navigate).toHaveBeenCalledWith(['/book', 'b1'], { queryParams: { view: 'timeline' } });
    });

    it('lists The World and books by series, searches above 8 books and uses shelf links', async () => {
      const many = Array.from({ length: 10 }, (_, index) => book(`b${index + 1}`, `Book ${index + 1}`,
        index < 2 ? { seriesId: 's1' } : index < 4 ? { seriesId: 's2' } : {}));
      many[0].name = 'Tidebreak';
      const series = [{ id: 's1', name: 'First' }, { id: 's2', name: 'Second' }];
      const fixture = await setup('/book/b1?view=timeline', { kind: 'book', bookId: 'b1' }, many, series);
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate').and.resolveTo(true);
      const el = fixture.nativeElement as HTMLElement;
      const where = el.querySelectorAll<HTMLButtonElement>('.sentence-word')[1];
      where.click();
      fixture.detectChanges();
      const menu = el.querySelector('#scope-where-menu') as HTMLElement;
      expect(menu.matches(':popover-open')).toBeTrue();
      expect(Array.from(menu.querySelectorAll('.scope-menu-heading')).map(item => item.textContent?.trim()))
        .toEqual(['First', 'Second', 'Other books']);
      const search = menu.querySelector<HTMLInputElement>('.scope-menu-search input')!;
      expect(search.getAttribute('aria-label')).toBe('Find a book');
      expect(document.activeElement).toBe(search);

      search.value = 'Tide';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
      expect(Array.from(menu.querySelectorAll('.scope-menu-book-label')).map(item => item.textContent?.trim()))
        .toEqual(['Tidebreak']);

      (menu.querySelector('.scope-menu-book') as HTMLButtonElement).click();
      expect(navigate).toHaveBeenCalledWith(['/book', 'b1'], { queryParams: { view: 'timeline' } });

      where.click();
      fixture.detectChanges();
      (menu.querySelector('.scope-menu-item') as HTMLButtonElement).click();
      expect(navigate).toHaveBeenCalledWith(['/timeline'], { queryParams: {} });
    });

    it('omits Find a book with 8 books and closes menus with Escape, restoring focus', async () => {
      const books = Array.from({ length: 8 }, (_, index) => book(`b${index + 1}`, `Book ${index + 1}`));
      const fixture = await setup('/characters', { kind: 'world' }, books);
      const el = fixture.nativeElement as HTMLElement;
      const where = el.querySelectorAll<HTMLButtonElement>('.sentence-word')[1];
      where.click();
      fixture.detectChanges();
      const menu = el.querySelector('#scope-where-menu') as HTMLElement;
      expect(menu.querySelector('.scope-menu-search')).toBeNull();
      const items = Array.from(menu.querySelectorAll<HTMLElement>('.scope-menu-item'));
      expect(document.activeElement).toBe(items[0]);
      items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(items[1]);
      items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(items[items.length - 1]);
      items[items.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      fixture.detectChanges();
      expect(where.getAttribute('aria-expanded')).toBe('false');
      expect(menu.matches(':popover-open')).toBeFalse();
      expect(document.activeElement).toBe(where);
    });

    it('chooses The World using the current tab and book titles without series headings', async () => {
      const fixture = await setup('/characters?book=b1', { kind: 'book', bookId: 'b1' });
      const router = TestBed.inject(Router);
      const navigate = spyOn(router, 'navigate').and.resolveTo(true);
      const el = fixture.nativeElement as HTMLElement;
      el.querySelectorAll<HTMLButtonElement>('.sentence-word')[1].click();
      fixture.detectChanges();
      const menu = el.querySelector('#scope-where-menu') as HTMLElement;
      expect(menu.querySelector('.scope-menu-heading')).toBeNull();
      expect(Array.from(menu.querySelectorAll('.scope-menu-item')).map(item => item.textContent?.replace(/\s+/g, ' ').trim()))
        .toEqual(['The World', 'Tidebreak']);
      (menu.querySelector('.scope-menu-item') as HTMLButtonElement).click();
      expect(navigate).toHaveBeenCalledWith(['/characters'], { queryParams: {} });
    });
  });
});
