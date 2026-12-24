import { Book, Saga, Series } from '../interfaces/project.interface';
import { ChapterMention, ChapterMentions } from './chapter-mentions.utils';
import { buildSagaStrip, SAGA_STRIP_MIN_WEIGHT, sagaStripFollow } from './saga-strip.utils';

const ch = (id: string): ChapterMention => ({ kind: 'character', id, source: 'name', count: 1, line: 1 });
const loc = (id: string): ChapterMention => ({ kind: 'location', id, source: 'name', count: 1, line: 1 });
const chap = (bookId: string, line: number, code: string, title: string, mentions: ChapterMention[] = []): ChapterMentions =>
  ({ bookId, code, title, line, order: 0, mentions, ambiguous: [] });

describe('saga-strip.utils', () => {
  const books: Book[] = [
    { id: 'b1', name: 'The Wake', color: '#111', seriesId: 's2' },
    { id: 'b2', name: 'The Fog', color: '#222', seriesId: 's1' },
    { id: 'b3', name: 'No Plan', color: '#333' },
    { id: 'b4', name: 'The Swell', color: '#444', seriesId: 's2' },
  ];
  const series: Series[] = [{ id: 's1', name: 'First' }, { id: 's2', name: 'Second' }];
  const sagas: Saga[] = [];
  const mentions = new Map<string, ChapterMentions[]>([
    ['b1', [chap('b1', 3, '01', 'Arrival', [ch('m'), ch('b'), ch('m')]), chap('b1', 10, '02', 'Quiet'), chap('b1', 18, '03', 'Return', [ch('b')])]],
    ['b2', [chap('b2', 0, '', 'Start', [ch('m')])]],
    ['b3', []],
    ['b4', [chap('b4', 5, '13', 'End', [ch('b'), loc('l1')])]],
  ]);

  it('builds shelf-ordered groups, sizes bars with filter/selection modes, and handles empty mentions', () => {
    const groups = buildSagaStrip(books, series, sagas, mentions);
    expect(groups.map(g => [g.book.id, g.weight])).toEqual([['b2', 1 + SAGA_STRIP_MIN_WEIGHT], ['b1', 3 + SAGA_STRIP_MIN_WEIGHT], ['b4', 1 + SAGA_STRIP_MIN_WEIGHT]]);
    expect(buildSagaStrip(books, series, sagas, new Map())).toEqual([]);

    const wake = groups[1];
    expect(wake.chapters.map(c => c.people)).toEqual([2, 0, 1]);
    expect(wake.chapters[0].height).toBeCloseTo(100);
    expect(wake.chapters[1].height).toBe(4);
    expect(wake.chapters[0].tooltip).toBe('The Wake · 01 — Arrival · 2 people');

    expect(buildSagaStrip(books, series, sagas, mentions, null, new Set(['b']))[1].chapters.map(c => c.people)).toEqual([1, 0, 1]);

    const selected = buildSagaStrip(books, series, sagas, mentions, { kind: 'location', id: 'l1' }).flatMap(g => g.chapters);
    expect(selected.map(c => [c.selected, c.height])).toEqual([[false, 12], [false, 12], [false, 12], [false, 12], [true, 100]]);
  });

  it('follows previous and next chapters naming a record', () => {
    const groups = buildSagaStrip(books, series, sagas, mentions, { kind: 'character', id: 'm' });
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: 10 }))
      .toEqual({ previous: jasmine.objectContaining({ key: 'b1:3' }), next: null });
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: 3 }).previous?.key).toBe('b2:0');
    expect(sagaStripFollow(groups, { kind: 'character', id: 'm' }, { bookId: 'b1', line: null })).toEqual({
      previous: jasmine.objectContaining({ key: 'b2:0' }), next: jasmine.objectContaining({ key: 'b1:3' }),
    });
    expect(sagaStripFollow(groups, { kind: 'character', id: 'b' }, { bookId: 'b4', line: 5 }).previous?.key).toBe('b1:18');
    expect(sagaStripFollow(groups, { kind: 'character', id: 'nobody' }, { bookId: 'b1', line: 3 })).toEqual({ previous: null, next: null });
    expect(sagaStripFollow(groups, null, { bookId: 'b1', line: 3 })).toEqual({ previous: null, next: null });
  });
});
