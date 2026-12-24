import { Component } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { CharacterService } from '../../core/services/character.service';
import { ScopeFilterMatchesService } from '../scope-filter/scope-filter-matches.service';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { ProjectService } from '../../core/services/project.service';
import { OpenChapter, RecordRef, RecordSelectionService } from '../../core/services/record-selection.service';
import { Book, Project } from '../../core/interfaces/project.interface';
import { Character } from '../../core/interfaces/character.interface';
import { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { SagaStripComponent } from './saga-strip.component';

@Component({ template: '', standalone: true })
class BlankPageComponent {}

function chapter(bookId: string, line: number, code: string, title: string, characterIds: string[]): ChapterMentions {
  return {
    bookId, code, title, line, order: 0, ambiguous: [],
    mentions: characterIds.map(id => ({ kind: 'character', id, source: 'name', count: 1, line })),
  };
}

describe('SagaStripComponent', () => {
  const books: Book[] = [
    { id: 'b1', name: 'The Wake', color: '#aa0000' },
    { id: 'b2', name: 'The Fog', color: '#0000aa' },
  ];
  const project: Project = { path: '/fake/saga-strip', metadata: {
    projectName: 'Rook', version: '1', categories: [], tags: [], settings: { defaultCategory: 'crew' }, books,
  } };
  let project$: BehaviorSubject<Project | null>;
  let mentions$: BehaviorSubject<ReadonlyMap<string, ChapterMentions[]>>;
  let scope$: BehaviorSubject<NavigationScope>;
  let openChapter$: BehaviorSubject<OpenChapter | null>;
  let selected$: BehaviorSubject<RecordRef | null>;
  let people$: BehaviorSubject<ReadonlySet<string> | null>;

  beforeEach(async () => {
    localStorage.clear();
    project$ = new BehaviorSubject<Project | null>(project);
    mentions$ = new BehaviorSubject<ReadonlyMap<string, ChapterMentions[]>>(new Map([
      ['b1', [
        chapter('b1', 3, '01', 'Arrival', ['m', 'b']),
        chapter('b1', 10, '02', 'Quiet', []),
      ]],
      ['b2', [chapter('b2', 0, '', 'Fog', ['m'])]],
    ]));
    scope$ = new BehaviorSubject<NavigationScope>({ kind: 'book', bookId: 'b1' });
    openChapter$ = new BehaviorSubject<OpenChapter | null>(null);
    selected$ = new BehaviorSubject<RecordRef | null>(null);
    people$ = new BehaviorSubject<ReadonlySet<string> | null>(null);
    await TestBed.configureTestingModule({
      imports: [SagaStripComponent],
      providers: [
        provideRouter([{ path: 'book/:id', component: BlankPageComponent }]),
        { provide: ProjectService, useValue: { currentProject$: project$ } },
        { provide: ChapterMentionsService, useValue: { mentions$ } },
        { provide: RecordSelectionService, useValue: { selected$, openChapter$ } },
        { provide: ScopeFilterMatchesService, useValue: { people$ } },
        { provide: CharacterService, useValue: { getReferenceCharacters: () => of([{ id: 'm', name: 'Mara' }, { id: 'b', name: 'Ben' }] as Character[]) } },
        { provide: LocationService, useValue: { getLocations: () => of([]) } },
        { provide: HouseService, useValue: { houses$: of([]) } },
        { provide: NavigationScopeService, useValue: { scope$ } },
        PreferencesService,
      ],
    }).compileComponents();
  });

  afterEach(() => localStorage.clear());

  const create = () => {
    const fixture = TestBed.createComponent(SagaStripComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('keeps zoom available when no book has chapters', () => {
    mentions$.next(new Map());
    const fixture = create();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.saga-zoom-toggle')?.textContent).toContain('Zoom out');
    expect(host.querySelector('.saga-groups')).toBeNull();
  });

  it('renders one group per book with bars, tooltips, the open chapter and the current book', async () => {
    const fixture = create();
    openChapter$.next({ bookId: 'b1', line: 10 });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const groups = Array.from(el.querySelectorAll<HTMLElement>('.saga-group'));
    expect(groups.map(group => group.dataset['bookId'])).toEqual(['b1', 'b2']);
    expect(groups[0].querySelector('.book-name')?.textContent?.trim()).toBe('The Wake');
    expect(groups[0].classList).toContain('current');
    expect(groups[1].classList).not.toContain('current');
    const bars = Array.from(el.querySelectorAll<HTMLAnchorElement>('.bar'));
    expect(bars.length).toBe(3);
    expect(bars[0].getAttribute('href')).toBe('/book/b1?line=3');
    expect(bars[0].getAttribute('title')).toBe('The Wake · 01 — Arrival · 2 people');
    expect(bars[0].getAttribute('aria-label')).toContain('The Wake');
    expect(bars[1].classList).toContain('current');
    expect(groups[0].querySelectorAll('.bar')[0].getAttribute('tabindex')).toBe('-1');
    expect(groups[0].querySelectorAll('.bar')[1].getAttribute('tabindex')).toBe('0');
  });

  it('filters people counts, dims other chapters and follows the selected record', async () => {
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    const fixture = create();
    openChapter$.next({ bookId: 'b1', line: 10 });
    fixture.detectChanges();
    selected$.next({ kind: 'character', id: 'm' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.follow-label')?.textContent?.trim()).toBe('Follow Mara');
    expect(el.querySelectorAll('.bar.names-selected').length).toBe(2);
    expect(el.querySelectorAll('.bar.dim').length).toBe(1);
    const follow = Array.from(el.querySelectorAll<HTMLButtonElement>('.follow-btn'));
    expect(follow[0].disabled).toBeFalse();
    expect(follow[1].disabled).toBeFalse();
    follow[1].click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'b2'], { queryParams: { line: 0 } });

    people$.next(new Set(['b']));
    expect(fixture.componentInstance.groups.map(group => group.chapters.map(chapter => chapter.people))).toEqual([[1, 0], [0]]);
  });

  it('collapses to a line and remembers it', () => {
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    const toggle = el.querySelector('.collapse-toggle') as HTMLButtonElement;
    toggle.click();
    fixture.detectChanges();
    expect(localStorage.getItem('sagaStripCollapsed')).toBe('true');
    expect(el.querySelector('.saga-groups')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(localStorage.getItem('sagaStripCollapsed')).toBe('false');
    expect(el.querySelectorAll('.bar').length).toBe(3);
  });

  it('moves through chapters with arrow keys, Home, End and opens with Enter', () => {
    const fixture = create();
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    const el = fixture.nativeElement as HTMLElement;
    const bars = Array.from(el.querySelectorAll<HTMLAnchorElement>('.bar'));
    bars[0].focus();
    bars[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(bars[1]);
    expect(bars[1].getAttribute('tabindex')).toBe('0');
    bars[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(bars[2]);
    bars[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(bars[0]);
    bars[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(navigate).toHaveBeenCalledWith(['/book', 'b1'], { queryParams: { line: 3 } });
  });

  it('scrolls the current book group into view when the book changes', fakeAsync(() => {
    const scroll = spyOn(HTMLElement.prototype, 'scrollIntoView');
    const fixture = create();
    fixture.detectChanges();
    tick();
    scroll.calls.reset();
    scope$.next({ kind: 'book', bookId: 'b2' });
    fixture.detectChanges();
    tick();
    expect(scroll).toHaveBeenCalled();
  }));
});
