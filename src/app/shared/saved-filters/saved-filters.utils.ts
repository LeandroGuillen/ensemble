import type { CharacterFilters } from '../../core/interfaces/project.interface';
import type { CharacterFilterOptions } from '../../core/utils/character-filter.utils';
import { readCharacterFilters } from '../../core/utils/character-filter.utils';
import { getBookDisplayName } from '../../core/utils/book-display.utils';

function sameIdSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((id, index) => id === sortedB[index]);
}

/**
 * Whether two filters describe the same result. A book chosen as the current
 * scope is already applied by the page, so the book criterion is ignored there.
 */
export function sameCharacterFilters(a: CharacterFilters, b: CharacterFilters, scopeBookId?: string | null): boolean {
  const left = readCharacterFilters(a);
  const right = readCharacterFilters(b);
  if (scopeBookId) {
    left.selectedBook = '';
    right.selectedBook = '';
  }
  return left.searchTerm === right.searchTerm &&
    sameIdSet(left.disabledCategoryIds, right.disabledCategoryIds) &&
    sameIdSet(left.selectedTags, right.selectedTags) &&
    left.selectedCast === right.selectedCast &&
    left.selectedHouse === right.selectedHouse &&
    left.selectedBook === right.selectedBook &&
    left.selectedPictureFilter === right.selectedPictureFilter &&
    left.selectedPromptFilter === right.selectedPromptFilter &&
    left.povOnly === right.povOnly;
}

/**
 * A short name built from the filter's contents, e.g. "Council, House Dunmore".
 * Used when saving with one click, before the writer edits it inline.
 */
export function autoFilterName(filters: CharacterFilters, options: CharacterFilterOptions, scopeBookId?: string | null): string {
  const current = readCharacterFilters(filters);
  const tagNames = current.selectedTags.map(id => options.tags.find(tag => tag.id === id)?.name ?? id);
  const castName = current.selectedCast
    ? options.casts.find(cast => cast.id === current.selectedCast)?.name ?? current.selectedCast : '';
  const houseName = current.selectedHouse
    ? options.houses.find(house => house.id === current.selectedHouse)?.name ?? current.selectedHouse : '';
  const selectedBook = !scopeBookId && current.selectedBook
    ? options.books.find(book => book.id === current.selectedBook) : undefined;
  const bookName = !scopeBookId && current.selectedBook
    ? selectedBook ? getBookDisplayName(selectedBook) : current.selectedBook
    : '';
  const disabledNames = current.disabledCategoryIds.map(id => options.categories.find(category => category.id === id)?.name ?? id);
  const enabledNames = options.categories.filter(category => !current.disabledCategoryIds.includes(category.id))
    .map(category => category.name);
  const categoryName = disabledNames.length
    ? enabledNames.length > 0 && enabledNames.length <= 2
      ? enabledNames.join(', ')
      : `Without ${disabledNames.join(', ')}`
    : '';
  const parts = [
    ...tagNames,
    castName,
    houseName,
    bookName,
    categoryName,
    current.selectedPictureFilter === 'with' ? 'With pictures'
      : current.selectedPictureFilter === 'without' ? 'Without pictures' : '',
    current.selectedPromptFilter === 'with' ? 'With prompts'
      : current.selectedPromptFilter === 'without' ? 'Without prompts' : '',
    current.povOnly ? 'PoV only' : '',
    current.searchTerm.trim() ? `Search: ${current.searchTerm.trim()}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Saved filter';
}

/** Adds a numeric suffix until the name is not used by any saved filter. */
export function uniqueFilterName(base: string, existingNames: readonly string[]): string {
  const used = new Set(existingNames.map(name => name.trim().toLowerCase()));
  if (!used.has(base.trim().toLowerCase())) return base;
  for (let index = 2; ; index++) {
    const candidate = `${base} ${index}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
