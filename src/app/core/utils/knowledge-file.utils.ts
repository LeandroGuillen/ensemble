import * as yaml from 'js-yaml';
import { isSameOrInsidePath } from './path.utils';

export const OTHER_KNOWLEDGE_TYPE = 'Other';

export interface KnowledgeNote {
  /** Path relative to the Knowledge folder with '/' separators. */
  id: string;
  /** Absolute filesystem path. */
  filePath: string;
  /** Display name: frontmatter `name`, else first `# heading` if first text, else filename stem. */
  name: string;
  /** Display type: first folder capitalised, or 'Other' for root files. */
  type: string;
  /** Raw first folder name on disk, or '' for root files. */
  typeFolder: string;
  /** Deeper folder path shown as small path (e.g. 'magic / rituals'), or '' for root / 1-level notes. */
  subPath: string;
  /** Full folder path joined by ' / ' (e.g. 'magic' or 'magic / rituals'), or '' for root files. */
  folderPath: string;
  /** Markdown body normalized to '\n' for display and editing. */
  body: string;
  /** Linked book IDs from frontmatter `books`. */
  books: string[];
  /** Exact raw file contents as last read or written. */
  raw: string;
  /** True when the file has a valid YAML frontmatter block. */
  hasFrontmatter: boolean;
  /** Source of the derived display name. */
  nameSource: 'frontmatter' | 'heading' | 'filename';
}

export interface ParsedKnowledgeFile {
  bom: string;
  eol: '\r\n' | '\n';
  hasFrontmatter: boolean;
  openDelimiter: string;
  closeDelimiter: string;
  rawPrefix: string;
  rawFrontmatter: string | null;
  frontmatterSeparator: string;
  frontmatter: Record<string, unknown>;
  body: string;
  rawBody: string;
  books: string[];
  frontmatterName: string | null;
  name: string;
  nameSource: 'frontmatter' | 'heading' | 'filename';
}

export interface KnowledgeOwnedPaths {
  /** Owned directories (locations, houses, prompts, characters, casts). */
  directories: readonly string[];
  /** Owned individual files (chronicle file). */
  files: readonly string[];
}

const ILLEGAL_SEGMENT_CHARS = /[<>:"|?*\\/\u0000-\u001f]/g;
const H1_HEADING = /^#[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const DELIMITER_LINE = /^---[ \t]*$/;
const YAML_RESERVED = new Set(['true', 'false', 'null', 'yes', 'no', 'on', 'off', '~']);

export function normalizeSlashPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/\/+$/, '');
}

export function normalizeKnowledgeId(relativePath: string): string {
  return relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
}

