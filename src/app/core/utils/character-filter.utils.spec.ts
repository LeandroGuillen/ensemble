import { Character } from '../interfaces/character.interface';
import { House } from '../interfaces/house.interface';
import { CharacterFilters } from '../interfaces/project.interface';
import {
  activeFilterCount, CharacterFilterContext, EMPTY_CHARACTER_FILTERS, filterCharacters,
  matchesCharacterFilters, readCharacterFilters, resolveCharacterFilterPreset,
} from './character-filter.utils';

describe('character-filter.utils', () => {
  const character: Character = {
    id: 'linn', name: 'Linn Alder', aliases: ['The Heron'], category: 'sailor',
    tags: ['coast'], books: ['wake'], bookCategories: { wake: 'captain' },
    bookTags: { wake: ['crew', 'night'] },
    thumbnails: { ink: 'main.png' }, bookThumbnails: { wake: { paint: 'wake.png' } },
    prompts: [], content: '', relativePath: '', filePath: '', created: new Date(0), modified: new Date(0),
  };
  const context: CharacterFilterContext = {
    categories: [{ id: 'captain', name: 'Captain', color: '' }, { id: 'sailor', name: 'Sailor', color: '' }],
    tags: [{ id: 'night', name: 'Night shift', color: '' }, { id: 'crew', name: 'Crew', color: '' }],
    books: [{ id: 'wake', name: 'The Wake', color: '' }, { id: 'fog', name: 'The Fog', color: '', povCharacterIds: ['linn'] }],
    casts: [{ id: 'expedition', name: 'Expedition', characterIds: ['linn'] }],
    houses: [{ id: 'reeds', name: 'Reeds', characterIds: ['linn'] } as House],
    categoryName: id => context.categories.find(c => c.id === id)?.name ?? id,
    bookName: id => context.books.find(b => b.id === id)?.name ?? id,
    tagName: id => context.tags.find(t => t.id === id)?.name ?? id,
    promptLinkedIds: new Set(['linn']),
    activeStyle: 'paint',
    drawerMode: false,
  };
  const matches = (filters: Partial<CharacterFilters>, subject = character, settings: Partial<CharacterFilterContext> = {}) =>
    matchesCharacterFilters(subject, { ...EMPTY_CHARACTER_FILTERS, ...filters }, { ...context, ...settings });

  it('matches search terms and all character filter predicates', () => {
    expect(matches({ searchTerm: 'ALDER' })).toBeTrue();
    expect(matches({ searchTerm: '  Linn' })).toBeFalse();
    expect(matches({ searchTerm: 'heron' })).toBeTrue();
    expect(matches({ searchTerm: 'captain', selectedBook: 'wake' })).toBeTrue();
    expect(matches({ searchTerm: 'sailor', selectedBook: 'wake' })).toBeFalse();
    expect(matches({ searchTerm: 'night shift', selectedBook: 'wake' })).toBeTrue();
    expect(matches({ searchTerm: 'coast', selectedBook: 'wake' })).toBeFalse();
    expect(matches({ searchTerm: 'the wake' })).toBeTrue();
    expect(matches({ searchTerm: 'the fog' })).toBeFalse();

    expect(matches({ disabledCategoryIds: ['captain'], selectedBook: 'wake' })).toBeFalse();
    expect(matches({ disabledCategoryIds: ['sailor'], selectedBook: 'wake' })).toBeTrue();
    expect(matches({ disabledCategoryIds: ['retired'] }, { ...character, category: 'retired' })).toBeTrue();

    expect(matches({ selectedTags: ['night', 'crew'], selectedBook: 'wake' })).toBeTrue();
    expect(matches({ selectedTags: ['night', 'coast'], selectedBook: 'wake' })).toBeFalse();
    expect(matches({ selectedTags: ['coast'], selectedBook: 'wake' }, { ...character, bookTags: {} })).toBeTrue();

    expect(matches({ selectedHouse: 'reeds' })).toBeTrue();
    expect(matches({ selectedHouse: 'missing' })).toBeFalse();
    expect(matches({ selectedCast: 'expedition' })).toBeTrue();
    expect(matches({ selectedCast: 'expedition' }, { ...character, id: 'fenn' })).toBeFalse();
    expect(matches({ selectedCast: 'removed' })).toBeTrue();

    expect(matches({ selectedBook: 'fog', povOnly: true })).toBeTrue();
    expect(matches({ selectedBook: 'wake', povOnly: true })).toBeFalse();
    expect(matches({ povOnly: true })).toBeTrue();
    expect(matches({ selectedBook: 'fog', povOnly: true }, character, { drawerMode: true })).toBeFalse();

    expect(matches({ selectedBook: 'wake', selectedPictureFilter: 'with' })).toBeTrue();
    expect(matches({ selectedPictureFilter: 'without' })).toBeTrue();
    expect(matches({ selectedBook: 'wake', selectedPictureFilter: 'with' }, character, { activeStyle: 'ink' })).toBeTrue();

    expect(matches({ selectedPromptFilter: 'with' })).toBeTrue();
    expect(matches({ selectedPromptFilter: 'without' }, { ...character, id: 'fenn' })).toBeTrue();

    const second = { ...character, id: 'fenn' };
    expect(filterCharacters([second, { ...character, id: 'sora', books: [] }, character], { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'wake' }, context))
      .toEqual([second, character]);
  });

  it('reads persisted JSON, counts active filters, and resolves presets with missing-criteria notices', () => {
    expect(readCharacterFilters('bad JSON')).toEqual(EMPTY_CHARACTER_FILTERS);
    expect(readCharacterFilters(null)).toEqual(EMPTY_CHARACTER_FILTERS);
    expect(readCharacterFilters('{"selectedTags":["night",3],"selectedBook":1,"povOnly":"true","viewMode":"list"}'))
      .toEqual({ ...EMPTY_CHARACTER_FILTERS, selectedTags: ['night'] });

    const filters = { ...EMPTY_CHARACTER_FILTERS, searchTerm: '  ', disabledCategoryIds: ['a', 'b'], selectedTags: ['a', 'b'], selectedBook: 'wake', povOnly: true };
    expect(activeFilterCount(filters)).toBe(5);
    expect(activeFilterCount(filters, true)).toBe(4);

    const preset = {
      id: 'p', name: 'Old watch', filters: { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['night'], selectedHouse: 'gone' },
      criterionLabels: { 'House:gone': 'Lost House' },
    };
    expect(resolveCharacterFilterPreset(preset, context)).toEqual({
      filters: { ...EMPTY_CHARACTER_FILTERS, selectedTags: ['night'] },
      notice: 'Missing criteria: House "Lost House".',
    });
    expect(resolveCharacterFilterPreset(preset, { ...context, tags: [] })).toEqual({
      filters: null, notice: 'Missing criteria: Tag "night", House "Lost House". Current filters were kept.',
    });
  });
});
