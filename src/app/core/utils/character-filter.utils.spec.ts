import { Character } from '../interfaces/character.interface';
import { House } from '../interfaces/house.interface';
import { CharacterFilters } from '../interfaces/project.interface';
import {
  activeFilterCount, CharacterFilterContext, EMPTY_CHARACTER_FILTERS, filterCharacters,
  matchesCharacterFilters, readCharacterFilters, resolveCharacterFilterPreset,
} from './character-filter.utils';

describe('character filter utilities', () => {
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
    categoryName: id => context.categories.find(category => category.id === id)?.name ?? id,
    bookName: id => context.books.find(book => book.id === id)?.name ?? id,
    tagName: id => context.tags.find(tag => tag.id === id)?.name ?? id,
    promptLinkedIds: new Set(['linn']),
    activeStyle: 'paint',
    drawerMode: false,
  };
  const matches = (
    filters: Partial<CharacterFilters>, subject = character, settings: Partial<CharacterFilterContext> = {},
  ) => matchesCharacterFilters(subject, { ...EMPTY_CHARACTER_FILTERS, ...filters }, { ...context, ...settings });

  it('searches names case-insensitively without trimming the search', () => {
    expect(matches({ searchTerm: 'ALDER' })).toBeTrue();
    expect(matches({ searchTerm: '  Linn' })).toBeFalse();
  });

  it('searches aliases', () => {
    expect(matches({ searchTerm: 'heron' })).toBeTrue();
  });

  it('searches the effective category name', () => {
    expect(matches({ searchTerm: 'captain', selectedBook: 'wake' })).toBeTrue();
    expect(matches({ searchTerm: 'sailor', selectedBook: 'wake' })).toBeFalse();
  });

  it('searches the effective tag names', () => {
    expect(matches({ searchTerm: 'night shift', selectedBook: 'wake' })).toBeTrue();
    expect(matches({ searchTerm: 'coast', selectedBook: 'wake' })).toBeFalse();
  });

  it('searches names of assigned books', () => {
    expect(matches({ searchTerm: 'the wake' })).toBeTrue();
    expect(matches({ searchTerm: 'the fog' })).toBeFalse();
  });

  it('hides known disabled effective categories and keeps unknown categories visible', () => {
    expect(matches({ disabledCategoryIds: ['captain'], selectedBook: 'wake' })).toBeFalse();
    expect(matches({ disabledCategoryIds: ['sailor'], selectedBook: 'wake' })).toBeTrue();
    expect(matches({ disabledCategoryIds: ['retired'] }, { ...character, category: 'retired' })).toBeTrue();
  });

  it('requires every selected tag and uses the main tags without an override', () => {
    expect(matches({ selectedTags: ['night', 'crew'], selectedBook: 'wake' })).toBeTrue();
    expect(matches({ selectedTags: ['night', 'coast'], selectedBook: 'wake' })).toBeFalse();
    expect(matches({ selectedTags: ['coast'], selectedBook: 'wake' }, { ...character, bookTags: {} })).toBeTrue();
  });

  it('requires membership in the selected House', () => {
    expect(matches({ selectedHouse: 'reeds' })).toBeTrue();
    expect(matches({ selectedHouse: 'reeds' }, { ...character, id: 'fenn' })).toBeFalse();
    expect(matches({ selectedHouse: 'missing' })).toBeFalse();
  });

  it('requires membership in a known cast and ignores a missing cast', () => {
    expect(matches({ selectedCast: 'expedition' })).toBeTrue();
    expect(matches({ selectedCast: 'expedition' }, { ...character, id: 'fenn' })).toBeFalse();
    expect(matches({ selectedCast: 'removed' })).toBeTrue();
  });

  it('requires assignment to the book and preserves input order in the batch result', () => {
    const second = { ...character, id: 'fenn' };
    const unassigned = { ...character, id: 'sora', books: [] };
    expect(filterCharacters([second, unassigned, character],
      { ...EMPTY_CHARACTER_FILTERS, selectedBook: 'wake' }, context)).toEqual([second, character]);
  });

  it('uses PoV instead of book membership, and matches PoVs across books without a selected book', () => {
    expect(matches({ selectedBook: 'fog', povOnly: true })).toBeTrue();
    expect(matches({ selectedBook: 'wake', povOnly: true })).toBeFalse();
    expect(matches({ povOnly: true })).toBeTrue();
    expect(matches({ selectedBook: 'fog', povOnly: true }, character, { drawerMode: true })).toBeFalse();
  });

  it('tests picture presence in the active style with book overrides and main-picture fallback', () => {
    expect(matches({ selectedBook: 'wake', selectedPictureFilter: 'with' })).toBeTrue();
    expect(matches({ selectedPictureFilter: 'without' })).toBeTrue();
    expect(matches({ selectedBook: 'wake', selectedPictureFilter: 'with' }, character, { activeStyle: 'ink' })).toBeTrue();
  });

  it('filters for or against characters linked from prompt files', () => {
    expect(matches({ selectedPromptFilter: 'with' })).toBeTrue();
    expect(matches({ selectedPromptFilter: 'without' })).toBeFalse();
    expect(matches({ selectedPromptFilter: 'without' }, { ...character, id: 'fenn' })).toBeTrue();
  });

  it('parses stored JSON and keeps only well-typed values in the saved shape', () => {
    expect(readCharacterFilters('bad JSON')).toEqual(EMPTY_CHARACTER_FILTERS);
    expect(readCharacterFilters(null)).toEqual(EMPTY_CHARACTER_FILTERS);
    expect(readCharacterFilters('{"selectedTags":["night",3],"selectedBook":1,"povOnly":"true","viewMode":"list"}'))
      .toEqual({ ...EMPTY_CHARACTER_FILTERS, selectedTags: ['night'] });
  });

  it('counts each tag, category visibility as one, and PoV outside the Drawer', () => {
    const filters = { ...EMPTY_CHARACTER_FILTERS, searchTerm: '  ', disabledCategoryIds: ['a', 'b'],
      selectedTags: ['a', 'b'], selectedBook: 'wake', povOnly: true };
    expect(activeFilterCount(filters)).toBe(5);
    expect(activeFilterCount(filters, true)).toBe(4);
  });

  it('resolves presets against current options and reports missing criteria by saved label', () => {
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
