import type { Character } from '../../core/interfaces/character.interface';
import type { House } from '../../core/interfaces/house.interface';
import type { ChapterMentions } from '../../core/utils/chapter-mentions.utils';
import { EMPTY_CHARACTER_FILTERS } from '../../core/utils/character-filter.utils';
import { countScopeFilters, matchingChapters, matchingHouses, matchingLocations } from './scope-filter-matches.service';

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

  it('includes residences and locations in the same chapter as a matching person', () => {
    const characters = [
      { id: 'ari', residence: [{ from: '100', place: 'ridge' }] },
      { id: 'bea', residence: [{ from: '100', place: 'moor' }] },
    ] as Character[];
    expect([...matchingLocations(characters, chapters, people)]).toEqual(['ridge', 'harbor']);
  });
});
