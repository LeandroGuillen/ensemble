export interface FilterPage {
  /** What the text box looks through on this page. */
  searchLabel: string;
  /** The page's records have no link to people, so only the text applies. */
  textOnly: boolean;
  /** Offer the place type and image filters. */
  places?: boolean;
}

const PAGES: Record<string, FilterPage> = {
  houses: { searchLabel: 'Filter houses, mottos, or members', textOnly: false },
  locations: { searchLabel: 'Filter places or people', textOnly: false, places: true },
  location: { searchLabel: 'Filter places or people', textOnly: false, places: true },
  'world-map': { searchLabel: 'Filter places or people', textOnly: false, places: true },
  timeline: { searchLabel: 'Filter events, people, or places', textOnly: false },
  knowledge: { searchLabel: 'Filter notes by name or text', textOnly: true },
  casts: { searchLabel: 'Filter casts or characters', textOnly: true },
  prompts: { searchLabel: 'Filter prompt text, names, or tags', textOnly: true },
};

const PEOPLE: FilterPage = { searchLabel: 'Filter by name or a.k.a.', textOnly: false };

export function filterPage(url: string): FilterPage {
  const [path, query = ''] = url.split('#')[0].split('?');
  const page = path.split('/')[1] ?? '';
  if (page === 'timeline' && new URLSearchParams(query).get('view') === 'lifelines') return PEOPLE;
  return Object.hasOwn(PAGES, page) ? PAGES[page] : PEOPLE;
}
