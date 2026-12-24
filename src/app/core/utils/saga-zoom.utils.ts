import { Book, Category } from '../interfaces/project.interface';
import { RecordRef } from '../services/record-selection.service';
import { getBookSpineLabel } from './book-display.utils';
import { SagaStripChapter, SagaStripGroup } from './saga-strip.utils';

export interface SagaPerson extends RecordRef {
  name: string;
  category: string;
}

export interface SagaMark {
  chapter: SagaStripChapter;
  pov: boolean;
}

export interface SagaRow extends SagaPerson {
  marks: ReadonlyMap<number, SagaMark>;
  appearances: SagaMark[];
}

interface SagaRowGroup {
  category: Category | null;
  rows: SagaRow[];
}

const recordKey = ({ kind, id }: RecordRef) => JSON.stringify([kind, id]);

export function groupSagaRows(
  groups: readonly SagaStripGroup[], people: readonly SagaPerson[], categories: readonly Category[], extra: SagaPerson | null,
): { groups: SagaRowGroup[]; missing: number } {
  const records = new Map([...people, ...(extra ? [extra] : [])].map(person => [recordKey(person), person]));
  const rows = new Map<string, SagaRow>();
  for (const { chapters } of groups) {
    for (const chapter of chapters) {
      for (const mention of chapter.mentions) {
        const key = recordKey(mention);
        const person = records.get(key);
        if (!person) continue;
        let row = rows.get(key);
        if (!row) {
          row = { ...person, marks: new Map(), appearances: [] };
          rows.set(key, row);
        }
        row.appearances.push({ chapter, pov: mention.source === 'pov' });
      }
    }
  }
  const peopleGroups = new Map(categories.map(category => [category.id, { category, rows: [] as SagaRow[] }]));
  const uncategorized: SagaRowGroup = { category: null, rows: [] };
  let extraRow: SagaRow | undefined;
  for (const [key, row] of rows) {
    row.marks = new Map(row.appearances.map(mark => [mark.chapter.index, mark]));
    if (row.kind === 'character') (peopleGroups.get(row.category) ?? uncategorized).rows.push(row);
    else if (extra && key === recordKey(extra)) extraRow = row;
  }
  return {
    groups: [
      ...(extra ? [{ category: null, rows: [extraRow ?? { ...extra, marks: new Map(), appearances: [] }] }] : []),
      ...[...peopleGroups.values(), uncategorized].filter(group => group.rows.length),
    ],
    missing: people.length - (rows.size - Number(!!extraRow)),
  };
}

export const SAGA_NAME_HEIGHT = 17;
export const SAGA_THUMBNAIL_HEIGHT = 28;

export function layoutSaga(width: number, height: number, books: readonly SagaStripGroup[], groups: readonly SagaRowGroup[]) {
  const top = 40;
  const gutter = Math.min(width * .34, width < 650 ? 122 : 205);
  const space = Math.max(0, width - gutter - 8);
  const gap = Math.min(books.length > 14 ? 4 : 8, space / Math.max(1, books.length * 5));
  const totalChapters = books.reduce((sum, { chapters }) => sum + chapters.length, 0);
  const chapterWidth = totalChapters ? (space - gap * Math.max(0, books.length - 1)) / totalChapters : 0;
  let x = gutter;
  const columns: number[] = [];
  const headers = books.map(group => {
    const bookWidth = group.chapters.length * chapterWidth;
    const header = { ...group, x, width: bookWidth, displayLabel: sagaBookLabel(group.book, group.label, bookWidth) };
    for (const chapter of group.chapters) columns[chapter.index] = x + chapterWidth * (chapter.index - group.chapters[0].index);
    x += bookWidth + gap;
    return header;
  });

  const totalRows = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const available = Math.max(0, height - top - 8);
  const groupGap = Math.min(6, available / Math.max(1, totalRows + groups.length) / 2);
  const rowHeight = Math.min(46, (available - groupGap * Math.max(0, groups.length - 1)) / Math.max(1, totalRows));
  let y = top;
  const rows: Array<SagaRow & { y: number }> = [];
  const labels = groups.map(group => {
    const label = { category: group.category, y, height: rowHeight * group.rows.length, rows: group.rows };
    for (const row of group.rows) {
      rows.push({ ...row, y });
      y += rowHeight;
    }
    y += groupGap;
    return label;
  });
  const stackLabels = labels.some(label => label.height < SAGA_NAME_HEIGHT);
  return { width, height, top, gutter, chapterWidth, columns, headers, rowHeight, rows, labels, stackLabels };
}

function sagaBookLabel(book: Book, name: string, width: number): string {
  if (width >= 125) return name;
  if (width < 54 && book.code?.trim()) return getBookSpineLabel(book);
  return name.replace(/^the\s+/i, '');
}

export interface SagaCursor { row: number; column: number | null; }

export function sagaCellAt(layout: ReturnType<typeof layoutSaga>, x: number, y: number): SagaCursor | null {
  const row = layout.rows.findIndex(row => y >= row.y && y < row.y + layout.rowHeight);
  if (row < 0) return null;
  const index = layout.columns.findIndex(left => x >= left && x < left + layout.chapterWidth);
  return { row, column: index >= 0 && layout.rows[row].marks.has(index) ? index : null };
}

export function moveSagaCursor(rows: readonly SagaRow[], cursor: SagaCursor, key: string): SagaCursor {
  const step = key === 'ArrowUp' ? -1 : Number(key === 'ArrowDown');
  const row = Math.max(0, Math.min(rows.length - 1, cursor.row + step));
  const appearances = rows[row]?.appearances ?? [];
  const first = appearances[0]?.chapter.index ?? null;
  const last = appearances.at(-1)?.chapter.index ?? null;
  const column = cursor.column;
  switch (key) {
    case 'Home': return { row, column: first };
    case 'End': return { row, column: last };
    case 'ArrowLeft': {
      if (column === null) return { row, column: last };
      const next = appearances.findIndex(mark => mark.chapter.index >= column);
      const previous = next < 0 ? last : appearances[Math.max(0, next - 1)]?.chapter.index;
      return { row, column: previous ?? column };
    }
    case 'ArrowRight':
      return { row, column: column === null ? first :
        appearances.find(mark => mark.chapter.index > column)?.chapter.index ?? column };
    default: {
      if (column === null || first === null) return { row, column: first };
      const nearest = appearances.reduce((best, { chapter }) =>
        Math.abs(chapter.index - column) < Math.abs(best - column) ? chapter.index : best, first);
      return { row, column: nearest };
    }
  }
}
