import { detectChapterMentions, MentionRecord } from './chapter-mentions.utils';

type Extra = Partial<Pick<MentionRecord, 'aliases' | 'books'>>;
const character = (id: string, name: string, extra: Extra = {}): MentionRecord => ({ kind: 'character', id, name, ...extra });
const location = (id: string, name: string, extra: Extra = {}): MentionRecord => ({ kind: 'location', id, name, ...extra });
const house = (id: string, name: string, extra: Extra = {}): MentionRecord => ({ kind: 'house', id, name, ...extra });
const noLinks = () => null;

describe('detectChapterMentions', () => {
  it('scans chapters in reading order, merges PoV/links/names by strength, and ignores link labels', () => {
    const plan = [
      'Mara before chapter', '# Part', '## 10 - Arrival', 'PoV: m Mara Vell', '### Mara Vell\'s room',
      '- TODO Mara Vell', '- Lugar: Mara Vell', '- Información oculta', '  - Mara Vell list',
      '[[m|her]] and [[b|Mara Vell]] and [[Missing|Mara Vell]] meet [[Ben|boy]].',
      '## 11 - Ben Returns', 'No one here.',
    ].join('\n');
    const chapters = detectChapterMentions('b1', plan, [character('m', 'Mara Vell'), character('b', 'Ben')], (t) =>
      t === 'm' ? { kind: 'character', id: 'm' } : (t === 'b' || t === 'Ben') ? { kind: 'character', id: 'b' } : null
    );
    expect(chapters.map(c => [c.code, c.title, c.line, c.order])).toEqual([['10', 'Arrival', 2, 0], ['11', 'Ben Returns', 10, 1]]);
    expect(chapters[0].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'm', source: 'pov', count: 6, line: 3 }),
      jasmine.objectContaining({ kind: 'character', id: 'b', source: 'link', count: 2, line: 9 }),
    ]);
    expect(chapters[1].mentions).toEqual([
      jasmine.objectContaining({ kind: 'character', id: 'b', source: 'name', count: 1, line: 10 }),
    ]);
  });

  it('matches whole Unicode words, longest names, short-name fallback, Houses, and excludes titles/common words', () => {
    const unicode = detectChapterMentions('b1', "## 10 - Día\nJosé's café; (José) and José. josé, éJosé, José2, JoséMaría.\n", [character('j', 'José')], noLinks);
    expect(unicode[0].mentions).toEqual([jasmine.objectContaining({ id: 'j', source: 'name', count: 3, line: 1 })]);

    const longest = detectChapterMentions('b1', '## 10 - Day\nMara Vell, Mara Stone and Mara Vellón.\n', [
      character('v', 'Mara Vell'), character('s', 'Mara Stone'), character('o', 'Mara Vellón', { books: ['b1'] }),
    ], noLinks);
    expect(longest[0].mentions.map(m => [m.id, m.count])).toEqual([['v', 1], ['s', 1], ['o', 1]]);
    expect(longest[0].ambiguous).toEqual([]);

    expect(detectChapterMentions('b1', '## 10 - Day\nMara Velluto sings.\n', [character('v', 'Mara Vell')], noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ id: 'v', source: 'short-name', count: 1 })]);

    const titled = detectChapterMentions('b1', '## 10 - Day\nCapitán Orrin left. Capitán, wait! Madre knows.\n', [
      character('o', 'Capitán Orrin'), character('g', 'Madre Quill'),
    ], noLinks);
    expect(titled[0].mentions).toEqual([jasmine.objectContaining({ id: 'o', source: 'name', count: 1 })]);

    const common = detectChapterMentions('b1', '## 10 - Day\nMara walks. Rose blooms. The Grey Pilot and Will Keeper wait.\n', [
      character('m', 'Mara Vell'), character('r', 'Rose'), character('w', 'Will Keeper'), character('t', 'The Grey Pilot'),
    ], noLinks);
    expect(common[0].mentions.map(m => [m.id, m.source])).toEqual([['m', 'short-name'], ['t', 'name'], ['w', 'name']]);

    const houses = detectChapterMentions('b1', '## 10 - Day\nHouse Vell and Casa Vell meet Vell; Mara Vell watches.\n', [
      house('h', 'House Vell'), house('c', 'Casa Vell'), character('m', 'Mara Vell'),
    ], noLinks);
    expect(houses[0].mentions.map(m => [m.kind, m.id])).toEqual([['house', 'h'], ['house', 'c'], ['character', 'm']]);
  });

  it('disambiguates shared short names, full names, and aliases by book or chapter, else reports ambiguous', () => {
    const byBookRecords = [character('v', 'Mara Vell', { books: ['b1'] }), character('s', 'Mara Stone', { books: ['b2'] })];
    expect(detectChapterMentions('b1', '## 10 - Day\nMara Vell appears.\nMara walks.\n', byBookRecords, noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ id: 'v', source: 'name', count: 2 })]);
    expect(detectChapterMentions('b2', '## 10 - Day\nMara walks.\n', byBookRecords, noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ id: 's', source: 'short-name', count: 1 })]);

    const pair = [character('v', 'Mara Vell'), character('s', 'Mara Stone')];
    expect(detectChapterMentions('b3', '## 10 - Day\nMara Stone speaks. Mara listens.\n', pair, noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ id: 's', source: 'name', count: 2 })]);
    expect(detectChapterMentions('b3', '## 10 - Day\nMara walks. Mara smiles.\n', pair, noLinks)[0].ambiguous)
      .toEqual([{ text: 'Mara', line: 1, count: 2, candidates: [{ kind: 'character', id: 'v' }, { kind: 'character', id: 's' }] }]);

    expect(detectChapterMentions('b1', '## 10 - Day\nTwin arrives.\n', [character('a', 'Twin', { books: ['b1'] }), location('b', 'Twin', { books: ['b2'] })], noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ kind: 'character', id: 'a' })]);
    expect(detectChapterMentions('b1', '## 10 - Day\nBeto Vell greets Vell.\n', [character('a', 'Ana Vell', { aliases: ['Vell'] }), character('b', 'Beto Vell', { aliases: ['Vell'] })], noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ id: 'b', count: 2 })]);
    expect(detectChapterMentions('b1', '## 10 - Day\nTwin arrives.\n', [character('a', 'Twin'), location('b', 'Twin')], noLinks)[0].ambiguous)
      .toEqual([{ text: 'Twin', line: 1, count: 1, candidates: [{ kind: 'character', id: 'a' }, { kind: 'location', id: 'b' }] }]);
  });

  it('skips code, comments, URLs, and embeds while reading markers and list items', () => {
    const plan = [
      '## 10 - Day', 'Ben waits.', '```md', 'Ben in code', '```', '`Ben` inline',
      '<!-- Ben -->', '<!--\nBen multiline\n-->', 'https://example.com/Ben ![Ben](img/ben.png) ![[Ben]]',
      '- TODO Ben', '- Lugar: Ben', '- Información oculta', '  - Ben list',
    ].join('\n');
    expect(detectChapterMentions('b1', plan, [character('b', 'Ben')], noLinks)[0].mentions)
      .toEqual([jasmine.objectContaining({ kind: 'character', id: 'b', source: 'name', count: 4, line: 1 })]);
  });
});
