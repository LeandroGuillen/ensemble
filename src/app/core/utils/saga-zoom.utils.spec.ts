import { Book, Category } from '../interfaces/project.interface';
import { ChapterMentions, MentionRecord } from './chapter-mentions.utils';
import { buildSagaStrip } from './saga-strip.utils';
import { groupSagaRows, layoutSaga, moveSagaCursor, SagaPerson } from './saga-zoom.utils';

describe('saga-zoom.utils', () => {
  const books: Book[] = [
    { id: 'wake', name: 'The Wake', code: 'W', color: '', seriesId: 'first' },
    { id: 'fog', name: 'The Fog', code: 'F', color: '' },
  ];
  const category = (id: string): Category => ({ id, name: id, color: '' });
  const person = (id: string, cat: string): SagaPerson => ({ kind: 'character', id, name: id, category: cat });
  const chapter = (bookId: string, line: number, mentions: Array<[MentionRecord['kind'], string, boolean]>): ChapterMentions => ({
    bookId, line, order: line, code: String(line), title: 'Chapter', ambiguous: [],
    mentions: mentions.map(([kind, id, pov]) => ({ kind, id, source: pov ? 'pov' : 'name', count: 1, line })),
  });
  const saga = buildSagaStrip(books, [{ id: 'first', name: 'First' }], [], new Map([
    ['fog', [chapter('fog', 1, [['character', 'Roan', false], ['character', 'Ned', true]])]],
    ['wake', [
      chapter('wake', 4, [['character', 'Tess', true], ['character', 'Roan', false]]),
      chapter('wake', 9, [['character', 'Ned', false], ['house', 'Tess', false]]),
    ]],
  ]));
  const people = [person('Ned', 'crew'), person('Roan', 'crew'), person('Tess', 'guest'), person('Obed', 'guest')];

  it('groups rows by category/first-mention, supports extra records, and moves cursor across appearances', () => {
    const grouped = groupSagaRows(saga, people, [category('guest'), category('crew')], { kind: 'house', id: 'Tess', name: 'House Tess', category: '' });
    const rows = grouped.groups.flatMap(g => g.rows);
    expect(rows.map(r => r.name)).toEqual(['House Tess', 'Tess', 'Roan', 'Ned']);
    expect([grouped.missing, rows[0].marks.size, rows[1].marks.get(0)?.pov, rows[3].marks.get(2)?.pov]).toEqual([1, 1, true, true]);
    expect(groupSagaRows(saga, [], [], { kind: 'location', id: 'bay', name: 'Bay', category: '' }).groups[0].rows[0].appearances).toEqual([]);

    const plainRows = groupSagaRows(saga, people, [category('guest'), category('crew')], null).groups.flatMap(g => g.rows);
    expect(moveSagaCursor(plainRows, { row: 1, column: 0 }, 'ArrowRight')).toEqual({ row: 1, column: 2 });
    expect(moveSagaCursor(plainRows, { row: 1, column: 2 }, 'ArrowRight')).toEqual({ row: 1, column: 2 });
    expect(moveSagaCursor(plainRows, { row: 1, column: 2 }, 'ArrowLeft')).toEqual({ row: 1, column: 0 });
    expect(moveSagaCursor(plainRows, { row: 1, column: 2 }, 'ArrowDown')).toEqual({ row: 2, column: 2 });
    expect(moveSagaCursor(plainRows, { row: 2, column: 2 }, 'Home')).toEqual({ row: 2, column: 1 });
    expect(moveSagaCursor(plainRows, { row: 2, column: 1 }, 'End')).toEqual({ row: 2, column: 2 });
  });

  it('lays out dense rows and columns inside viewport bounds', () => {
    const chapters = Array.from({ length: 120 }, (_, i) => chapter('fog', i, []));
    const groups = buildSagaStrip(books, [], [], new Map([['fog', chapters]]));
    const crowd = Array.from({ length: 150 }, (_, i) => person(`P${i}`, 'crew'));
    groups[0].chapters[0].mentions = crowd.map(({ id }) => ({ kind: 'character', id, count: 1, line: 0, source: 'name' }));
    const layout = layoutSaga(340, 500, groups, groupSagaRows(groups, crowd, [category('crew')], null).groups);
    expect([layout.rows.length, layout.columns.length]).toEqual([150, 120]);
    expect(layout.rowHeight).toBeGreaterThan(0);
    expect(layout.rows.at(-1)!.y + layout.rowHeight).toBeLessThan(500);
    expect(layout.columns.at(-1)! + layout.chapterWidth).toBeLessThan(340);
  });
});