/** Capitalises only the first character of a folder name, leaving the rest as written. */
export function capitalizeFolderName(name: string): string {
  if (!name) return '';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Derives type, typeFolder, folderPath, and subPath from a note's relative id. */
export function knowledgePathInfo(relativePath: string): {
  id: string;
  fileName: string;
  stem: string;
  type: string;
  typeFolder: string;
  folderPath: string;
  subPath: string;
} {
  const id = normalizeKnowledgeId(relativePath);
  const parts = id.split('/').filter(Boolean);
  const fileName = parts[parts.length - 1] ?? '';
  const stem = fileName.replace(/\.md$/i, '');
  const folders = parts.slice(0, -1);
  const typeFolder = folders[0] ?? '';
  const type = typeFolder ? capitalizeFolderName(typeFolder) : OTHER_KNOWLEDGE_TYPE;
  const folderPath = folders.join(' / ');
  const subPath = folders.length > 1 ? folderPath : '';
  return { id, fileName, stem, type, typeFolder, folderPath, subPath };
}

/**
 * Cleans a single folder or file stem segment while preserving Unicode / non-ASCII names.
 * Leading dots are stripped because dot-prefixed entries are ignored.
 */
export function sanitizeKnowledgeSegment(input: string): string {
  const cleaned = (input || '')
    .replace(ILLEGAL_SEGMENT_CHARS, '')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return '';
  return cleaned;
}

/** Cleans a note file stem (strips optional trailing `.md` and illegal characters). */
export function sanitizeKnowledgeFileName(input: string): string {
  const withoutExt = (input || '').trim().replace(/\.md$/i, '');
  return sanitizeKnowledgeSegment(withoutExt);
}

/**
 * Whether a file under `knowledgeRoot` counts as a Knowledge note.
 * Skips dot-files/folders, plot boards (`*.pinboard.md`, `*.plotboard.md`), and
 * files owned by other app features whose folder or file lies inside the Knowledge folder.
 */
export function isKnowledgeNoteFile(
  relativePath: string,
  absolutePath: string,
  knowledgeRoot: string,
  owned: KnowledgeOwnedPaths = { directories: [], files: [] }
): boolean {
  const rel = normalizeKnowledgeId(relativePath);
  if (!rel) return false;
  const lower = rel.toLowerCase();
  if (!lower.endsWith('.md')) return false;
  if (lower.endsWith('.pinboard.md') || lower.endsWith('.plotboard.md')) return false;

  const segments = rel.split('/');
  if (segments.some((segment) => !segment || segment.startsWith('.'))) return false;

  const rootNorm = normalizeSlashPath(knowledgeRoot);
  const absNorm = normalizeSlashPath(absolutePath);

  for (const ownedFile of owned.files) {
    if (!ownedFile) continue;
    if (absNorm === normalizeSlashPath(ownedFile)) return false;
  }

  for (const ownedDir of owned.directories) {
    if (!ownedDir) continue;
    const dirNorm = normalizeSlashPath(ownedDir);
    // Only exclude an app folder when it lies inside (or equals) the Knowledge folder.
    if (isSameOrInsidePath(rootNorm, dirNorm) && isSameOrInsidePath(dirNorm, absNorm)) {
      return false;
    }
  }

  return true;
}

function detectEol(text: string): '\r\n' | '\n' {
  const idx = text.indexOf('\n');
  if (idx > 0 && text[idx - 1] === '\r') return '\r\n';
  return '\n';
}

/** Splits text into lines along with the exact line-ending substring following each line. */
interface RawLine {
  text: string;
  eol: string;
  start: number;
  end: number;
}

function scanLines(text: string): RawLine[] {
  const lines: RawLine[] = [];
  let i = 0;
  while (i < text.length) {
    const start = i;
    while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
    const lineEnd = i;
    let eol = '';
    if (i < text.length) {
      if (text[i] === '\r' && text[i + 1] === '\n') {
        eol = '\r\n';
        i += 2;
      } else {
        eol = text[i];
        i += 1;
      }
    }
    lines.push({ text: text.slice(start, lineEnd), eol, start, end: i });
  }
  return lines;
}

function extractBookIds(raw: unknown): string[] {
  if (typeof raw === 'string' || typeof raw === 'number') {
    const trimmed = String(raw).trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    const value = String(item).trim();
    if (value && !result.includes(value)) result.push(value);
  }
  return result;
}

function extractFirstHeading(body: string): string | null {
  const lines = body.split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = line.match(H1_HEADING);
    return match ? match[1].trim() : null;
  }
  return null;
}

/**
 * Parses a Knowledge note without mutating or normalizing its frontmatter.
 * A leading `---` is treated as frontmatter only when it closes with `---` and
 * parses as a YAML mapping (plain object), so horizontal rules at the top of a
 * plain Markdown note are never mistaken for frontmatter.
 */
