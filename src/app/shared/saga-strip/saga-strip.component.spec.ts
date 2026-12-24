import { Component } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { Character } from '../../core/interfaces/character.interface';
import { Book, Project } from '../../core/interfaces/project.interface';
import { ChapterMentionsService } from '../../core/services/chapter-mentions.service';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { LocationService } from '../../core/services/location.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { PreferencesService } from '../../core/services/preferences.service';
import { ProjectService } from '../../core/services/project.service';
import { OpenChapter, RecordRef, RecordSelectionService } from '../../core/services/record-selection.service';
import { SkinService } from '../../core/services/skin.service';
import { ThemeService } from '../../core/services/theme.service';
import { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { NavigationScope } from '../../core/utils/navigation-scope.utils';
import { SagaMapComponent } from '../saga-map/saga-map.component';
import { ScopeFilterMatchesService } from '../scope-filter/scope-filter-matches.service';
import { SagaStripComponent } from './saga-strip.component';

@Component({ template: '', standalone: true })
class BlankPageComponent {}

const ch = (bookId: string, line: number, code: string, title: string, ids: string[]): ChapterMentions => ({
  bookId, code, title, line, order: 0, ambiguous: [],
  mentions: ids.map(id => ({ kind: 'character', id, source: 'pov', count: 1, line })),
});

describe('SagaStripComponent and SagaMapComponent', () => {
  const books: Book[] = [{ id: 'b1', name: 'The Wake', code: 'W', color: 'rgb(200, 30, 60)' }, { id: 'b2', name: 'The Fog', code: 'F', color: '#0000aa' }];
  const project: Project = { path: '/fake/saga', metadata: { projectName: 'Rook', version: '1', categories: [{ id: 'crew', name: 'Crew', color: '' }], tags: [], settings: { defaultCategory: 'crew' }, books } };

  afterEach(() => localStorage.clear());

  it('SagaStripComponent renders groups, follows records, filters people, persists collapse, and navigates by keyboard', fakeAsync(() => {
    localStorage.clear();
    const mentions$ = new BehaviorSubject<ReadonlyMap<string, ChapterMentions[]>>(new Map([
      ['b1', [ch('b1', 3, '01', 'Arrival', ['m', 'b']), ch('b1', 10, '02', 'Quiet', [])]],
      ['b2', [ch('b2', 0, '', 'Fog', ['m'])]],
    ]));
    const scope$ = new BehaviorSubject<NavigationScope>({ kind: 'book', bookId: 'b1' });
    const openChapter$ = new BehaviorSubject<OpenChapter | null>({ bookId: 'b1', line: 10 });
    const selected$ = new BehaviorSubject<RecordRef | null>(null);
    const people$ = new BehaviorSubject<ReadonlySet<string> | null>(null);
    TestBed.configureTestingModule({ imports: [SagaStripComponent], providers: [
      provideRouter([{ path: 'book/:id', component: BlankPageComponent }]),
      { provide: ProjectService, useValue: { currentProject$: of(project) } },
      { provide: ChapterMentionsService, useValue: { mentions$ } },
      { provide: RecordSelectionService, useValue: { selected$, openChapter$ } },
      { provide: ScopeFilterMatchesService, useValue: { people$ } },
      { provide: CharacterService, useValue: { getReferenceCharacters: () => of([{ id: 'm', name: 'Mara' }, { id: 'b', name: 'Ben' }] as Character[]) } },
      { provide: LocationService, useValue: { getLocations: () => of([]) } },
      { provide: HouseService, useValue: { houses$: of([]) } },
      { provide: NavigationScopeService, useValue: { scope$ } },
      PreferencesService,
    ] });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const scroll = spyOn(HTMLElement.prototype, 'scrollIntoView');
    const fixture = TestBed.createComponent(SagaStripComponent);
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    tick();

    const bars = Array.from(el.querySelectorAll<HTMLAnchorElement>('.bar'));
    expect(bars.length).toBe(3);
    bars[0].focus();
    bars[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(bars[1]);
    bars[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(bars[2]);
    bars[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    bars[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(navigate).toHaveBeenCalledWith(['/book', 'b1'], { queryParams: { line: 3 } });

    selected$.next({ kind: 'character', id: 'm' });
    fixture.detectChanges();
    expect(el.querySelectorAll('.bar.names-selected').length).toBe(2);
    el.querySelectorAll<HTMLButtonElement>('.follow-btn')[1].click();
    expect(navigate).toHaveBeenCalledWith(['/book', 'b2'], { queryParams: { line: 0 } });

    people$.next(new Set(['b']));
    expect(fixture.componentInstance.groups.map(g => g.chapters.map(c => c.people))).toEqual([[1, 0], [0]]);
    scroll.calls.reset();
    scope$.next({ kind: 'book', bookId: 'b2' });
    fixture.detectChanges();
    tick();
    expect(scroll).toHaveBeenCalled();

    const toggle = el.querySelector<HTMLButtonElement>('.collapse-toggle')!;
    toggle.click();
    fixture.detectChanges();
    expect(localStorage.getItem('sagaStripCollapsed')).toBe('true');
    toggle.click();
    mentions$.next(new Map());
    fixture.detectChanges();
    expect(el.querySelector('.saga-zoom-toggle')?.textContent).toContain('Zoom out');
  }));

  it('SagaMapComponent draws book-colored marks, handles keyboard selection/navigation, and filters matches', async () => {
    const first = { id: 'm', name: 'Mara', category: 'crew' };
    const second = { id: 'b', name: 'Ben', category: 'crew' };
    const matches = new BehaviorSubject<ReadonlySet<string> | null>(null);
    TestBed.configureTestingModule({ imports: [SagaMapComponent], providers: [
      provideRouter([]),
      { provide: ProjectService, useValue: { currentProject$: of(project), getCurrentProject: () => project } },
      { provide: ThemeService, useValue: { currentTheme$: of(null) } },
      { provide: SkinService, useValue: { currentSkin$: of(null) } },
      { provide: ScopeFilterMatchesService, useValue: { people$: matches } },
      { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'book', bookId: 'b1' }) } },
      { provide: CharacterFilterService, useValue: { filters$: () => of(EMPTY_CHARACTER_FILTERS) } },
      { provide: CharacterService, useValue: { getCharacters: () => of([first, second]), getCharacterById: () => first, loadThumbnailForCharacter: () => Promise.resolve(null) } },
      { provide: HouseService, useValue: { houses$: of([]) } },
      { provide: LocationService, useValue: { getLocations: () => of([]) } },
      { provide: ChapterMentionsService, useValue: { mentions$: of(new Map([['b1', [ch('b1', 2, '2', 'Arrive', ['m']), ch('b1', 8, '8', 'Depart', ['m'])]]])) } },
    ] });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(SagaMapComponent);
    const host = fixture.nativeElement as HTMLElement;
    Object.assign(host.style, { width: '340px', height: '440px' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const canvas = host.querySelector('canvas')!;
    const px = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let colored = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] === 200 && px[i + 1] === 30 && px[i + 2] === 60 && px[i + 3] === 255) colored++;
    expect(colored).toBeGreaterThan(50);

    const picture = host.querySelector<HTMLElement>('.saga-picture')!;
    const press = (key: string) => picture.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('ArrowRight'); press(' ');
    expect(TestBed.inject(RecordSelectionService).selected).toEqual({ kind: 'character', id: 'm' });
    press('Enter');
    expect(navigate).toHaveBeenCalledWith(['/book', 'b1'], { queryParams: { line: 8 } });
    matches.next(new Set(['b']));
    fixture.detectChanges();
    expect(host.querySelector('.empty')?.textContent).toContain('No chapter names the people matching this filter.');
  });
});
