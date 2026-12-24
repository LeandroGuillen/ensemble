import { NavigationScope } from './navigation-scope.utils';

const COLLECTIONS = [
  { id: 'people', label: 'People', path: '/characters', segments: ['characters', 'character', 'character-draft'] },
  { id: 'places', label: 'Places', path: '/locations', segments: ['locations', 'location', 'world-map'] },
  { id: 'houses', label: 'Houses', path: '/houses', segments: ['houses', 'house', 'hierarchies'] },
  { id: 'knowledge', label: 'Knowledge', path: '/knowledge', segments: ['knowledge'] },
] as const;

export type ScopeTabId = 'plan' | 'timeline' | (typeof COLLECTIONS)[number]['id'] | 'history';
export interface ScopeLink { path: string; commands?: string[]; queryParams?: Record<string, string>; }
export interface ScopeTab extends ScopeLink { id: ScopeTabId; label: string; dividerBefore?: boolean; }

export function scopeTabs(scope: NavigationScope): ScopeTab[] {
  const collections = COLLECTIONS.map((tab, index) => ({
    id: tab.id, label: tab.label, path: tab.path,
    ...(scope.kind === 'book' ? { queryParams: { book: scope.bookId }, dividerBefore: index === 0 } : {}),
  }));
  if (scope.kind === 'world') return [...collections, { id: 'history', label: 'History', path: '/timeline', dividerBefore: true }];
  const path = `/book/${scope.bookId}`;
  const commands = ['/book', scope.bookId];
  return [
    { id: 'plan', label: 'Plan', path, commands },
    { id: 'timeline', label: 'Timeline', path, commands, queryParams: { view: 'timeline' } },
    ...collections,
  ];
}

/** Detail routes belong to their collection; unrelated pages deliberately have no active tab. */
export function activeScopeTab(url: string): ScopeTabId | null {
  const [path, query = ''] = url.split('#')[0].split('?');
  const first = path.split('/').filter(Boolean)[0] || '';
  if (first === 'book') return new URLSearchParams(query).get('view') === 'timeline' ? 'timeline' : 'plan';
  const collection = COLLECTIONS.find(tab => (tab.segments as readonly string[]).includes(first));
  if (collection) return collection.id;
  if (first === 'timeline') return 'history';
  return null;
}

/** Selecting a book retains a compatible tab; other pages open the plan. */
export function targetBookTab(bookId: string, currentUrl: string): ScopeLink {
  const active = activeScopeTab(currentUrl);
  const id = COLLECTIONS.some(tab => tab.id === active) ? active
    : active === 'timeline' || active === 'history' ? 'timeline' : 'plan';
  return scopeTabs({ kind: 'book', bookId }).find(tab => tab.id === id)!;
}

export function isWorldTab(id: ScopeTabId | null): boolean {
  return scopeTabs({ kind: 'world' }).some(tab => tab.id === id);
}

/** The World keeps a compatible tab too; from a plan or an unrelated page it reopens the last one used. */
export function targetWorldTab(currentUrl: string, lastTab: ScopeTabId | null): ScopeLink {
  const active = activeScopeTab(currentUrl);
  const id = active === 'timeline' ? 'history' : isWorldTab(active) ? active : lastTab;
  const tabs = scopeTabs({ kind: 'world' });
  return tabs.find(tab => tab.id === id) ?? tabs[0];
}
