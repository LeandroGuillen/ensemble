/**
 * Where the writer is: the whole world, or one book.
 *
 * The URL is the source of truth, so restoring the last route also restores the
 * scope. A book's own page is `/book/:id`; collection pages narrow to a book
 * with `?book=<id>` (see `NAVIGATION_SCOPE_PARAM`).
 */
export type NavigationScope = { kind: 'world' } | { kind: 'book'; bookId: string };

/** Query parameter that narrows a collection page to one book. */
export const NAVIGATION_SCOPE_PARAM = 'book';

export const WORLD_SCOPE: NavigationScope = { kind: 'world' };

/** Collections that exist both for the world and for a book: no `?book=` means the world. */
const SCOPED_COLLECTIONS = new Set(['characters', 'locations', 'houses', 'knowledge', 'timeline']);
/** Pages that only make sense for the whole world. */
const WORLD_PAGES = new Set(['hierarchies', 'world-map', 'library']);

/**
 * Scope after navigating to `url` (router form, e.g. `/characters?book=b1`).
 * Pages that belong to no scope (a character, Casts, Settings...) keep `previous`,
 * so opening a character from a book does not leave the book.
 */
export function resolveNavigationScope(url: string, previous: NavigationScope = WORLD_SCOPE): NavigationScope {
  const [path, query = ''] = url.split('#')[0].split('?');
  const segments = path.split('/').filter(Boolean);
  if (segments[0] === 'book' && segments[1]) return bookScope(decode(segments[1]));
  const bookId = new URLSearchParams(query).get(NAVIGATION_SCOPE_PARAM)?.trim();
  if (bookId) return bookScope(bookId);
  if (segments.length === 1 && (SCOPED_COLLECTIONS.has(segments[0]) || WORLD_PAGES.has(segments[0]))) return WORLD_SCOPE;
  return previous;
}

export function sameNavigationScope(a: NavigationScope, b: NavigationScope): boolean {
  return a.kind === 'book' ? b.kind === 'book' && a.bookId === b.bookId : b.kind === 'world';
}

/** Query parameters that keep a collection link inside `scope`. */
export function navigationScopeParams(scope: NavigationScope): Record<string, string> {
  return scope.kind === 'book' ? { [NAVIGATION_SCOPE_PARAM]: scope.bookId } : {};
}

function bookScope(bookId: string): NavigationScope {
  return { kind: 'book', bookId };
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
