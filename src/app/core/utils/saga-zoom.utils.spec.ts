import { Book, Category } from '../interfaces/project.interface';
import { ChapterMentions, MentionRecord } from './chapter-mentions.utils';
import { buildSagaStrip } from './saga-strip.utils';
import { groupSagaRows, layoutSaga, moveSagaCursor, SagaPerson } from './saga-zoom.utils';

describe('whole saga view model', () => {
  const books: Book[] = [
    { id: 'wake', name: 'The Wake', code: 'W', color: '', seriesId: 'first' },
    { id: 'fog', name: 'The Fog', code: 'F', color: '' },
  ];
  const category = (id: string): Category => ({ id, name: id, color: '' });
  const person = (id: string, category: string): SagaPerson => ({ kind: 'character', id, name: id, category });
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

  it('groups matching named people by category, then by their first shelf-order mention', () => {
    const result = groupSagaRows(saga, people, [category('guest'), category('crew')], {
      kind: 'house', id: 'Tess', name: 'House Tess', category: '',
    });
    const rows = result.groups.flatMap(group => group.rows);
    expect(rows.map(row => row.name)).toEqual(['House Tess', 'Tess', 'Roan', 'Ned']);
    expect(result.missing).toBe(1);
    expect(rows[0].marks.size).toBe(1);
    expect(rows[1].marks.get(0)?.pov).toBeTrue();
    expect(rows[3].marks.get(2)?.pov).toBeTrue();
  });

  it('shows an extra selected record even without any appearances', () => {
    const result = groupSagaRows(saga, [], [], { kind: 'location', id: 'bay', name: 'Bay', category: '' });
    expect(result.groups[0].rows[0].appearances).toEqual([]);
    expect(result.missing).toBe(0);
  });

  it('fits 400 rows and 300 columns in the space beside the record panel', () => {
    const chapters = Array.from({ length: 300 }, (_, i) => chapter('fog', i, []));
    const groups = buildSagaStrip(books, [], [], new Map([['fog', chapters]]));
    const crowd = Array.from({ length: 400 }, (_, i) => person(`Person ${i}`, 'crew'));
    chapters[0].mentions = crowd.map(({ id }) => ({ kind: 'character', id, count: 1, line: 0, source: 'name' }));
    groups[0].chapters[0].mentions = chapters[0].mentions;
    const layout = layoutSaga(340, 500, groups, groupSagaRows(groups, crowd, [category('crew')], null).groups);
    expect(layout.rows.length).toBe(400);
    expect(layout.columns.length).toBe(300);
    expect(layout.rowHeight).toBeGreaterThan(0);
    expect(layout.rows.at(-1)!.y + layout.rowHeight).toBeLessThan(500);
    expect(layout.columns.at(-1)! + layout.chapterWidth).toBeLessThan(340);
  });

  it('jumps between appearances and moves between rows at the closest chapter', () => {
    const rows = groupSagaRows(saga, people, [category('guest'), category('crew')], null).groups.flatMap(group => group.rows);
    expect(moveSagaCursor(rows, { row: 1, column: 0 }, 'ArrowRight')).toEqual({ row: 1, column: 2 });
    expect(moveSagaCursor(rows, { row: 1, column: 2 }, 'ArrowRight')).toEqual({ row: 1, column: 2 });
    expect(moveSagaCursor(rows, { row: 1, column: 2 }, 'ArrowLeft')).toEqual({ row: 1, column: 0 });
    expect(moveSagaCursor(rows, { row: 1, column: 2 }, 'ArrowDown')).toEqual({ row: 2, column: 2 });
    expect(moveSagaCursor(rows, { row: 2, column: 2 }, 'Home')).toEqual({ row: 2, column: 1 });
    expect(moveSagaCursor(rows, { row: 2, column: 1 }, 'End')).toEqual({ row: 2, column: 2 });
  });
});