export function parseKnowledgeFile(raw: string, relativePath: string): ParsedKnowledgeFile {
  const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : '';
  const withoutBom = bom ? raw.slice(1) : raw;
  const eol = detectEol(withoutBom);
  const { stem } = knowledgePathInfo(relativePath);

  const lines = scanLines(withoutBom);

  let hasFrontmatter = false;
  let openDelimiter = '---';
  let closeDelimiter = '---';
  let rawFrontmatter: string | null = null;
  let rawPrefix = bom;
  let frontmatterSeparator = '';
  let rawBody = withoutBom;
  let frontmatter: Record<string, unknown> = {};

  if (lines.length >= 2 && DELIMITER_LINE.test(lines[0].text)) {
    let closeIndex = -1;
    for (let i = 1; i < lines.length; i++) {
      if (DELIMITER_LINE.test(lines[i].text)) {
        closeIndex = i;
        break;
      }
    }

    if (closeIndex > 0) {
      const fmStart = lines[0].end;
      const fmEnd = lines[closeIndex].start;
      const candidateYaml = withoutBom.slice(fmStart, fmEnd);
      try {
        const parsed = yaml.load(candidateYaml);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          hasFrontmatter = true;
          openDelimiter = lines[0].text;
          closeDelimiter = lines[closeIndex].text;
          // Strip the single trailing line ending right before closing `---`.
          const closeLineStart = lines[closeIndex].start;
          const prevLine = lines[closeIndex - 1];
          const fmBodyEnd = closeIndex > 1 ? prevLine.start + prevLine.text.length : fmStart;
          rawFrontmatter = withoutBom.slice(fmStart, fmBodyEnd);
          frontmatter = parsed as Record<string, unknown>;

          // Separator = newline on closing `---` plus any immediately following blank lines
          // up to the first non-empty body line? No: preserve ONLY the closing delimiter's
          // newline plus at most one blank line separator, so user leading blank lines stay
          // consistent, OR keep the exact closing newline + single blank line separator!
          let bodyStart = lines[closeIndex].end;
          if (closeIndex + 1 < lines.length && lines[closeIndex + 1].text === '') {
            bodyStart = lines[closeIndex + 1].end;
          }
          frontmatterSeparator = withoutBom.slice(
            closeLineStart + closeDelimiter.length,
            bodyStart
          );
          rawPrefix = bom + withoutBom.slice(0, bodyStart);
          rawBody = withoutBom.slice(bodyStart);
        }
      } catch {
        // Invalid YAML inside `--- ... ---`: treat the whole file as plain Markdown body.
      }
    }
  }

  const body = rawBody.replace(/\r\n/g, '\n');
  const books = hasFrontmatter ? extractBookIds(frontmatter['books']) : [];

  const rawFmName = hasFrontmatter ? frontmatter['name'] : undefined;
  const frontmatterName =
    (typeof rawFmName === 'string' || typeof rawFmName === 'number') && String(rawFmName).trim()
      ? String(rawFmName).trim()
      : null;

  let name: string;
  let nameSource: 'frontmatter' | 'heading' | 'filename';
  if (frontmatterName) {
    name = frontmatterName;
    nameSource = 'frontmatter';
  } else {
    const heading = extractFirstHeading(body);
    if (heading) {
      name = heading;
      nameSource = 'heading';
    } else {
      name = stem || 'Untitled';
      nameSource = 'filename';
    }
  }

  return {
    bom,
    eol,
    hasFrontmatter,
    openDelimiter,
    closeDelimiter,
    rawPrefix,
    rawFrontmatter,
    frontmatterSeparator,
    frontmatter,
    body,
    rawBody,
    books,
    frontmatterName,
    name,
    nameSource,
  };
}

/** Builds a `KnowledgeNote` record from disk contents and paths. */
export function buildKnowledgeNote(
  raw: string,
  relativePath: string,
  filePath: string
): KnowledgeNote {
  const info = knowledgePathInfo(relativePath);
  const parsed = parseKnowledgeFile(raw, info.id);
  return {
    id: info.id,
    filePath,
    name: parsed.name,
    type: info.type,
    typeFolder: info.typeFolder,
    subPath: info.subPath,
    folderPath: info.folderPath,
    body: parsed.body,
    books: parsed.books,
    raw,
    hasFrontmatter: parsed.hasFrontmatter,
    nameSource: parsed.nameSource,
  };
}

