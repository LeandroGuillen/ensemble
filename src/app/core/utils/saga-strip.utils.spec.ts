import { Book, Saga, Series } from '../interfaces/project.interface';
import { ChapterMention, ChapterMentions } from './chapter-mentions.utils';
import { buildSagaStrip, SAGA_STRIP_MIN_WEIGHT, sagaStripFollow } from './saga-strip.utils';

const character = (id: string, count = 1): ChapterMention => ({ kind: 'character', id, source: 'name', count, line: 1 });
const location = (id: string): ChapterMention => ({ kind: 'location', id, source: 'name', count: 1, line: 1 });

function chapter(bookId: string, line: number, code: string, title: string, mentions: ChapterMention[] = []): ChapterMentions {
  return { bookId, code, title, line, order: 0, mentions, ambiguous: [] };
}

const book = (id: string, name: string, extra: Partial<Book> = {}): Book =>
  ({ id, name, color: '#123456', ...extra });

describe('saga strip utils', () => {
  const books = [
    book('b1', 'The Wake', { seriesId: 's2' }),
    book('b2', 'The Fog', { seriesId: 's1' }),
    book('b3', 'No Plan'),
    book('b4', 'The Swell', { seriesId: 's2' }),
  ];
  const series: Series[] = [{ id: 's1', name: 'First' }, { id: 's2', name: 'Second' }];
  const sagas: Saga[] = [];
  const mentions = new Map<string, ChapterMentions[]>([
    ['b1', [
      chapter('b1', 3, '01', 'Arrival', [character('m'), character('b'), character('m')]),
      chapter('b1', 10, '02', 'Quiet'),
      chapter('b1', 18, '03', 'Return', [character('b')]),
    ]],
    ['b2', [chapter('b2', 0, '', 'Start', [character('m')])]],
    ['b3', []],
    ['b4', [chapter('b4', 5, '13', 'End', [character('b'), location('l1')])]],
  ]);

  it('builds one group per book with chapters in shelf order and a weighted width', () => {
    const groups = buildSagaStrip(books, series, sagas, mentions);
    expect(groups.map(group => group.book.id)).toEqual(['b2', 'b1', 'b4']);
    expect(groups.map(group => group.label)).toEqual(['The Fog', 'The Wake', 'The Swell']);
    expect(groups.map(group => group.chapters.length)).toEqual([1, 3, 1]);
    expect(groups[0].weight).toBe(1 + SAGA_STRIP_MIN_WEIGHT);
    expect(groups[1].weight).toBe(3 + SAGA_STRIP_MIN_WEIGHT);
    expect(groups.map(group => group.chapters.map(c => c.key))).toEqual([
      ['b2:0'], ['b1:3', 'b1:10', 'b1:18'], ['b4:5'],
    ]);
    expect(buildSagaStrip(books, series, sagas, new Map())).toEqual([]);
  });

  it('sizes bars by unique people named, with a baseline mark and a filter subset', () => {
    const groups = buildSagaStrip(books, series, sagas, mentions);
    const wake = groups.find(group => group.book.id === 'b1')!;
    expect(wake.chapters.map(c => c.people)).toEqual([2, 0, 1]);
    expect(wake.chapters[0].height).toBeCloseTo(100);
    expect(wake.chapters[1].height).toBe(4);
    expect(wake.chapters[2].height).toBeGreaterThan(50);
    expect(wake.chapters[0].tooltip).toBe('The Wake · 01 — Arrival · 2 people');
    expect(wake.chapters[0].ariaLabel).toContain('The Wake');
    expect(wake.chapters[0].ariaLabel).toContain('01 — Arrival');
    expect(wake.chapters[1].tooltip).toContain('0 people');

    const filtered = buildSagaStrip(books, series, sagas, mentions, null, new Set(['b']));
    const filteredWake = filtered.find(group => group.book.id === 'b1')!;
    expect(filteredWake.chapters.map(c => c.people)).toEqual([1, 0, 1]);
    expect(filteredWake.chapters[0].height).toBeCloseTo(100);
    expect(filteredWake.chapters[2].height).toBeCloseTo(100);
  });

  it('marks chapters naming the selected record and flattens the others', () => {
    const groups = buildSagaStrip(books, series, sagas, mentions, { kind: 'location', id: 'l1' });
    const chapters = groups.flatMap(group => group.chapters);
    expect(chapters.map(c => c.selected)).toEqual([false, false, false, false, true]);
    expect(chapters.filter(c => c.selected).every(c => c.height === 100)).toBeTrue();
    expect(chapters.filter(c => !c.selected).every(c => c.height === 12)).toBeTrue();
  });

  it('finds previous and next chapters naming a record from the open chapter or book', () => {
    const groups = buildSagaStrip(books, series, sagas, mentions, { kind: 'character', id: 'm' });
    // Strip order: b2:0, b1:3, b1:10, b1:18, b4:5. Only b2:0 and b1:3 name m.
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: 10 }))
      .toEqual({ previous: jasmine.objectContaining({ key: 'b1:3' }), next: null });
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: 3 }).previous?.key).toBe('b2:0');
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: 3 }).next).toBeNull();
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: null }).previous?.key).toBe('b2:0');
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: null }).next?.key).toBe('b1:3');
    expect(sagaStripFollow(groups, { kind: 'character', id: 'b' }, { bookId: 'b4', line: 5 }).next).toBeNull();
    expect(sagaStripFollow(groups, { kind: 'character', id: 'b' }, { bookId: 'b4', line: 5 }).previous?.key).toBe('b1:18');
    expect(sagaStripFollow(groups, { kind: 'character', id: 'nobody' }, { bookId: 'b1', line: 3 }))
      .toEqual({ previous: null, next: null });
    expect(sagaStripFollow(groups, null, { bookId: 'b1', line: 3 }))
      .toEqual({ previous: null, next: null });
  });
});
