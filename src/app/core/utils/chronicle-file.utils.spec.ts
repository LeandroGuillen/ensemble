import {
  ChronicleEntryDraft, formatChronicleEntry, insertChronicleEntry,
  parseChronicle, removeChronicleEntry, replaceChronicleEntry,
} from './chronicle-file.utils';
import { DEFAULT_CALENDAR } from './world-date.utils';

const CAL = DEFAULT_CALENDAR;
const TEXT = [
  '---', 'title: Lantern Coast', '---',
  '# The Charter Years', 'Salt for passage.', '',
  '## 240 · The Salt Charter is sealed', 'Where: [[Port Saltmere]]', '', 'Every ship pays in salt.', '',
  '# The Dark Harbor', 'From: 322', '',
  '## 322-03 · The blackout', 'Where: [[Vellhaven Lighthouse]]', 'With: [[Mara Vell]], [[Saffi Reed|Saffi]]', 'Book: lc1', '', 'Vellhaven goes dark.', '',
  '## c. 1 - The First Keeper', 'Kind: legend', '',
  "## The Grey Pilot's crossing", '',
].join('\n');

describe('chronicle-file.utils', () => {
  it('parses eras, entries, properties, invalid/undated dates, hand-written syntax, and formats entries', () => {
    const parsed = parseChronicle(TEXT, CAL);
    expect(parsed.frontmatter['title']).toBe('Lantern Coast');
    expect(parsed.eras.map(e => [e.title, e.description, e.from])).toEqual([
      ['The Charter Years', 'Salt for passage.', null],
      ['The Dark Harbor', '', { start: { year: 322 }, end: null }],
    ]);
    expect(parsed.entries[0]).toEqual(jasmine.objectContaining({ title: 'The Salt Charter is sealed', where: ['Port Saltmere'], body: 'Every ship pays in salt.', eraIndex: 0 }));
    expect(parsed.entries[1]).toEqual(jasmine.objectContaining({ dateText: '322-03', with: ['Mara Vell', 'Saffi Reed'], books: ['lc1'], eraIndex: 1, line: 14, endLine: 21 }));
    expect(parsed.entries[2]).toEqual(jasmine.objectContaining({ kind: 'legend', date: { start: { year: 1, approx: true }, end: null } }));
    expect(parsed.entries[3]).toEqual(jasmine.objectContaining({ title: "The Grey Pilot's crossing", date: null, dateInvalid: false }));

    expect(parseChronicle('## 322-14 · Bad month\n', CAL).entries[0]).toEqual(jasmine.objectContaining({ date: null, dateInvalid: true }));

    const hand = parseChronicle('# Dark Harbor #\n\nFrom: 322\n\n## 322 · Blackout ##\n\nWhere: [[LH]]\nBooks: lc1, lc2\nType: myth\n\n### After\n```md\n# Ex\n```', CAL);
    expect(hand.eras[0].title).toBe('Dark Harbor');
    expect(hand.entries[0]).toEqual(jasmine.objectContaining({ title: 'Blackout', books: ['lc1', 'lc2'], kind: 'legend', body: '### After\n```md\n# Ex\n```' }));

    expect(formatChronicleEntry({ date: { start: { year: 330, month: 3, day: 3 }, end: null }, title: 'Wren', kind: 'event', where: ['LH'], with: ['A', 'B'], books: ['lc2'], body: 'Dry.' }))
      .toBe('## 330-03-03 · Wren\nWhere: [[LH]]\nWith: [[A]], [[B]]\nBook: lc2\n\nDry.\n');
    expect(formatChronicleEntry({ date: null, title: 'Myth', kind: 'legend', where: [], with: [], books: [], body: '' }))
      .toBe('## ? · Myth\nKind: legend\n');
  });

  it('round-trips tricky note bodies and # titles idempotently on insert and replace', () => {
    const bodies = [
      '# H1\n## H2\n###### H6',
      'With: log lost\nWhere: docks\nBooks: none\nKind: old\nType: x\nFrom: y',
      '  wItH: [[Stranger]]\n\n## Aftermath',
      '\\## Escaped\nWith\\: escaped\n\\\\# Escaped',
      '```markdown\n# Era\n## Entry\nWith: [[Ex]]\n```\n\n## Aftermath',
    ];
    for (const body of bodies) {
      for (const action of ['insert', 'replace'] as const) {
        const draft: ChronicleEntryDraft = { date: { start: { year: 322, month: 3 }, end: null }, title: 'Notes', kind: 'legend', where: ['LH'], with: ['Mara'], books: ['lc1'], body };
        const res = action === 'insert' ? insertChronicleEntry(TEXT, draft, CAL) : replaceChronicleEntry(TEXT, 14, draft, CAL);
        const saved = parseChronicle(res.text, CAL).entries.find(e => e.line === res.line)!;
        expect(saved).withContext(`${action}:${body}`).toEqual(jasmine.objectContaining(draft));
        expect(replaceChronicleEntry(res.text, saved.line, saved, CAL).text).toBe(res.text);
      }
    }

    for (const title of ['C#', 'Wren ##', String.raw`Learning C\#`]) {
      for (const date of [null, { start: { year: 322 }, end: null }]) {
        const added = insertChronicleEntry(TEXT, { date, title, kind: 'event', where: [], with: [], books: [], body: '' }, CAL);
        const saved = parseChronicle(added.text, CAL).entries.find(e => e.line === added.line)!;
        expect(saved.title).toBe(title);
        expect(replaceChronicleEntry(added.text, saved.line, saved, CAL).text).toBe(added.text);
      }
    }
  });

  it('inserts in date order (with or without eras), replaces/moves entries, and removes entries', () => {
    const base: ChronicleEntryDraft = { date: { start: { year: 300 }, end: null }, title: 'Mara born', kind: 'event', where: [], with: [], books: [], body: '' };
    const inserted = insertChronicleEntry(TEXT, base, CAL);
    expect(parseChronicle(inserted.text, CAL).entries.map(e => e.title))
      .toEqual(['The Salt Charter is sealed', 'Mara born', 'The blackout', 'The First Keeper', "The Grey Pilot's crossing"]);

    const era1 = insertChronicleEntry(TEXT, { ...base, date: { start: { year: 322, month: 2 }, end: null }, title: 'Gales' }, CAL);
    expect(parseChronicle(era1.text, CAL).entries.filter(e => e.eraIndex === 1)[0].title).toBe('Gales');

    const first = insertChronicleEntry('', { ...base, date: { start: { year: 5 }, end: null }, title: 'First' }, CAL);
    expect(first.text).toBe('\n## 5 · First\n');
    const second = insertChronicleEntry(first.text, { ...base, date: { start: { year: 2 }, end: null }, title: 'Zeroth' }, CAL);
    expect(parseChronicle(second.text, CAL).entries.map(e => e.title)).toEqual(['Zeroth', 'First']);

    const replaced = replaceChronicleEntry(TEXT, 14, { ...base, date: { start: { year: 322, month: 3 }, end: null }, title: 'Great blackout', with: ['Mara'], body: 'Dark.' }, CAL);
    expect(replaced.text).toContain('## 322-03 · Great blackout\nWith: [[Mara]]\n\nDark.\n\n## c. 1 - The First Keeper');

    const moved = replaceChronicleEntry(TEXT, 14, { ...base, date: { start: { year: 241 }, end: null }, title: 'The blackout' }, CAL);
    expect(parseChronicle(moved.text, CAL).entries.find(e => e.title === 'The blackout')!.eraIndex).toBe(0);

    const removed = removeChronicleEntry(TEXT, 6, CAL);
    expect(removed).not.toContain('Salt Charter');
    expect(parseChronicle(removed, CAL).eras[0].description).toBe('Salt for passage.');
  });
});