/**
 * Replaces ONLY the Markdown body of a note.
 * Preserves BOM, original line endings (CRLF or LF), and existing frontmatter
 * byte-for-byte. Never creates frontmatter.
 */
export function replaceKnowledgeBody(raw: string, newBody: string, relativePath = 'note.md'): string {
  const parsed = parseKnowledgeFile(raw, relativePath);
  const bodyWithEol = newBody.replace(/\r\n|\r|\n/g, parsed.eol);
  if (bodyWithEol === parsed.rawBody) {
    return raw;
  }
  if (!parsed.hasFrontmatter) {
    return parsed.bom + bodyWithEol;
  }
  // Ensure a newline separates closing `---` from a newly added body when the file ended right after `---`.
  const separator =
    !parsed.frontmatterSeparator && bodyWithEol.length > 0
      ? `${parsed.eol}${parsed.eol}`
      : '';
  return parsed.rawPrefix + separator + bodyWithEol;
}

function formatYamlInlineScalar(value: string): string {
  if (
    /^[A-Za-z0-9_.-]+$/.test(value) &&
    !/^[+-]?\d+(\.\d+)?$/.test(value) &&
    !YAML_RESERVED.has(value.toLowerCase())
  ) {
    return value;
  }
  return JSON.stringify(value);
}

function formatBooksLine(ids: readonly string[]): string {
  return `books: [${ids.map(formatYamlInlineScalar).join(', ')}]`;
}

/**
 * Finds the line range `[start, end)` of a top-level YAML key (e.g. `books` or `name`)
 * inside raw frontmatter lines, handling inline values, multi-line flow sequences (`[...]`),
 * and multi-line block sequences/mappings.
 */
function findTopLevelYamlKeyRange(lines: readonly string[], key: string): [number, number] | null {
  const pattern = new RegExp(`^${key}[ \\t]*:(.*)$`);
  const start = lines.findIndex((line) => pattern.test(line));
  if (start === -1) return null;

  const rest = lines[start].match(pattern)![1];
  const restWithoutComment = stripInlineComment(rest).trim();

  // Multi-line flow sequence/mapping like `books: [\n  b1\n]`
  if (restWithoutComment.startsWith('[')) {
    let depth = bracketDelta(restWithoutComment);
    let end = start + 1;
    while (depth > 0 && end < lines.length) {
      depth += bracketDelta(stripInlineComment(lines[end]));
      end++;
    }
    return [start, end];
  }

  // Inline value on the same line (e.g. `books: [b1]`, `books: b1`, `name: Foo`)
  if (restWithoutComment.length > 0 && restWithoutComment !== '|' && restWithoutComment !== '>' && !/^[|>][+-]?\d*$/.test(restWithoutComment)) {
    return [start, start + 1];
  }

  // Block value on following lines (indented lines or zero-indent `- item` lines)
  let end = start + 1;
  let lastContentLine = start;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() === '') {
      end++;
      continue;
    }
    const isContinuation = /^[ \t]+/.test(line) || /^-(?:[ \t]|$)/.test(line);
    if (!isContinuation) break;
    lastContentLine = end;
    end++;
  }
  return [start, lastContentLine + 1];
}

function stripInlineComment(value: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (value[i - 1] !== '\\') inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i);
    }
  }
  return value;
}

function bracketDelta(text: string): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '[') depth++;
      else if (ch === ']') depth--;
    }
  }
  return depth;
}

/**
 * Updates ONLY the `books` key in frontmatter, touching no other line and preserving
 * original line endings and BOM.
 * - When the file has no frontmatter and `bookIds` is non-empty, creates a minimal
 *   `---\nbooks: [ids]\n---` block.
 * - When `bookIds` is empty, removes the `books` key, and removes the frontmatter
 *   block completely if nothing else remains inside it.
 */
