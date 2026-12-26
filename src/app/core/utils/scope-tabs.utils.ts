import { NavigationScope } from './navigation-scope.utils';

const COLLECTIONS = [
  { id: 'people', label: 'People', path: '/characters', segments: ['characters', 'character', 'character-draft'] },
  { id: 'places', label: 'Places', path: '/locations', segments: ['locations', 'location', 'world-map'] },
  { id: 'houses', label: 'Houses', path: '/houses', segments: ['houses', 'house', 'hierarchies'] },
  { id: 'knowledge', label: 'Knowledge', path: '/knowledge', segments: ['knowledge'] },
] as const;

export type ScopeTabId = 'plan' | 'timeline' | (typeof COLLECTIONS)[number]['id'];
export interface ScopeLink { path: string; commands?: string[]; queryParams?: Record<string, string>; }
export interface ScopeTab extends ScopeLink { id: ScopeTabId; label: string; }

/** With `lifelines`, the Timeline tab opens Lifelines instead of the Chronicle or the book's chapters. */
export function scopeTabs(scope: NavigationScope, lifelines = false): ScopeTab[] {
  const collections = COLLECTIONS.map(tab => ({
    id: tab.id, label: tab.label, path: tab.path,
    ...(scope.kind === 'book' ? { queryParams: { book: scope.bookId } } : {}),
  }));
  if (scope.kind === 'world') return [...collections, { id: 'timeline', label: 'Timeline', ...(lifelines ? lifelinesLink() : { path: '/timeline' }) }];
  const path = `/book/${scope.bookId}`;
  const commands = ['/book', scope.bookId];
  return [
    ...collections,
    { id: 'timeline', label: 'Timeline', ...(lifelines ? lifelinesLink(scope.bookId) : { path, commands, queryParams: { view: 'timeline' } }) },
    { id: 'plan', label: 'Plan', path, commands },
  ];
}

/** Detail routes belong to their collection; unrelated pages deliberately have no active tab. */
export function activeScopeTab(url: string): ScopeTabId | null {
  const [path, query = ''] = url.split('#')[0].split('?');
  const first = path.split('/').filter(Boolean)[0] || '';
  if (first === 'book') return new URLSearchParams(query).get('view') === 'timeline' ? 'timeline' : 'plan';
  const collection = COLLECTIONS.find(tab => (tab.segments as readonly string[]).includes(first));
  if (collection) return collection.id;
  if (first === 'timeline') return 'timeline';
  return null;
}

/** Lifelines of everyone, or of one book's characters. */
export function lifelinesLink(bookId?: string): ScopeLink {
  return { path: '/timeline', queryParams: { ...(bookId ? { book: bookId } : {}), view: 'lifelines' } };
}

export function isLifelinesUrl(url: string): boolean {
  const [path, query = ''] = url.split('#')[0].split('?');
  return path === '/timeline' && new URLSearchParams(query).get('view') === 'lifelines';
}

/** Keep the page's sub-tab (Lore, Drawer, Hierarchies, Lifelines) when only the scope changes. */
function keepSubTab(link: ScopeLink, currentUrl: string, bookId?: string): ScopeLink {
  const [path, query = ''] = currentUrl.split('#')[0].split('?');
  const page = path.split('/')[1];
  if (page === 'hierarchies') return { ...link, path: '/hierarchies' };
  if (isLifelinesUrl(currentUrl)) return lifelinesLink(bookId);
  const params = new URLSearchParams(query);
  const subTab = page === 'character-draft' ? 'drawer'
    : page === 'characters' ? ['drawer', 'lore'].find(name => params.get(name) === 'true') : undefined;
  return subTab ? { ...link, queryParams: { ...link.queryParams, [subTab]: 'true' } } : link;
}

/** Selecting a book retains a compatible tab and its sub-tab; other pages open the plan. */
export function targetBookTab(bookId: string, currentUrl: string): ScopeLink {
  const active = activeScopeTab(currentUrl);
  const id = active ?? 'plan';
  return keepSubTab(scopeTabs({ kind: 'book', bookId }).find(tab => tab.id === id)!, currentUrl, bookId);
}

export function isWorldTab(id: ScopeTabId | null): boolean {
  return scopeTabs({ kind: 'world' }).some(tab => tab.id === id);
}

/** The World keeps a compatible tab too; from a plan or an unrelated page it reopens the last one used (`lifelines`: see `scopeTabs`). */
export function targetWorldTab(currentUrl: string, lastTab: ScopeTabId | null, lifelines = false): ScopeLink {
  const active = activeScopeTab(currentUrl);
  const id = isWorldTab(active) ? active : lastTab;
  const tabs = scopeTabs({ kind: 'world' }, lifelines && active !== 'timeline');
  return keepSubTab(tabs.find(tab => tab.id === id) ?? tabs[0], currentUrl);
}
