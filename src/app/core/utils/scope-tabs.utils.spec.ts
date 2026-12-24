import { activeScopeTab, scopeTabs, targetBookTab, targetWorldTab } from './scope-tabs.utils';

describe('scope tabs', () => {
  it('builds the world and book tabs in the same order with scoped links', () => {
    expect(scopeTabs({ kind: 'world' }).map(tab => tab.id)).toEqual(['people', 'places', 'houses', 'knowledge', 'timeline']);
    const tabs = scopeTabs({ kind: 'book', bookId: 'b1' });
    expect(tabs.map(tab => tab.id)).toEqual(['people', 'places', 'houses', 'knowledge', 'timeline', 'plan']);
    expect(tabs[4].queryParams).toEqual({ view: 'timeline' });
    expect(tabs[0].queryParams).toEqual({ book: 'b1' });
    expect(tabs[3].queryParams).toEqual({ book: 'b1' });
  });

  it('marks records and their collection while leaving More pages unmarked', () => {
    for (const url of ['/characters?book=b1', '/character/a', '/character', '/character-draft/a']) expect(activeScopeTab(url)).toBe('people');
    for (const url of ['/locations', '/location/a', '/world-map']) expect(activeScopeTab(url)).toBe('places');
    for (const url of ['/houses', '/house/a', '/house', '/hierarchies']) expect(activeScopeTab(url)).toBe('houses');
    for (const url of ['/knowledge', '/knowledge?book=b1', '/knowledge/note?path=magic/wick.md']) expect(activeScopeTab(url)).toBe('knowledge');
    expect(activeScopeTab('/book/b1')).toBe('plan');
    expect(activeScopeTab('/book/b1?view=timeline')).toBe('timeline');
    expect(activeScopeTab('/timeline')).toBe('timeline');
    expect(activeScopeTab('/plot-board/example')).toBeNull();
  });

  it('keeps compatible tabs while changing scope and falls back to plan or People', () => {
    expect(targetBookTab('b2', '/location/x?book=b1').queryParams).toEqual({ book: 'b2' });
    expect(targetBookTab('b2', '/knowledge/note?path=magic/wick.md').path).toBe('/knowledge');
    expect(targetBookTab('b2', '/knowledge/note?path=magic/wick.md').queryParams).toEqual({ book: 'b2' });
    expect(targetBookTab('b2', '/timeline').queryParams).toEqual({ view: 'timeline' });
    expect(targetBookTab('b2', '/book/b1?view=timeline').queryParams).toEqual({ view: 'timeline' });
    expect(targetBookTab('b2', '/prompts').path).toBe('/book/b2');
    expect(targetBookTab('book with spaces', '/prompts').commands).toEqual(['/book', 'book with spaces']);
  });

  it('keeps the sub-tab while changing scope', () => {
    expect(targetBookTab('b2', '/characters?lore=true&book=b1').queryParams).toEqual({ book: 'b2', lore: 'true' });
    expect(targetBookTab('b2', '/characters?drawer=true').queryParams).toEqual({ book: 'b2', drawer: 'true' });
    expect(targetBookTab('b2', '/character-draft/a').queryParams).toEqual({ book: 'b2', drawer: 'true' });
    expect(targetBookTab('b2', '/hierarchies?book=b1&id=h1')).toEqual(jasmine.objectContaining({ path: '/hierarchies', queryParams: { book: 'b2' } }));
    expect(targetWorldTab('/characters?book=b1&lore=true', null).queryParams).toEqual({ lore: 'true' });
    expect(targetWorldTab('/hierarchies?book=b1', null).path).toBe('/hierarchies');
    expect(targetBookTab('b2', '/characters?book=b1').queryParams).toEqual({ book: 'b2' });
  });

  it('opens The World on the same kind of page, or the last one used', () => {
    expect(targetWorldTab('/house/a?book=b1', 'people').path).toBe('/houses');
    expect(targetWorldTab('/knowledge?book=b1', 'people').path).toBe('/knowledge');
    expect(targetWorldTab('/book/b1?view=timeline', 'people').path).toBe('/timeline');
    expect(targetWorldTab('/book/b1', 'places').path).toBe('/locations');
    expect(targetWorldTab('/prompts', null).path).toBe('/characters');
  });
});
