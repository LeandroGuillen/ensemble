import type { Character } from '../interfaces/character.interface';
import type { House } from '../interfaces/house.interface';
import type { Book, Cast, Category, CharacterFilterPreset, CharacterFilters, Tag } from '../interfaces/project.interface';
import { aliasesMatchSearch } from './character-alias.utils';
import { resolveEffectiveCategory, resolveEffectiveTags } from './character-category.utils';
import { resolveThumbnailForBookStyle } from './thumbnail.utils';

export interface CharacterFilterOptions {
  categories: Category[];
  tags: Tag[];
  casts: Cast[];
  houses: House[];
  books: Book[];
}

export interface CharacterFilterContext extends CharacterFilterOptions {
  categoryName(id: string): string;
  tagName(id: string): string;
  bookName(id: string): string;
  promptLinkedIds: ReadonlySet<string>;
  activeStyle: string;
  drawerMode: boolean;
}

export const EMPTY_CHARACTER_FILTERS: Readonly<CharacterFilters> = {
  searchTerm: '',
  disabledCategoryIds: [],
  selectedTags: [],
  selectedCast: '',
  selectedHouse: '',
  selectedBook: '',
  selectedPictureFilter: '',
  selectedPromptFilter: '',
  povOnly: false,
};

export function readCharacterFilters(raw: unknown): CharacterFilters {
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const data = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  const text = (value: unknown): string => typeof value === 'string' ? value : '';
  const presence = (value: unknown): '' | 'with' | 'without' =>
    value === 'with' || value === 'without' ? value : '';
  return {
    searchTerm: text(data['searchTerm']),
    disabledCategoryIds: strings(data['disabledCategoryIds']),
    selectedTags: strings(data['selectedTags']),
    selectedCast: text(data['selectedCast']),
    selectedHouse: text(data['selectedHouse']),
    selectedBook: text(data['selectedBook']),
    selectedPictureFilter: presence(data['selectedPictureFilter']),
    selectedPromptFilter: presence(data['selectedPromptFilter']),
    povOnly: data['povOnly'] === true,
  };
}

export function activeFilterCount(filters: CharacterFilters, drawerMode = false): number {
  return filters.selectedTags.length + [
    filters.searchTerm.trim(), filters.disabledCategoryIds.length, filters.selectedCast, filters.selectedHouse,
    filters.selectedBook, filters.povOnly && !drawerMode, filters.selectedPictureFilter, filters.selectedPromptFilter,
  ].filter(Boolean).length;
}

export function characterPovIds(books: readonly Book[], bookId: string): Set<string> {
  const relevantBooks = bookId ? books.filter(book => book.id === bookId) : books;
  return new Set(relevantBooks.flatMap(book => book.povCharacterIds ?? []));
}

export function matchesCharacterFilters(
  character: Character, filters: CharacterFilters, context: CharacterFilterContext,
): boolean {
  return characterMatcher(filters, context)(character);
}

export function filterCharacters(
  characters: readonly Character[], filters: CharacterFilters, context: CharacterFilterContext,
): Character[] {
  return characters.filter(characterMatcher(filters, context));
}

/** Resolve filter-wide lookups once for the entire list. */
function characterMatcher(filters: CharacterFilters, context: CharacterFilterContext): (character: Character) => boolean {
  const book = filters.selectedBook;
  const search = filters.searchTerm.toLowerCase();
  const knownCategories = new Set(context.categories.map(category => category.id));
  const hiddenCategories = new Set(filters.disabledCategoryIds);
  const cast = filters.selectedCast ? context.casts.find(item => item.id === filters.selectedCast) : undefined;
  const house = filters.selectedHouse ? context.houses.find(item => item.id === filters.selectedHouse) : undefined;
  const castMembers = cast && new Set(cast.characterIds);
  const houseMembers = house && new Set(house.characterIds);
  const povOnly = filters.povOnly && !context.drawerMode;
  const povIds = povOnly ? characterPovIds(context.books, book) : undefined;

  return character => {
    if (povIds && !povIds.has(character.id)) return false;
    if (book && !povOnly && !character.books?.includes(book)) return false;
    if (filters.selectedHouse && !houseMembers?.has(character.id)) return false;
    if (castMembers && !castMembers.has(character.id)) return false;

    const category = resolveEffectiveCategory(character, book);
    // Stale category IDs stay visible because there is no control to re-enable them.
    if (knownCategories.has(category) && hiddenCategories.has(category)) return false;

    if (search || filters.selectedTags.length) {
      const tags = resolveEffectiveTags(character, book);
      if (!filters.selectedTags.every(id => tags.includes(id))) return false;
      if (search &&
          !character.name.toLowerCase().includes(search) &&
          !aliasesMatchSearch(character.aliases, search) &&
          !context.categoryName(category).toLowerCase().includes(search) &&
          !tags.some(id => context.tagName(id).toLowerCase().includes(search)) &&
          !character.books?.some(id => context.bookName(id).toLowerCase().includes(search))) return false;
    }

    if (filters.selectedPictureFilter) {
      const hasPicture = !!resolveThumbnailForBookStyle(
        character.thumbnails, character.bookThumbnails, book, context.activeStyle,
      );
      if (hasPicture !== (filters.selectedPictureFilter === 'with')) return false;
    }

    if (filters.selectedPromptFilter &&
        context.promptLinkedIds.has(character.id) !== (filters.selectedPromptFilter === 'with')) return false;

    return true;
  };
}

/** A null result keeps the current filters when every criterion is missing. */
export function resolveCharacterFilterPreset(
  preset: CharacterFilterPreset, options: CharacterFilterOptions,
): { filters: CharacterFilters | null; notice: string } {
  const filters = readCharacterFilters(preset.filters);
  const missing: string[] = [];
  const available = (kind: string, ids: string[], choices: { id: string }[]) =>
    ids.filter(id => {
      if (choices.some(choice => choice.id === id)) return true;
      missing.push(`${kind} "${preset.criterionLabels?.[`${kind}:${id}`] || id}"`);
      return false;
    });

  filters.disabledCategoryIds = available('Category', filters.disabledCategoryIds, options.categories);
  filters.selectedTags = available('Tag', filters.selectedTags, options.tags);
  if (filters.selectedBook) filters.selectedBook = available('Book', [filters.selectedBook], options.books)[0] ?? '';
  if (filters.selectedCast) filters.selectedCast = available('Cast', [filters.selectedCast], options.casts)[0] ?? '';
  if (filters.selectedHouse) filters.selectedHouse = available('House', [filters.selectedHouse], options.houses)[0] ?? '';
  const notice = missing.length ? `Missing criteria: ${missing.join(', ')}.` : '';
  if (notice && !activeFilterCount(filters)) {
    return { filters: null, notice: `${notice} Current filters were kept.` };
  }
  return { filters, notice };
}

export function validCharacterFilterBook(id: string | null, books: CharacterFilterOptions['books']): string {
  const bookId = id?.trim();
  return bookId && books.some(book => book.id === bookId) ? bookId : '';
}
