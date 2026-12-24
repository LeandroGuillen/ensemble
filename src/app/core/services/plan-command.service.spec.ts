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
  it('registers cross-plan search (open book first), solo search, edit-open-book command, and cleans up on deactivate', async () => {
    const books = [{ id: 'a', name: 'Ashes', color: '#111' }, { id: 'b', name: 'Lantern', color: '#222' }] as Book[];
    const mara = { id: 'm', name: 'Mara Vell', aliases: ['Ember'] };
    const plans = new Map<string, ParsedBookPlan>([
      ['a', parseBookPlan(['# Part', '## 1010 - Harbor', 'PoV: m Mara', '- Ember finds the lantern', '- TODO: ship'].join('\n'))],
      ['b', parseBookPlan(['# Part', '## 2010 - Storm', `- ${'word '.repeat(60)}the lantern breaks`].join('\n'))],
    ]);
    const scope = { scope$: new BehaviorSubject<NavigationScope>({ kind: 'world' }), book: null as Book | null };
    const navigate = jasmine.createSpy('navigate').and.resolveTo(true);

    TestBed.configureTestingModule({ providers: [
      { provide: TimelineService, useValue: { plans$: new BehaviorSubject(plans), ensureLoaded: () => Promise.resolve() } },
      { provide: ProjectService, useValue: { getBooks: () => books } },
      { provide: CharacterService, useValue: { getReferenceCharactersSnapshot: () => [mara], getCharacterById: (id: string) => id === 'm' ? mara : undefined } },
      { provide: NavigationScopeService, useValue: scope },
      { provide: Router, useValue: { navigate } },
    ] });
    const palette = TestBed.inject(CommandPaletteService);
    const service = TestBed.inject(PlanCommandService);
    service.activate();

    for (const q of ['', 'l', '@', '!']) expect(palette.searchSources(q)).toEqual([]);
    expect(palette.searchSources('lantern').map(c => c.section)).toEqual(['Plan of Ashes', 'Plan of Lantern']);
    expect(palette.searchSources('lantern')[1].label.startsWith('…')).toBeTrue();
    expect(palette.searchSources('!todo').map(c => c.badges)).toEqual([['TODO']]);
    expect(palette.searchSources('@mara').map(c => c.metadata)).toEqual(['PoV Mara Vell', '1010 Harbor']);

    scope.book = books[1]; scope.scope$.next({ kind: 'book', bookId: 'b' });
    const [first, second] = palette.searchSources('lantern');
    expect(first.section).toBe('Plan of Lantern');
    second.action();
    expect(navigate).toHaveBeenCalledOnceWith(['/book', 'a'], { queryParams: { line: 3 } });

    const edit = async () => (await firstValueFrom(palette.commands$)).find(c => c.id === 'edit-open-book');
    (await edit())!.action();
    expect(TestBed.inject(BookEditDialogService).bookId()).toBe('b');

    service.openPlanSearch('b');
    expect(palette.isOpen).toBeTrue();
    expect(palette.solo!.search('').map(c => c.label)).toEqual(['2010 - Storm']);
    palette.close();
    expect(palette.solo).toBeNull();

    service.deactivate();
    expect(await edit()).toBeUndefined();
    expect(palette.searchSources('lantern')).toEqual([]);
  });
});
