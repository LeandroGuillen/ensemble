import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import { ParsedBookPlan } from '../interfaces/book-plan.interface';
import { Book } from '../interfaces/project.interface';
import { parseBookPlan } from '../utils/book-plan.utils';
import { NavigationScope } from '../utils/navigation-scope.utils';
import { CommandPaletteService } from '../../shared/command-palette/command-palette.service';
import { BookEditDialogService } from './book-edit-dialog.service';
import { CharacterService } from './character.service';
import { NavigationScopeService } from './navigation-scope.service';
import { PlanCommandService } from './plan-command.service';
import { ProjectService } from './project.service';
import { TimelineService } from './timeline.service';

describe('PlanCommandService', () => {
  const books = [
    { id: 'a', name: 'Ashes', color: '#111' },
    { id: 'b', name: 'Lantern', color: '#222' },
    { id: 'c', name: 'No plan', color: '#333' },
  ] as Book[];
  const mara = { id: 'm', name: 'Mara Vell', aliases: ['Ember'] };
  const long = 'word '.repeat(60);
  const plans = new Map<string, ParsedBookPlan>([
    ['a', parseBookPlan(['# Part', '## 1010 - Harbor', 'PoV: m Mara', '- Ember finds the lantern', '- TODO: name the ship'].join('\n'))],
    ['b', parseBookPlan(['# Part', '## 2010 - Storm', `- ${long}the lantern breaks`, '- TODO: the ending'].join('\n'))],
  ]);
  let scope: { scope$: BehaviorSubject<NavigationScope>; book: Book | null };
  let palette: CommandPaletteService;
  let service: PlanCommandService;
  let navigate: jasmine.Spy;

  beforeEach(() => {
    scope = { scope$: new BehaviorSubject<NavigationScope>({ kind: 'world' }), book: null };
    navigate = jasmine.createSpy('navigate').and.resolveTo(true);
    TestBed.configureTestingModule({ providers: [
      { provide: TimelineService, useValue: { plans$: new BehaviorSubject(plans), ensureLoaded: () => Promise.resolve() } },
      { provide: ProjectService, useValue: { getBooks: () => books } },
      { provide: CharacterService, useValue: { getReferenceCharactersSnapshot: () => [mara], getCharacterById: (id: string) => id === 'm' ? mara : undefined } },
      { provide: NavigationScopeService, useValue: scope },
      { provide: Router, useValue: { navigate } },
    ] });
    palette = TestBed.inject(CommandPaletteService);
    service = TestBed.inject(PlanCommandService);
    service.activate();
  });

  const enter = (book: Book): void => {
    scope.book = book;
    scope.scope$.next({ kind: 'book', bookId: book.id });
  };

  it('finds text in every plan, the open book first, and opens the line', () => {
    expect(palette.searchSources('lantern').map(command => command.section)).toEqual(['Plan of Ashes', 'Plan of Lantern']);
    enter(books[1]);
    const [first, second] = palette.searchSources('lantern');
    expect(first.section).toBe('Plan of Lantern');
    expect(second.metadata).toBe('1010 Harbor');
    second.action();
    expect(navigate).toHaveBeenCalledOnceWith(['/book', 'a'], { queryParams: { line: 3 } });
  });

  it('keeps a match deep in a long line visible and marked', () => {
    const hit = palette.searchSources('lantern')[1];
    const [from, to] = hit.highlights![0];
    expect(hit.label.length).toBeLessThan(120);
    expect(hit.label.startsWith('…')).toBeTrue();
    expect(hit.label.slice(from, to)).toBe('lantern');
  });

  it('understands chapter codes, markers, @names and PoV names', () => {
    expect(palette.searchSources('2010').map(command => command.label)).toEqual(['2010 - Storm']);
    expect(palette.searchSources('!todo').map(command => command.badges)).toEqual([['TODO'], ['TODO']]);
    expect(palette.searchSources('@mara').map(command => command.metadata)).toEqual(['PoV Mara Vell', '1010 Harbor']);
    expect(palette.searchSources('vell').map(command => command.label)).toEqual(['1010 - Harbor']);
  });

  it('waits for something to search', () => {
    for (const query of ['', 'l', '@', '!', ' @ ']) expect(palette.searchSources(query)).toEqual([]);
  });

  it('opens Search for one plan, listing its chapters first', async () => {
    service.openPlanSearch('b');
    expect(palette.isOpen).toBeTrue();
    expect(await firstValueFrom(palette.placeholder$)).toContain('the plan of Lantern');
    expect(palette.solo!.search('').map(command => command.label)).toEqual(['2010 - Storm']);
    expect(palette.solo!.search('@').map(command => command.label)).toEqual(['2010 - Storm']);
    expect(palette.solo!.search('lantern').length).toBe(1);
    palette.close();
    expect(palette.solo).toBeNull();
    expect(await firstValueFrom(palette.placeholder$)).not.toContain('Lantern');
  });

  it('offers to edit the open book', async () => {
    const edit = async () => (await firstValueFrom(palette.commands$)).find(command => command.id === 'edit-open-book');
    expect(await edit()).toBeUndefined();
    enter(books[0]);
    (await edit())!.action();
    expect(TestBed.inject(BookEditDialogService).bookId()).toBe('a');
    service.deactivate();
    expect(await edit()).toBeUndefined();
    expect(palette.searchSources('lantern')).toEqual([]);
  });
});
