import { detectChapterMentions, MentionKind, MentionRecord } from './chapter-mentions.utils';

type Extra = Partial<Pick<MentionRecord, 'aliases' | 'books'>>;

const character = (id: string, name: string, extra: Extra = {}): MentionRecord =>
  ({ kind: 'character', id, name, ...extra });
const location = (id: string, name: string, extra: Extra = {}): MentionRecord =>
  ({ kind: 'location', id, name, ...extra });
const house = (id: string, name: string, extra: Extra = {}): MentionRecord =>
  ({ kind: 'house', id, name, ...extra });

const noLinks = () => null;

describe('detectChapterMentions', () => {
  it('returns one result per chapter in reading order and includes titles, scenes and markers', () => {
    const plan = [
      'Mara before any chapter',
      '# Part',
      'Section intro Mara',
      '## 10 - Arrival',
      'Mara waits.',
      '### Mara\'s room',
      '- TODO Mara again',
      '- Lugar: Mara',
      '- Información oculta',
      '  - Mara list item',
      '## 11 - Ben Returns',
      'No one here.',
    ].join('\n');
    const chapters = detectChapterMentions('b1', plan, [character('m', 'Mara'), character('b', 'Ben')], noLinks);
    expect(chapters.map((chapter) => [chapter.code, chapter.title, chapter.line, chapter.order])).toEqual([
      ['10', 'Arrival', 3, 0],
      ['11', 'Ben Returns', 10, 1],
    ]);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'name', count: 5, line: 4 }),
    ]);
    expect(chapters[1].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'b', source: 'name', count: 1, line: 10 }),
    ]);
  });

  it('combines PoV, links and names with the strongest source and sums counts', () => {
    const plan = [
      '## 10 - Day',
      'PoV: m Mara Vell',
      '[[m|her]] and Mara Vell meet [[Ben|the boy]].',
    ].join('\n');
    const chapters = detectChapterMentions('b1', plan, [character('m', 'Mara Vell'), character('b', 'Ben')], (target) => {
      if (target === 'm') return { kind: 'character', id: 'm' };
      if (target === 'Ben') return { kind: 'character', id: 'b' };
      return null;
    });
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'pov', count: 3, line: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 'b', source: 'link', count: 1, line: 2 }),
    ]);
  });

  it('does not count link text as a name, including unresolved links', () => {
    const plan = [
      '## 10 - Day',
      '[[b|Mara Vell]] meets Mara Vell.',
      '[[Missing|Mara Vell]] stays hidden.',
    ].join('\n');
    const chapters = detectChapterMentions('b1', plan, [character('m', 'Mara Vell'), character('b', 'Ben')], (target) =>
      target === 'b' ? { kind: 'character', id: 'b' } : null
    );
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'b', source: 'link', count: 1, line: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'name', count: 1, line: 1 }),
    ]);
  });

  it('matches accents, case, possessives and punctuation as whole Unicode words', () => {
    const plan = [
      '## 10 - Día',
      'José\'s café; (José) and José.',
      'josé, éJosé, José2 and JoséMaría.',
    ].join('\n');
    const chapters = detectChapterMentions('b1', plan, [character('j', 'José')], noLinks);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'j', source: 'name', count: 3, line: 1 }),
    ]);
  });

  it('uses the longest match and adds a shared short name only once per occurrence', () => {
    const plan = '## 10 - Day\nMara Vell, Mara Stone and Mara Vellón.\n';
    const chapters = detectChapterMentions('b1', plan, [
      character('v', 'Mara Vell'),
      character('s', 'Mara Stone'),
      character('o', 'Mara Vellón', { books: ['b1'] }),
    ], noLinks);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'v', source: 'name', count: 1, line: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 's', source: 'name', count: 1, line: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 'o', source: 'name', count: 1, line: 1 }),
    ]);
    expect(chapters[0].ambiguous).toEqual([]);
  });

  it('falls back to the shorter name when a longer one only matches part of a word', () => {
    const chapters = detectChapterMentions('b1', '## 10 - Day\nMara Velluto sings.\n', [character('v', 'Mara Vell')], noLinks);
    expect(chapters[0].mentions).toEqual([jasmine.objectContaining({ id: 'v', source: 'short-name', count: 1 })]);
  });

  it('finds a titled character by the whole name, never by the title alone', () => {
    const chapters = detectChapterMentions('b1', '## 10 - Day\nCapitán Orrin left. Capitán, wait! Madre knows.\n', [
      character('o', 'Capitán Orrin'), character('g', 'Madre Quill'),
    ], noLinks);
    expect(chapters[0].mentions).toEqual([jasmine.objectContaining({ id: 'o', source: 'name', count: 1 })]);
  });

  it('finds a character short name and omits common words', () => {
    const plan = '## 10 - Day\nMara walks. Rose blooms. The Grey Pilot and Will Keeper wait.\n';
    const chapters = detectChapterMentions('b1', plan, [
      character('m', 'Mara Vell'),
      character('r', 'Rose'),
      character('w', 'Will Keeper'),
      character('t', 'The Grey Pilot'),
    ], noLinks);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'short-name', count: 1, line: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 't', source: 'name', count: 1, line: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 'w', source: 'name', count: 1, line: 1 }),
    ]);
    expect(chapters[0].ambiguous).toEqual([]);
  });

  it('settles a shared short name by book, then by full name in the chapter, otherwise reports it', () => {
    const records = [
      character('v', 'Mara Vell', { books: ['b1'] }),
      character('s', 'Mara Stone', { books: ['b2'] }),
    ];
    const plan = '## 10 - Day\nMara Vell appears.\nMara walks.\n';
    const b1 = detectChapterMentions('b1', plan, records, noLinks);
    expect(b1[0].mentions).toEqual([
      jasmine.objectContaining({ id: 'v', source: 'name', count: 2 }),
    ]);
    expect(b1[0].ambiguous).toEqual([]);

    const b2 = detectChapterMentions('b2', '## 10 - Day\nMara walks.\n', records, noLinks);
    expect(b2[0].mentions).toEqual([jasmine.objectContaining({ id: 's', source: 'short-name', count: 1 })]);
    expect(b2[0].ambiguous).toEqual([]);

    const chapterSettled = detectChapterMentions('b3', '## 10 - Day\nMara Stone speaks. Mara listens.\n', [
      character('v', 'Mara Vell'),
      character('s', 'Mara Stone'),
    ], noLinks);
    expect(chapterSettled[0].mentions).toEqual([
      jasmine.objectContaining({ id: 's', source: 'name', count: 2, line: 1 }),
    ]);

    const ambiguous = detectChapterMentions('b3', '## 10 - Day\nMara walks. Mara smiles.\n', [
      character('v', 'Mara Vell'),
      character('s', 'Mara Stone'),
    ], noLinks);
    expect(ambiguous[0].mentions).toEqual([]);
    expect(ambiguous[0].ambiguous).toEqual([
      { text: 'Mara', line: 1, count: 2, candidates: [{ kind: 'character', id: 'v' }, { kind: 'character', id: 's' }] },
    ]);
  });

  it('settles shared full names and aliases by book or chapter, otherwise reports candidates', () => {
    const bookRecords = [
      character('a', 'Twin', { books: ['b1'] }),
      location('b', 'Twin', { books: ['b2'] }),
    ];
    const byBook = detectChapterMentions('b1', '## 10 - Day\nTwin arrives.\n', bookRecords, noLinks);
    expect(byBook[0].mentions).toEqual([jasmine.objectContaining({ kind: 'character', id: 'a', source: 'name' })]);

    const sharedAlias = [
      character('a', 'Ana Vell', { aliases: ['Vell'] }),
      character('b', 'Beto Vell', { aliases: ['Vell'] }),
    ];
    const byChapter = detectChapterMentions('b1', '## 10 - Day\nBeto Vell greets Vell.\n', sharedAlias, noLinks);
    expect(byChapter[0].mentions).toEqual([
      jasmine.objectContaining({ id: 'b', source: 'name', count: 2, line: 1 }),
    ]);

    const unresolved = detectChapterMentions('b1', '## 10 - Day\nTwin arrives.\n', [
      character('a', 'Twin'),
      location('b', 'Twin'),
    ], noLinks);
    expect(unresolved[0].ambiguous).toEqual([
      { text: 'Twin', line: 1, count: 1, candidates: [{ kind: 'character', id: 'a' }, { kind: 'location', id: 'b' }] },
    ]);
  });

  it('matches Houses by their written names and never by a bare surname', () => {
    const plan = '## 10 - Day\nHouse Vell and Casa Vell meet Vell; Mara Vell watches.\n';
    const chapters = detectChapterMentions('b1', plan, [
      house('h', 'House Vell'),
      house('c', 'Casa Vell'),
      character('m', 'Mara Vell'),
    ], noLinks);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'house', id: 'h', source: 'name', count: 1 }),
      jasmine.objectContaining({ kind: 'house', id: 'c', source: 'name', count: 1 }),
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'name', count: 1 }),
    ]);
    expect(chapters[0].ambiguous).toEqual([]);
  });

  it('skips code, comments, URLs and embeds but reads markers and list items', () => {
    const plan = [
      '## 10 - Day',
      'Ben waits.',
      '```md',
      'Ben in code',
      '```',
      '`Ben` inline',
      '<!-- Ben single comment -->',
      '<!--',
      'Ben multiline comment',
      '-->',
      'https://example.com/Ben and ![Ben](img/ben.png) and ![[Ben]]',
      '- TODO Ben',
      '- Lugar: Ben',
      '- Información oculta',
      '  - Ben list',
    ].join('\n');
    const chapters = detectChapterMentions('b1', plan, [character('b', 'Ben')], noLinks);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'b', source: 'name', count: 4, line: 1 }),
    ]);
  });

  it('scans five plans with 170 chapters, 90,000 words and 200 records fast', () => {
    const kinds: MentionKind[] = ['character', 'location', 'house'];
    const records: MentionRecord[] = Array.from({ length: 200 }, (_, i) => ({
      kind: kinds[i % kinds.length],
      id: `r${i}`,
      name: `Nombre${i} Apellido${i}`,
      aliases: [`Alias${i}`],
      books: i % 3 === 0 ? ['b1'] : [],
    }));
    const filler = 'palabra repetida en la escena con calma y silencio';
    const plans = Array.from({ length: 5 }, (_, planIndex) => {
      const chapters = Array.from({ length: 34 }, (_, chapterIndex) => {
        const lines = [`## ${100 + planIndex * 34 + chapterIndex} - Capítulo`];
        for (let row = 0; row < 14; row++) {
          const record = records[(planIndex * 170 + chapterIndex * 5 + row) % records.length];
          lines.push(`${filler} ${filler} ${record.name} ${filler} ${filler}`);
        }
        return lines.join('\n');
      });
      return chapters.join('\n');
    });
    const words = plans.reduce((total, plan) => total + plan.split(/\s+/).length, 0);
    expect(words).toBeGreaterThan(80000);

    const start = performance.now();
    let chapters = 0;
    for (let i = 0; i < plans.length; i++) {
      chapters += detectChapterMentions(`b${i + 1}`, plans[i], records, noLinks).reduce(
        (total, chapter) => total + chapter.mentions.length,
        0
      );
    }
    const elapsed = performance.now() - start;
    expect(chapters).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000);
  });
});
