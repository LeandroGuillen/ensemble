import { Book, Saga, Series } from '../interfaces/project.interface';

export interface ShelfBook { book: Book; saga: Saga | null; }
export interface ShelfGroup { id: string; label: string; books: ShelfBook[]; series: boolean; }

/** Series and books retain their order from the project. Unknown series are ungrouped, empty ones left out. */
export function groupShelfBooks(books: Book[], series: Series[], sagas: Saga[]): ShelfGroup[] {
  const knownSeries = new Set(series.map(item => item.id));
  const entry = (book: Book): ShelfBook => ({
    book,
    saga: sagas.find(saga => saga.id === book.sagaId && saga.seriesId === book.seriesId) ?? null,
  });
  const groups = series.map(item => ({ id: item.id, label: item.name, series: true,
    books: books.filter(book => book.seriesId === item.id).map(entry) })).filter(group => group.books.length);
  const other = books.filter(book => !book.seriesId || !knownSeries.has(book.seriesId)).map(entry);
  if (other.length) groups.push({ id: '', label: groups.length ? 'Other books' : '', series: false, books: other });
  return groups;
}

export function visibleShelfBooks(group: ShelfGroup, open: boolean, activeId: string | null, pinned: Set<string>): ShelfBook[] {
  return open ? group.books : group.books.filter(({ book }) => book.id === activeId || pinned.has(book.id));
}
