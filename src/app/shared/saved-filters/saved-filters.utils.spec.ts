import { EMPTY_CHARACTER_FILTERS, CharacterFilterOptions } from '../../core/utils/character-filter.utils';
import { autoFilterName, sameCharacterFilters, uniqueFilterName } from './saved-filters.utils';

describe('saved filter helpers', () => {
  const options: CharacterFilterOptions = {
    categories: [{ id: 'lead', name: 'Lead', color: '#111' }, { id: 'side', name: 'Side', color: '#222' }],
    tags: [{ id: 'council', name: 'Council', color: '#333' }, { id: 'smuggler', name: 'Smuggler', color: '#444' }],
    casts: [{ id: 'crew', name: 'The crew', characterIds: [] }],
    houses: [{ id: 'dunmore', name: 'House Dunmore' } as CharacterFilterOptions['houses'][number]],
    books: [{ id: 'b', name: 'Tidebreak', color: '#555' }],
  };

  it('compares filters ignoring list order and the book when it is the current scope', () => {
    const base = { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['council', 'smuggler'], disabledCategoryIds: ['side'] };
    const reordered = { ...base, selectedTags: ['smuggler', 'council'] };
    expect(sameCharacterFilters(base, reordered)).toBeTrue();
    expect(sameCharacterFilters(base, { ...base, selectedBook: 'b' })).toBeFalse();
    expect(sameCharacterFilters(base, { ...base, selectedBook: 'b' }, 'b')).toBeTrue();
    expect(sameCharacterFilters({ ...base, selectedBook: 'b' }, { ...base, selectedBook: 'other' }, 'b')).toBeTrue();
    expect(sameCharacterFilters(base, { ...base, selectedBook: 'b' }, null)).toBeFalse();
    expect(sameCharacterFilters(base, { ...base, povOnly: true })).toBeFalse();
  });

  it('builds a readable unique name from the filter contents', () => {
    const filters = { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['council'], selectedHouse: 'dunmore' };
    expect(autoFilterName(filters, options)).toBe('Council, House Dunmore');
    expect(autoFilterName({ ...filters, selectedBook: 'b' }, options, 'b')).toBe('Council, House Dunmore');
    expect(autoFilterName({ ...filters, selectedBook: 'b' }, options)).toBe('Council, House Dunmore, Tidebreak');
    expect(autoFilterName({ ...EMPTY_CHARACTER_FILTERS, selectedPictureFilter: 'without', povOnly: true }, options))
      .toBe('Without pictures, PoV only');
    expect(autoFilterName({ ...EMPTY_CHARACTER_FILTERS, searchTerm: ' Ari ' }, options)).toBe('Search: Ari');
    expect(autoFilterName(EMPTY_CHARACTER_FILTERS, options)).toBe('Saved filter');
    expect(uniqueFilterName('Council, House Dunmore', ['Council, House Dunmore'])).toBe('Council, House Dunmore 2');
    expect(uniqueFilterName('council', ['Council', 'Council 2'])).toBe('council 3');
  });
});
