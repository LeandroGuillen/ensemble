import { Book, Saga, Series } from '../interfaces/project.interface';
import { groupShelfBooks, visibleShelfBooks } from './shelf-nav.utils';

describe('shelf groups', () => {
  const books = [
    { id: 'b1', name: 'One', color: 'red', seriesId: 's2', sagaId: 'a' },
    { id: 'b2', name: 'Two', color: 'blue', seriesId: 's1' },
    { id: 'b3', name: 'Three', color: 'green' },
    { id: 'b4', name: 'Four', color: 'green', seriesId: 's2', sagaId: 'a' },
  ] as Book[];
  const series = [{ id: 's1', name: 'First' }, { id: 's2', name: 'Second' }] as Series[];
  const sagas = [{ id: 'a', name: 'Saga', seriesId: 's2' }] as Saga[];

  it('keeps series and book order, sagas and ungrouped books', () => {
    const groups = groupShelfBooks(books, series, sagas);
    expect(groups.map(group => group.label)).toEqual(['First', 'Second', 'Other books']);
    expect(groups[1].books.map(entry => entry.book.id)).toEqual(['b1', 'b4']);
    expect(groups[1].books[0].saga?.name).toBe('Saga');
    expect(groupShelfBooks([books[2]], [], [])[0].label).toBe('');
    expect(groupShelfBooks([books[2]], series, []).map(group => group.label)).toEqual(['']);
  });

  it('keeps the selected and pinned books visible in a folded group', () => {
    const group = groupShelfBooks(books, series, sagas)[1];
    expect(visibleShelfBooks(group, false, 'b1', new Set(['b4'])).map(entry => entry.book.id)).toEqual(['b1', 'b4']);
    expect(visibleShelfBooks(group, false, null, new Set()).length).toBe(0);
    expect(visibleShelfBooks(group, true, null, new Set()).length).toBe(2);
  });
});
