import { parseBookPlan } from './book-plan.utils';
import { COMMON_WORDS, escapeRegExp } from './plan-character-links.utils';

export type MentionKind = 'character' | 'location' | 'house';

export interface MentionRecord {
  kind: MentionKind;
  id: string;
  name: string;
  aliases?: string[];
  books?: string[];
}

export type MentionSource = 'pov' | 'link' | 'name' | 'short-name';

export interface ChapterMention {
  kind: MentionKind;
  id: string;
  source: MentionSource;
  count: number;
  /** First line of the chapter where the mention appears, 0-based in the plan. */
  line: number;
}

export interface AmbiguousMention {
  text: string;
  line: number;
  count: number;
  candidates: { kind: MentionKind; id: string }[];
}

export interface ChapterMentions {
  bookId: string;
  code: string;
  title: string;
  line: number;
  order: number;
  mentions: ChapterMention[];
  ambiguous: AmbiguousMention[];
}

interface Candidate {
  kind: MentionKind;
  id: string;
  name: string;
  books?: string[];
  explicit: boolean;
}

interface ProtectedRange {
  from: number;
  to: number;
}

const WORD = '[\\p{L}\\p{N}\\p{M}_]';
/** Titles and kinship words: "Captain Orrin" is found by that name, never by "Captain" alone. */
const TITLES = new Set(('mother father brother sister uncle aunt grandfather grandmother captain commander general sergeant ' +
  'master mistress lord lady sir king queen prince princess duke duchess count countess baron baroness doctor saint mr mrs miss old young ' +
  'madre padre hermano hermana tío tía abuelo abuela capitán capitana comandante sargento maestro maestra señor señora don doña ' +
  'rey reina príncipe princesa duque duquesa conde condesa barón baronesa doctora san santo santa viejo vieja joven').split(' '));
