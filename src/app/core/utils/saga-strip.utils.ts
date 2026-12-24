import { Book, Saga, Series } from '../interfaces/project.interface';
import { getBookSpineLabel, getBookTitle, UNTITLED_BOOK_NAME } from './book-display.utils';
import { ChapterMention, ChapterMentions, MentionKind } from './chapter-mentions.utils';
import { groupShelfBooks } from './shelf-nav.utils';

/** Added to a book's chapter count so groups with few chapters do not collapse to a sliver. */
export const SAGA_STRIP_MIN_WEIGHT = 6;
const BASELINE_HEIGHT = 4;
const SELECTED_HEIGHT = 100;
const FAINT_HEIGHT = 12;
const MAX_PEOPLE_HEIGHT = 86;
const START_HEIGHT = 14;

export interface SagaStripSelection {
  kind: MentionKind;
  id: string;
}

export interface SagaStripChapter {
  bookId: string;
  bookName: string;
  line: number;
  code: string;
  title: string;
  people: number;
  /** Bar height as a percentage of the bar area. */
  height: number;
  /** The selected record is named in this chapter. */
  selected: boolean;
  /** Position in strip order (shelf book order, plan order within each book). */
  index: number;
  key: string;
  tooltip: string;
  ariaLabel: string;
  mentions: readonly ChapterMention[];
}

export interface SagaStripGroup {
  book: Book;
  label: string;
  /** Relative width weight, proportional to the chapter count with a minimum. */
  weight: number;
  chapters: SagaStripChapter[];
}

export interface SagaStripAnchor {
  bookId: string | null;
  /** 0-based plan line of the open chapter, or null when no chapter is open. */
  line: number | null;
}

export interface SagaStripFollow {
  previous: SagaStripChapter | null;
  next: SagaStripChapter | null;
}

function bookLabel(book: Book): string {
  const title = getBookTitle(book);
  return title === UNTITLED_BOOK_NAME ? getBookSpineLabel(book) : title;
}

function namesSelection(mentions: readonly ChapterMention[], selected: SagaStripSelection): boolean {
  return mentions.some(mention => mention.kind === selected.kind && mention.id === selected.id);
}

function countPeople(chapter: ChapterMentions, matchingCharacterIds: ReadonlySet<string> | null): number {
  const ids = new Set<string>();
  for (const mention of chapter.mentions) {
    if (mention.kind !== 'character') continue;
    if (matchingCharacterIds && !matchingCharacterIds.has(mention.id)) continue;
    ids.add(mention.id);
  }
  return ids.size;
}

function chapterLabel(code: string, title: string): string {
  if (code && title) return `${code} — ${title}`;
  return code || title || 'Chapter';
}

/**
 * Builds the strip's groups in shelf order: only books that have chapters, with
 * bar heights from how many people each chapter names. A selected record marks
 * the chapters that name it and flattens the rest.
 */
export function buildSagaStrip(
  books: readonly Book[],
  series: readonly Series[],
  sagas: readonly Saga[],
  mentions: ReadonlyMap<string, readonly ChapterMentions[]>,
  selected: SagaStripSelection | null = null,
  matchingCharacterIds: ReadonlySet<string> | null = null,
): SagaStripGroup[] {
  const entries: Array<{ book: Book; chapters: ChapterMentions[] }> = [];
  const rawGroups = groupShelfBooks([...books], [...series], [...sagas]);
  for (const shelfGroup of rawGroups) {
    for (const { book } of shelfGroup.books) {
      const chapters = mentions.get(book.id);
      if (chapters?.length) entries.push({ book, chapters: [...chapters] });
    }
  }
  if (!entries.length) return [];

  const counted = entries.map(({ book, chapters }) => ({
    book,
    chapters: chapters.map(chapter => ({
      chapter,
      people: countPeople(chapter, matchingCharacterIds),
      selected: !!selected && namesSelection(chapter.mentions, selected),
    })),
  }));
  const maxPeople = Math.max(1, ...counted.flatMap(group => group.chapters.map(chapter => chapter.people)));
  let index = 0;

  return counted.map(({ book, chapters }) => {
    const label = bookLabel(book);
    return {
      book,
      label,
      weight: chapters.length + SAGA_STRIP_MIN_WEIGHT,
      chapters: chapters.map(({ chapter, people, selected: isSelected }) => {
        const height = selected
          ? (isSelected ? SELECTED_HEIGHT : FAINT_HEIGHT)
          : people > 0 ? START_HEIGHT + (people / maxPeople) * MAX_PEOPLE_HEIGHT : BASELINE_HEIGHT;
        const peopleLabel = `${people} ${people === 1 ? 'person' : 'people'}`;
        const labelText = chapterLabel(chapter.code, chapter.title);
        return {
          bookId: book.id,
          bookName: label,
          line: chapter.line,
          code: chapter.code,
          title: chapter.title,
          people,
          height,
          selected: isSelected,
          index: index++,
          key: `${book.id}:${chapter.line}`,
          tooltip: `${label} · ${labelText} · ${peopleLabel}`,
          ariaLabel: `Open ${label}: ${labelText}, ${peopleLabel}`,
          mentions: chapter.mentions,
        };
      }),
    };
  });
}

/**
 * The previous and next chapters naming the selected record, relative to the
 * open chapter or, when no chapter is open, the opening edge of the open book.
 */
export function sagaStripFollow(
  groups: readonly SagaStripGroup[],
  selected: SagaStripSelection | null,
  anchor: SagaStripAnchor,
): SagaStripFollow {
  if (!selected) return { previous: null, next: null };
  const chapters = groups.flatMap(group => group.chapters);
  if (!chapters.length) return { previous: null, next: null };

  const currentIndex = anchor.bookId !== null && anchor.line !== null
    ? chapters.findIndex(chapter => chapter.bookId === anchor.bookId && chapter.line === anchor.line)
    : -1;
  let at: number;
  if (currentIndex >= 0) {
    at = currentIndex;
  } else if (anchor.bookId !== null) {
    const firstInBook = chapters.findIndex(chapter => chapter.bookId === anchor.bookId);
    at = firstInBook >= 0 ? firstInBook - 0.5 : -1;
  } else {
    at = -1;
  }

  let previous: SagaStripChapter | null = null;
  let next: SagaStripChapter | null = null;
  for (let i = 0; i < chapters.length; i++) {
    if (!namesSelection(chapters[i].mentions, selected)) continue;
    if (i < at) previous = chapters[i];
    else if (i > at && !next) next = chapters[i];
  }
  return { previous, next };
}
