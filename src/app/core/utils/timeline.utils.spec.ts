import { Character } from '../interfaces/character.interface';
import { House } from '../interfaces/house.interface';
import { Book } from '../interfaces/project.interface';
import { parseBookPlan } from './book-plan.utils';
import { parseChronicle } from './chronicle-file.utils';
import { LinkResolver, buildLifelines, buildStoryChapters, buildTimelineItems, continuityIssues } from './timeline.utils';
import { ResolvedWikiLink } from './wiki-links.utils';
import { DEFAULT_CALENDAR } from './world-date.utils';

const CAL = DEFAULT_CALENDAR;
const RECORDS: Record<string, { route: string; id: string }> = {
  'mara vell': { route: 'character', id: 'mara' },
  'ilse dunmore': { route: 'character', id: 'ilse' },
  'joren hale': { route: 'character', id: 'joren' },
  'port saltmere': { route: 'location', id: 'saltmere' },
  'the drowned reach': { route: 'location', id: 'reach' },
};
const resolve: LinkResolver = (target) => {
  const rec = RECORDS[target.toLowerCase()];
  return (rec ? { state: 'resolved', ...rec, title: target } : { state: 'missing', route: 'character', title: target }) as ResolvedWikiLink;
};
const character = (id: string, name: string, extra: Partial<Character> = {}): Character => ({
  id, name, category: 'main', tags: [], books: [], prompts: [], content: '', created: new Date(), modified: new Date(), relativePath: id, filePath: id, ...extra,
});
const PLAN = [
  '## 01 - Gate', 'PoV: ilse Ilse Dunmore', 'When: 330-03-08 → 330-03-12', '- Lugar: [[Port Saltmere]]',
  '## 02 - Reef', 'PoV: wren Wren', 'When: 330-03-09', '- Lugar: [[The Drowned Reach]]', 'Ilse follows [[Joren Hale]] and [[Ilse Dunmore]].',
  '## 03 - Earlier', 'PoV: ilse Ilse Dunmore', 'When: 330-03-01',
  '## 04 - Later', 'When: someday', '## 05 - Undated',
].join('\n');

describe('timeline.utils', () => {
  it('builds story chapters and detects continuity issues (conflict, flashback, lifespan, invalid, undated)', () => {
    const chapters = buildStoryChapters('b2', parseBookPlan(PLAN), CAL, resolve);
    expect(chapters.map(c => c.code)).toEqual(['01', '02', '03', '04', '05']);
    expect(chapters[0]).toEqual(jasmine.objectContaining({ place: 'saltmere', pov: ['ilse'], whenText: '330-03-08 → 330-03-12' }));
    expect(chapters[1].people.sort()).toEqual(['ilse', 'joren', 'wren']);
    expect(chapters[3].invalid).toBeTrue();
    expect(chapters[4].range).toBeNull();

    const issues = continuityIssues(chapters, new Map([['ilse', { born: '331' }]]), CAL);
    const types = issues.map(i => i.type);
    const conflict = issues.find(i => i.type === 'conflict')!;
    expect(conflict.type === 'conflict' && conflict.personId).toBe('ilse');
    expect(new Set(types)).toEqual(new Set(['conflict', 'flashback', 'lifespan', 'invalid', 'undated']));
  });

  it('merges chronicle events, derived births/deaths/reigns, book spans, and lifelines', () => {
    const chronicle = parseChronicle('# Dark\n\n## 322-03 · Blackout\nWith: [[Mara Vell]], [[Nobody]]\nWhere: [[Port Saltmere]]\n', CAL);
    const house = { id: 'vell', name: 'House Vell', seatId: 'light', characterIds: ['mara'], leadership: [{ id: 'r1', characterIds: ['mara'], period: 'Keeper', from: '318', to: '322-03', books: [], notes: '' }] } as unknown as House;
    const mara = character('mara', 'Mara Vell', { born: '301', residence: [{ from: '301', place: 'light' }, { from: '310', place: 'reach', note: 'lost' }] });
    const items = buildTimelineItems({
      calendar: CAL, chronicle, houses: [house], books: [{ id: 'b2', name: 'Tidebreak', color: '#000' } as Book],
      characters: [mara, character('old', 'Old', { born: '200', died: '250' })],
      plans: new Map([['b2', parseBookPlan(PLAN)]]), resolve,
    });
    expect(items.map(i => i.kind)).toEqual(['birth', 'death', 'birth', 'reign', 'event', 'book']);
    expect(items.find(i => i.kind === 'event')).toEqual(jasmine.objectContaining({ people: ['mara'], places: ['saltmere'], unresolved: ['Nobody'] }));
    expect(items.find(i => i.kind === 'book')!.date).toEqual({ start: { year: 330, month: 3, day: 1 }, end: { year: 330, month: 3, day: 12 } });

    const openHouse = { ...house, leadership: [{ id: 'r', characterIds: ['mara'], period: 'Keeper', from: '318', books: [], notes: '' }] } as unknown as House;
    const { lines, undated } = buildLifelines([mara, character('x', 'No dates')], [openHouse], CAL, 330);
    expect(undated.map(c => c.id)).toEqual(['x']);
    expect(lines[0].houses).toEqual(['vell']);
    expect(lines[0].segments.map(s => [s.from, s.to, s.place, s.note ?? null])).toEqual([[301, 310, 'light', null], [310, 330, 'reach', 'lost']]);
    expect(lines[0].reigns).toEqual([{ houseId: 'vell', from: 318, to: null, label: 'Keeper' }]);
  });
});
