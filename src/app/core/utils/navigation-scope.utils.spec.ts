import {
  navigationScopeParams, NavigationScope, resolveNavigationScope, sameNavigationScope, WORLD_SCOPE,
} from './navigation-scope.utils';

describe('navigation scope', () => {
  const b1: NavigationScope = { kind: 'book', bookId: 'b1' };

  it('reads the book from its own page and from scoped collections', () => {
    expect(resolveNavigationScope('/book/b1?view=timeline')).toEqual(b1);
    expect(resolveNavigationScope('/characters?lore=true&book=b1')).toEqual(b1);
    expect(resolveNavigationScope('/knowledge?book=b1')).toEqual(b1);
    expect(resolveNavigationScope('/book/a%20b')).toEqual({ kind: 'book', bookId: 'a b' });
  });

  it('returns to the world on collections without a book and on world pages', () => {
    for (const url of ['/characters', '/locations?map=m1', '/houses', '/knowledge', '/timeline?view=lifelines', '/hierarchies', '/library']) {
      expect(resolveNavigationScope(url, b1)).withContext(url).toEqual(WORLD_SCOPE);
    }
  });

  it('keeps the scope on records and pages that belong to none', () => {
    for (const url of ['/character/c1', '/location/l1', '/house/h1', '/knowledge/note?path=magic/wick.md', '/casts', '/settings?section=general']) {
      expect(resolveNavigationScope(url, b1)).withContext(url).toEqual(b1);
      expect(resolveNavigationScope(url)).withContext(url).toEqual(WORLD_SCOPE);
    }
  });

  it('compares scopes and builds link parameters', () => {
    expect(sameNavigationScope(b1, { kind: 'book', bookId: 'b1' })).toBeTrue();
    expect(sameNavigationScope(b1, { kind: 'book', bookId: 'b2' })).toBeFalse();
    expect(sameNavigationScope(b1, WORLD_SCOPE)).toBeFalse();
    expect(navigationScopeParams(b1)).toEqual({ book: 'b1' });
    expect(navigationScopeParams(WORLD_SCOPE)).toEqual({});
  });
});