const LINK_RE = /\[\[([^\[\]\n|#]+)(?:#[^\[\]\n|]*)?(?:\|([^\[\]\n]*))?\]\]/g;
const FENCE_RE = /^\s*(```|~~~)/;
const PROPERTY_RE = /^\s*(?:PoV|When):/i;
const SOURCE_RANK: Record<MentionSource, number> = { 'short-name': 0, name: 1, link: 2, pov: 3 };

function candidateKey(candidate: Pick<Candidate, 'kind' | 'id'>): string {
  return `${candidate.kind}\u0000${candidate.id}`;
}

function mergeRanges(ranges: ProtectedRange[]): ProtectedRange[] {
  ranges.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: ProtectedRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

/** Regions whose text never counts as prose: code, HTML comments, URLs and embedded images. */
function protectedRanges(text: string): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];
  const add = (from: number, to: number) => {
    if (to > from) ranges.push({ from, to });
  };

  let offset = 0;
  let inFence = false;
  for (const line of text.split('\n')) {
    const from = offset;
    const to = from + line.length;
    offset = to + 1;
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      add(from, to);
    } else if (inFence) {
      add(from, to);
    }
  }
  for (const match of text.matchAll(/`+[^`\n]*`+/g)) add(match.index!, match.index! + match[0].length);
  for (const match of text.matchAll(/<!--[\s\S]*?(?:-->|$)/g)) add(match.index!, match.index! + match[0].length);
  for (const match of text.matchAll(/(?:https?:\/\/|www\.)[^\s<>"'`)\]]+/gi)) add(match.index!, match.index! + match[0].length);
  for (const match of text.matchAll(/!\[\[[^\]\n]*\]\]/g)) add(match.index!, match.index! + match[0].length);
  for (const match of text.matchAll(/!\[[^\]\n]*\]\((?:[^()\n]|\([^)\n]*\))*\)/g)) add(match.index!, match.index! + match[0].length);
  for (const match of text.matchAll(/!\[[^\]\n]*\]\[[^\]\n]*\]/g)) add(match.index!, match.index! + match[0].length);
  return mergeRanges(ranges);
}

function maskRanges(text: string, ranges: ProtectedRange[]): string {
  let result = '';
  let cursor = 0;
  for (const range of ranges) {
    const from = Math.max(cursor, range.from);
    if (from > cursor) result += text.slice(cursor, from);
    if (range.to > from) result += text.slice(from, range.to).replace(/[^\n]/g, ' ');
    cursor = Math.max(cursor, range.to);
  }
  return result + text.slice(cursor);
}

function buildTerms(records: MentionRecord[]): Map<string, Map<string, Candidate>> {
  const terms = new Map<string, Map<string, Candidate>>();
  const add = (rawName: string, record: MentionRecord, explicit: boolean) => {
    const name = rawName.trim();
    if (!name || /[\n\r|\[\]]/.test(name) || COMMON_WORDS.has(name.toLowerCase())) return;
    const candidates = terms.get(name) ?? new Map<string, Candidate>();
    const key = candidateKey(record);
    const existing = candidates.get(key);
    if (existing) {
      if (explicit) existing.explicit = true;
    } else {
      candidates.set(key, {
        kind: record.kind,
        id: record.id,
        name: record.name,
        books: record.books,
        explicit,
      });
    }
    terms.set(name, candidates);
  };

  for (const record of records) {
    add(record.name, record, true);
    for (const alias of record.aliases ?? []) add(alias, record, true);
    if (record.kind !== 'character') continue;
    const trimmedName = record.name.trim();
    const first = trimmedName.split(/\s+/)[0];
    if (first && first !== trimmedName && !TITLES.has(first.toLowerCase())) add(first, record, false);
  }
  return terms;
}

/**
 * Which characters, places and Houses are named in each chapter of a book plan.
 * Returns one result per chapter in reading order.
 */
export function detectChapterMentions(
  bookId: string,
  planText: string,
  records: MentionRecord[],
  resolveLink: (target: string) => { kind: MentionKind; id: string } | null
): ChapterMentions[] {
  const plan = parseBookPlan(planText);
  const masked = maskRanges(planText, protectedRanges(planText));
  const maskedLines = masked.split('\n');
  const terms = buildTerms(records);
  const labels = [...terms.keys()].sort((a, b) => b.length - a.length);
  // Word boundaries belong to the pattern: when a longer name fails them, a shorter one still gets its turn.
  const pattern = labels.length
    ? new RegExp(`(?<!${WORD})(?:${labels.map(escapeRegExp).join('|')})(?!${WORD})`, 'gu')
    : null;

  return plan.chapters.map((chapter, order) => {
    const mentions = new Map<string, {
      kind: MentionKind;
      id: string;
      source: MentionSource;
      count: number;
      line: number;
      column: number;
    }>();
    const ambiguous = new Map<string, {
      text: string;
      line: number;
      column: number;
      count: number;
      candidates: { kind: MentionKind; id: string }[];
    }>();
    const addMention = (kind: MentionKind, id: string, source: MentionSource, count: number, line: number, column: number) => {
      const key = `${kind}\u0000${id}`;
      const current = mentions.get(key);
      if (!current) {
        mentions.set(key, { kind, id, source, count, line, column });
        return;
      }
      current.count += count;
      if (SOURCE_RANK[source] > SOURCE_RANK[current.source]) current.source = source;
      if (line < current.line || (line === current.line && column < current.column)) {
        current.line = line;
        current.column = column;
      }
    };
    const addAmbiguous = (text: string, candidates: { kind: MentionKind; id: string }[], line: number, column: number, count: number) => {
      const current = ambiguous.get(text);
      if (!current) {
        ambiguous.set(text, { text, line, column, count, candidates });
        return;
      }
      current.count += count;
      if (line < current.line || (line === current.line && column < current.column)) {
        current.line = line;
        current.column = column;
      }
    };

    for (const pov of chapter.pov) {
      addMention('character', pov.characterId, 'pov', 1, pov.line, 0);
    }

    const termOccurrences = new Map<string, { line: number; column: number; count: number }>();
    for (let lineIndex = chapter.line; lineIndex < chapter.endLine; lineIndex++) {
      const raw = maskedLines[lineIndex] ?? '';
      if (PROPERTY_RE.test(raw)) continue;

      const linkSpans: ProtectedRange[] = [];
      const links: { from: number; to: number; kind: MentionKind; id: string }[] = [];
      for (const match of raw.matchAll(LINK_RE)) {
        const from = match.index!;
        const to = from + match[0].length;
        linkSpans.push({ from, to });
        const target = match[1].trim();
        const resolved = target ? resolveLink(target) : null;
        if (resolved) links.push({ ...resolved, from, to });
      }
      for (const link of links) addMention(link.kind, link.id, 'link', 1, lineIndex, link.from);

      if (!pattern) continue;
      const nameLine = linkSpans.length ? maskRanges(raw, linkSpans) : raw;
      for (const match of nameLine.matchAll(pattern)) {
        const text = match[0];
        const column = match.index;
        const current = termOccurrences.get(text);
        if (current) {
          current.count += 1;
        } else {
          termOccurrences.set(text, { line: lineIndex, column, count: 1 });
        }
      }
    }

    const fullNamesInChapter = new Set<string>();
    for (const text of termOccurrences.keys()) {
      for (const candidate of terms.get(text)?.values() ?? []) {
        if (candidate.name === text) fullNamesInChapter.add(candidateKey(candidate));
      }
    }
    for (const [text, occurrence] of termOccurrences) {
      const candidates = [...terms.get(text)!.values()];
      let winner: Candidate | undefined;
      if (candidates.length === 1) {
        winner = candidates[0];
      } else {
        const byBook = candidates.filter((candidate) => candidate.books?.includes(bookId));
        if (byBook.length === 1) {
          winner = byBook[0];
        } else {
          const byChapter = candidates.filter((candidate) => fullNamesInChapter.has(candidateKey(candidate)));
          if (byChapter.length === 1) winner = byChapter[0];
        }
      }
      if (winner) {
        addMention(winner.kind, winner.id, winner.explicit ? 'name' : 'short-name', occurrence.count, occurrence.line, occurrence.column);
      } else {
        addAmbiguous(
          text,
          candidates.map(({ kind, id }) => ({ kind, id })),
          occurrence.line,
          occurrence.column,
          occurrence.count
        );
      }
    }

    const sortedMentions = [...mentions.values()]
      .sort((a, b) => a.line - b.line || a.column - b.column)
      .map(({ kind, id, source, count, line }): ChapterMention => ({ kind, id, source, count, line }));
    const sortedAmbiguous = [...ambiguous.values()]
      .sort((a, b) => a.line - b.line || a.column - b.column)
      .map(({ text, line, count, candidates }): AmbiguousMention => ({ text, line, count, candidates }));

    return {
      bookId,
      code: chapter.code ?? '',
      title: chapter.title,
      line: chapter.line,
      order,
      mentions: sortedMentions,
      ambiguous: sortedAmbiguous,
    };
  });
}
