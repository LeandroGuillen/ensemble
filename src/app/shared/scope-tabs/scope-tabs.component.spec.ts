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

describe('ScopeTabsComponent', () => {
  it('renders scope sentences, clears filters, opens palette, and drives WHAT/WHERE menus with series & search', async () => {
    const books: Book[] = Array.from({ length: 10 }, (_, i) => ({
      id: `b${i + 1}`, name: i === 0 ? 'Tidebreak' : `Book ${i + 1}`, color: '#123456',
      ...(i < 2 ? { seriesId: 's1' } : i < 4 ? { seriesId: 's2' } : {}),
    }));
    const project: Project = {
      path: '/fake/scope-tabs',
      metadata: { projectName: 'Rook', version: '1', categories: [], tags: [], books, series: [{ id: 's1', name: 'First' }, { id: 's2', name: 'Second' }], settings: { defaultCategory: 'crew' } },
    };
    const scope$ = new BehaviorSubject<NavigationScope>({ kind: 'book', bookId: 'b1' });
    const filters$ = new BehaviorSubject<CharacterFilters>({ ...EMPTY_CHARACTER_FILTERS });
    const clear = jasmine.createSpy().and.callFake(() => filters$.next(EMPTY_CHARACTER_FILTERS));
    await TestBed.configureTestingModule({ imports: [ScopeTabsComponent], providers: [
      provideRouter([{ path: 'book/:id', component: BlankPageComponent }]),
      { provide: NavigationScopeService, useValue: { scope$, book: null } },
      { provide: ProjectService, useValue: { currentProject$: of(project) } },
      { provide: CharacterFilterService, useValue: { filters$: () => filters$, options$: of(undefined), presets$: of([]), clear } },
    ] }).compileComponents();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(ScopeTabsComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.width = '1200px';
    fixture.componentInstance.url = '/characters?book=b1';
    fixture.detectChanges();
    const sentence = () => el.querySelector('.scope-sentence')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(sentence()).toBe('Everyone in Tidebreak');

    filters$.next({ ...EMPTY_CHARACTER_FILTERS, selectedTags: ['crew'] });
    fixture.detectChanges();
    expect(sentence()).toContain('filtered');
    el.querySelector<HTMLButtonElement>('.clear-filter')!.click();
    expect(clear).toHaveBeenCalledWith('characters');

    fixture.componentInstance.url = '/book/b1?view=timeline';
    fixture.detectChanges();
    expect(sentence()).toBe('The timeline of Tidebreak');
    fixture.componentInstance.url = '/hierarchies';
    fixture.detectChanges();
    expect(el.querySelector('.scope-tab.active')?.textContent).toBe('Houses');

    const open = spyOn(fixture.componentInstance.palette, 'open');
    el.querySelector<HTMLButtonElement>('.scope-search')!.click();
    expect(open).toHaveBeenCalled();

    // WHAT and WHERE menus with series grouping, search >8 books, navigation, and Escape focus restore
    fixture.componentInstance.url = '/book/b1?view=timeline';
    fixture.detectChanges();
    const [what, where] = Array.from(el.querySelectorAll<HTMLButtonElement>('.sentence-word'));
    what.click();
    fixture.detectChanges();
    const whatMenu = el.querySelector<HTMLElement>('#scope-what-menu')!;
    expect(whatMenu.matches(':popover-open')).toBeTrue();
    Array.from(whatMenu.querySelectorAll<HTMLButtonElement>('.scope-menu-item')).find(i => i.textContent?.trim() === 'Timeline')!.click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'b1'], { queryParams: { view: 'timeline' } });

    where.click();
    fixture.detectChanges();
    const whereMenu = el.querySelector<HTMLElement>('#scope-where-menu')!;
    expect(Array.from(whereMenu.querySelectorAll('.scope-menu-heading')).map(i => i.textContent?.trim())).toEqual(['First', 'Second', 'Other books']);
    const search = whereMenu.querySelector<HTMLInputElement>('.scope-menu-search input')!;
    search.value = 'Tide'; search.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    expect(Array.from(whereMenu.querySelectorAll('.scope-menu-book-label')).map(i => i.textContent?.trim())).toEqual(['Tidebreak']);
    whereMenu.querySelector<HTMLButtonElement>('.scope-menu-item')!.click();
    expect(navigate).toHaveBeenCalledWith(['/timeline'], { queryParams: {} });

    where.click();
    fixture.detectChanges();
    whereMenu.querySelector<HTMLElement>('.scope-menu-item')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(whereMenu.matches(':popover-open')).toBeFalse();
    expect(document.activeElement).toBe(where);
  });

  it('points the Timeline tab at Lifelines while that was the last timeline seen', async () => {
    const path = '/fake/scope-tabs-timeline';
    localStorage.removeItem(`ensemble:timeline-view:${path}`);
    const project = { path, metadata: { projectName: 'Rook', books: [{ id: 'b1', name: 'Tidebreak' }], settings: {} } } as unknown as Project;
    await TestBed.configureTestingModule({ imports: [ScopeTabsComponent], providers: [
      provideRouter([{ path: '**', component: BlankPageComponent }]),
      { provide: ProjectService, useValue: { currentProject$: of(project), getCurrentProject: () => project } },
      { provide: CharacterFilterService, useValue: { filters$: () => of(EMPTY_CHARACTER_FILTERS), options$: of(undefined), presets$: of([]) } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(ScopeTabsComponent);
    const tabAfter = async (url: string) => {
      await TestBed.inject(Router).navigateByUrl(url);
      fixture.detectChanges();
      return Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('a.scope-tab'))
        .find(tab => tab.textContent === 'Timeline')!.getAttribute('href');
    };
    expect(await tabAfter('/characters')).toBe('/timeline');
    expect(await tabAfter('/timeline?view=lifelines')).toBe('/timeline?view=lifelines');
    expect(await tabAfter('/characters')).toBe('/timeline?view=lifelines');
    expect(await tabAfter('/characters?book=b1')).toBe('/timeline?book=b1&view=lifelines');
    expect(await tabAfter('/book/b1?view=timeline')).toBe('/book/b1?view=timeline');
    expect(await tabAfter('/characters')).toBe('/timeline');
    localStorage.removeItem(`ensemble:timeline-view:${path}`);
  });
});
