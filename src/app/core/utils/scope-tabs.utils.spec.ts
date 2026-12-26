import { activeScopeTab, scopeTabs, targetBookTab, targetWorldTab } from './scope-tabs.utils';

describe('scope-tabs.utils', () => {
  it('builds world/book tabs and detects the active tab across routes', () => {
    expect(scopeTabs({ kind: 'world' }).map(t => t.id)).toEqual(['people', 'places', 'houses', 'knowledge', 'timeline']);
    const bookTabs = scopeTabs({ kind: 'book', bookId: 'b1' });
    expect(bookTabs.map(t => t.id)).toEqual(['people', 'places', 'houses', 'knowledge', 'timeline', 'plan']);
    expect([bookTabs[0].queryParams, bookTabs[4].queryParams]).toEqual([{ book: 'b1' }, { view: 'timeline' }]);

    const timelineTab = (tabs: ReturnType<typeof scopeTabs>) => tabs.find(t => t.id === 'timeline')!;
    expect(timelineTab(scopeTabs({ kind: 'world' }, true)).queryParams).toEqual({ view: 'lifelines' });
    expect(timelineTab(scopeTabs({ kind: 'book', bookId: 'b1' }, true))).toEqual({ id: 'timeline', label: 'Timeline', path: '/timeline', queryParams: { book: 'b1', view: 'lifelines' } });

    for (const [url, tab] of [
      ['/characters?book=b1', 'people'], ['/character-draft/a', 'people'],
      ['/locations', 'places'], ['/world-map', 'places'],
      ['/houses', 'houses'], ['/hierarchies', 'houses'],
      ['/knowledge/note?path=magic/wick.md', 'knowledge'],
      ['/book/b1', 'plan'], ['/book/b1?view=timeline', 'timeline'], ['/timeline', 'timeline'],
      ['/plot-board/example', null],
    ] as const) {
      expect(activeScopeTab(url)).withContext(url).toBe(tab);
    }
  });

  it('preserves compatible tabs and sub-tabs across scope switches with fallbacks', () => {
    expect(targetBookTab('b2', '/location/x?book=b1').queryParams).toEqual({ book: 'b2' });
    expect(targetBookTab('b2', '/knowledge/note?path=magic/wick.md')).toEqual(jasmine.objectContaining({ path: '/knowledge', queryParams: { book: 'b2' } }));
    expect(targetBookTab('b2', '/timeline').queryParams).toEqual({ view: 'timeline' });
    expect(targetBookTab('b2', '/timeline?view=lifelines')).toEqual({ path: '/timeline', queryParams: { book: 'b2', view: 'lifelines' } });
    expect(targetBookTab('b2', '/timeline?book=b1&view=lifelines').queryParams).toEqual({ book: 'b2', view: 'lifelines' });
    expect(targetBookTab('b2', '/prompts').path).toBe('/book/b2');
    expect(targetBookTab('book with spaces', '/prompts').commands).toEqual(['/book', 'book with spaces']);
    expect(targetBookTab('b2', '/characters?lore=true&book=b1').queryParams).toEqual({ book: 'b2', lore: 'true' });
    expect(targetBookTab('b2', '/character-draft/a').queryParams).toEqual({ book: 'b2', drawer: 'true' });
    expect(targetBookTab('b2', '/hierarchies?book=b1&id=h1')).toEqual(jasmine.objectContaining({ path: '/hierarchies', queryParams: { book: 'b2' } }));

    expect(targetWorldTab('/characters?book=b1&lore=true', null).queryParams).toEqual({ lore: 'true' });
    expect(targetWorldTab('/hierarchies?book=b1', null).path).toBe('/hierarchies');
    expect(targetWorldTab('/house/a?book=b1', 'people').path).toBe('/houses');
    expect(targetWorldTab('/book/b1?view=timeline', 'people').path).toBe('/timeline');
    expect(targetWorldTab('/timeline?book=b1&view=lifelines', null)).toEqual({ path: '/timeline', queryParams: { view: 'lifelines' } });
    expect(targetWorldTab('/book/b1', 'timeline', true).queryParams).toEqual({ view: 'lifelines' });
    expect(targetWorldTab('/book/b1', 'places').path).toBe('/locations');
    expect(targetWorldTab('/prompts', null).path).toBe('/characters');
  });
});
