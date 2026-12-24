import type { Character } from '../../core/interfaces/character.interface';
import type { House } from '../../core/interfaces/house.interface';
import type { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, map, of } from 'rxjs';
import type { CharacterFilters } from '../../core/interfaces/project.interface';
import { CharacterFilterService } from '../../core/services/character-filter.service';
import { CharacterService } from '../../core/services/character.service';
import { HouseService } from '../../core/services/house.service';
import { NavigationLayoutService } from '../../core/services/navigation-layout.service';
import { NavigationScopeService } from '../../core/services/navigation-scope.service';
import { filterPage } from './filter-page';
import {
  countScopeFilters, matchingChapters, matchingHouses, matchingLocations, ScopeFilterMatchesService,
} from './scope-filter-matches.service';

describe('Scope filter derivations', () => {
  const chapter = (line: number, records: [ChapterMentions['mentions'][number]['kind'], string][]): ChapterMentions => ({
    line, order: line + 1, bookId: 'b', code: '', title: 'A chapter', ambiguous: [],
    mentions: records.map(([kind, id]) => ({ kind, id, line, source: 'name', count: 1 })),
  });
  const people = new Set(['ari']);
  const chapters = [
    chapter(0, [['character', 'ari'], ['location', 'harbor']]),
    chapter(3, [['character', 'bea'], ['location', 'moor']]),
    chapter(5, [['location', 'ari']]),
  ];

  it('counts each tag and does not count a saved Book filter inside a book', () => {
    const filters = { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['a', 'b'], selectedBook: 'saved', povOnly: true };
    expect(countScopeFilters(filters, null)).toBe(4);
    expect(countScopeFilters(filters, 'current')).toBe(3);
    expect(countScopeFilters({ ...EMPTY_CHARACTER_FILTERS, selectedBook: 'saved' }, 'current')).toBe(0);
  });

  it('matches chapters by character identity and retains their headings', () => {
    expect(matchingChapters(chapters, people).map(item => item.line)).toEqual([0]);
    expect(matchingChapters(chapters, new Set())).toEqual([]);
  });

  it('returns Houses with a matching member', () => {
    const houses = [
      { id: 'a', characterIds: ['ari'] }, { id: 'b', characterIds: ['bea'] }, { id: 'c', characterIds: [] },
    ] as House[];
    expect([...matchingHouses(houses, people)]).toEqual(['a']);
  });

  it('finds Houses by their own text as well as by member, within the other filters', () => {
    const houses = [
      { id: 'a', name: 'Amber', motto: '', content: '', characterIds: ['ari'] },
      { id: 'b', name: 'Briar', motto: 'Ari never sleeps', content: '', characterIds: ['bea'] },
      { id: 'c', name: 'Cinder', motto: '', content: '', characterIds: [] },
    ] as unknown as House[];
    const filters$ = new BehaviorSubject<CharacterFilters>({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'ari' });
    TestBed.configureTestingModule({ providers: [
      { provide: NavigationLayoutService, useValue: { layout: 'shelf', layout$: of('shelf') } },
      { provide: NavigationScopeService, useValue: { scope$: of({ kind: 'world' }) } },
      { provide: CharacterService, useValue: { getCharacters: () => of([]) } },
      { provide: HouseService, useValue: { houses$: of(houses) } },
      { provide: CharacterFilterService, useValue: {
        filters$: () => filters$,
        // "ari" is tagged, "bea" is not.
        matchingIds$: (_people: unknown, _collection: unknown, _book: unknown, withTerm: boolean) => filters$.pipe(map(filters =>
          new Set(['ari', 'bea'].filter(id => (!withTerm || id.includes(filters.searchTerm)) && (!filters.selectedTags.length || id === 'ari'))))),
      } },
    ] });
    let ids: string[] | null = null;
    TestBed.inject(ScopeFilterMatchesService).houses$.subscribe(value => (ids = value && [...value]));
    expect(ids!).toEqual(['a', 'b']);
    filters$.next({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'cinder' });
    expect(ids!).toEqual(['c']);
    filters$.next({ ...EMPTY_CHARACTER_FILTERS, searchTerm: 'ari', selectedTags: ['tag'] });
    expect(ids!).toEqual(['a']);
    filters$.next({ ...EMPTY_CHARACTER_FILTERS });
    expect(ids).toBeNull();
  });

  it('names what the text box searches on each page', () => {
    expect(filterPage('/houses?book=b1').searchLabel).toContain('houses');
    expect(filterPage('/knowledge').textOnly).toBeTrue();
    expect(filterPage('/timeline?view=lifelines')).toBe(filterPage('/characters'));
    expect(filterPage('/book/b1')).toBe(filterPage('/characters'));
  });

  it('includes residences and locations in the same chapter as a matching person', () => {
    const characters = [
      { id: 'ari', residence: [{ from: '100', place: 'ridge' }] },
      { id: 'bea', residence: [{ from: '100', place: 'moor' }] },
    ] as Character[];
    expect([...matchingLocations(characters, chapters, people)]).toEqual(['ridge', 'harbor']);
  });
});