export function setKnowledgeBooks(
  raw: string,
  bookIds: readonly string[],
  relativePath = 'note.md'
): string {
  const cleanIds: string[] = [];
  for (const id of bookIds) {
    const trimmed = (id || '').trim();
    if (trimmed && !cleanIds.includes(trimmed)) cleanIds.push(trimmed);
  }

  const parsed = parseKnowledgeFile(raw, relativePath);
  const { bom, eol } = parsed;

  if (!parsed.hasFrontmatter) {
    if (cleanIds.length === 0) return raw;
    const block = `---${eol}${formatBooksLine(cleanIds)}${eol}---`;
    if (!parsed.rawBody) {
      return `${bom}${block}${eol}`;
    }
    return `${bom}${block}${eol}${eol}${parsed.rawBody}`;
  }

  const fmLines = parsed.rawFrontmatter ? parsed.rawFrontmatter.split(/\r\n|\n|\r/) : [];
  const existingRange = findTopLevelYamlKeyRange(fmLines, 'books');

  const sameBooks =
    cleanIds.length === parsed.books.length &&
    cleanIds.every((id, index) => id === parsed.books[index]);

  if (cleanIds.length === 0) {
    if (!existingRange) return raw;
    const nextLines = [...fmLines.slice(0, existingRange[0]), ...fmLines.slice(existingRange[1])];
    if (nextLines.every((line) => line.trim() === '')) {
      return `${bom}${parsed.rawBody}`;
    }
    return `${bom}${parsed.openDelimiter}${eol}${nextLines.join(eol)}${eol}${parsed.closeDelimiter}${parsed.frontmatterSeparator}${parsed.rawBody}`;
  }

  if (sameBooks && existingRange) {
    return raw;
  }

  const line = formatBooksLine(cleanIds);
  const nextLines = existingRange
    ? [...fmLines.slice(0, existingRange[0]), line, ...fmLines.slice(existingRange[1])]
    : [...fmLines, line];

  return `${bom}${parsed.openDelimiter}${eol}${nextLines.join(eol)}${eol}${parsed.closeDelimiter}${parsed.frontmatterSeparator}${parsed.rawBody}`;
}

/**
 * Updates an existing frontmatter `name:` line in place without touching any other line.
 * Returns `raw` unchanged if the file has no frontmatter `name:` key.
 */
export function replaceKnowledgeFrontmatterName(
  raw: string,
  newName: string,
  relativePath = 'note.md'
): string {
  const trimmed = newName.trim();
  if (!trimmed) return raw;
  const parsed = parseKnowledgeFile(raw, relativePath);
  if (!parsed.hasFrontmatter || parsed.rawFrontmatter === null) return raw;

  const fmLines = parsed.rawFrontmatter.split(/\r\n|\n|\r/);
  const range = findTopLevelYamlKeyRange(fmLines, 'name');
  if (!range) return raw;

  const formatted =
    /^[A-Za-z0-9\u00C0-\uFFFF _.-]+$/.test(trimmed) &&
    !YAML_RESERVED.has(trimmed.toLowerCase()) &&
    !/^[+-]?\d+(\.\d+)?$/.test(trimmed)
      ? trimmed
      : JSON.stringify(trimmed);
  const nextLines = [...fmLines.slice(0, range[0]), `name: ${formatted}`, ...fmLines.slice(range[1])];
  return `${parsed.bom}${parsed.openDelimiter}${parsed.eol}${nextLines.join(parsed.eol)}${parsed.eol}${parsed.closeDelimiter}${parsed.frontmatterSeparator}${parsed.rawBody}`;
}

/**
 * Replaces the leading `# heading` in a Markdown body (when it is the first non-blank line).
 */
export function replaceLeadingHeading(body: string, newName: string): string {
  const trimmed = newName.trim();
  if (!trimmed) return body;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    if (H1_HEADING.test(lines[i])) {
      lines[i] = `# ${trimmed}`;
      return lines.join('\n');
    }
    break;
  }
  return body;
}
