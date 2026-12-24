import {
  BacklinkSourceDoc, buildBacklinkIndex, collectionsFrom,
  excludedCountFor, groupBacklinks, snippetFor, targetRefersToName,
} from './backlinks.utils';
import { extractWikiLinks } from './wiki-links.utils';

const collections = collectionsFrom({
  characters: [{ id: 'c-mara', name: 'Mara Vell', relativePath: 'mara-vell.md' }],
  locations: [{ id: 'l-port', name: 'Port Saltmere', relativePath: '_port-saltmere.md' }],
  houses: [{ id: 'h-vell', name: 'House Vell', relativePath: 'vell/vell.md' }],
});
const doc = (partial: Partial<BacklinkSourceDoc> & { content: string }): BacklinkSourceDoc => ({
  sourceType: 'character', sourceId: 'src', sourceName: 'Source', href: '#/character/src', ...partial,
});

describe('backlinks.utils', () => {
  it('extracts wiki links with offsets and skips embeds, escapes, code, and link labels', () => {
    const content = 'Meet [[Mara Vell]] and [[House Vell|the House]].';
    const spans = extractWikiLinks(content);
    expect(spans.map(s => [s.target, s.label])).toEqual([['Mara Vell', 'Mara Vell'], ['House Vell', 'the House']]);
    expect(content.slice(spans[0].start, spans[0].end)).toBe('[[Mara Vell]]');
    expect(extractWikiLinks('![[A]] `[[B]]`\n```\n[[C]]\n```\n\\[[D]] [ [[E]] ](https://x.y) [[Real]]').map(s => s.target))
      .toEqual(['Real']);
  });

  it('builds backlink indexes across types, custom folders, exclusions, snippets, and groups', () => {
    const index = buildBacklinkIndex([
      doc({ content: '[[Mara Vell]] sailed from [[Port Saltmere]] under [[House Vell]] past [[Ghost]].', sourceName: 'A' }),
      doc({ content: '[[Mara Vell]] again.', sourceName: 'B' }),
    ], collections);
    expect(index.byTargetId['c-mara'].map(b => b.sourceName)).toEqual(['A', 'B']);
    expect(index.byTargetId['c-mara'][0].snippet).toContain('[Mara Vell]');
    expect(index.byTargetId['l-port'].length).toBe(1);
    expect(index.byTargetId['h-vell'].length).toBe(1);
    expect(index.excluded.map(e => e.state)).toEqual(['missing']);

    const custom = collectionsFrom({
      characters: [], locations: [], houses: [{ id: 'h-vell', name: 'House Vell', relativePath: 'vell/vell.md' }],
      housesFolder: 'noble-houses',
    });
    expect(buildBacklinkIndex([doc({ content: 'Under [[noble-houses/vell/vell]].' })], custom).byTargetId['h-vell'].length).toBe(1);

    const long = 'word '.repeat(40) + '[[Mara Vell]]' + ' tail'.repeat(40);
    const ellipsized = snippetFor(long, extractWikiLinks(long)[0]);
    expect(ellipsized.startsWith('…') && ellipsized.endsWith('…')).toBeTrue();

    const groups = groupBacklinks([
      { sourceType: 'house', sourceId: 'h', sourceName: 'House', href: '#/house/h', snippet: 'x' },
      { sourceType: 'character', sourceId: 'c', sourceName: 'Char', href: '#/character/c', snippet: 'y' },
    ]);
    expect(groups.map(g => [g.key, g.label])).toEqual([['character', 'Characters'], ['house', 'Houses']]);
  });

  it('tracks ambiguous/excluded counts and matches target names vs paths', () => {
    const ambiguous = collectionsFrom({
      characters: [{ id: 's1', name: 'Smith', relativePath: 'a.md' }, { id: 's2', name: 'Smith', relativePath: 'b.md' }],
      locations: [], houses: [],
    });
    const index = buildBacklinkIndex([doc({ content: '[[Smith]] saw [[Ghost]].' })], ambiguous);
    expect(index.excluded.map(e => e.state)).toEqual(['ambiguous', 'missing']);
    expect(excludedCountFor(index, 'Smith', ['Smithe'])).toBe(1);
    expect(excludedCountFor(index, 'Ghost')).toBe(1);
    expect(excludedCountFor(index, 'Unrelated')).toBe(0);

    expect(targetRefersToName('mara vell', 'Mara Vell')).toBeTrue();
    expect(targetRefersToName('the keeper', 'Mara Vell', ['The Keeper'])).toBeTrue();
    expect(targetRefersToName('mara-vell.md', 'Mara Vell')).toBeFalse();
  });

  it('attributes heading/block backlinks, ignores local anchors, and distinguishes # inside names', () => {
    const empty = collectionsFrom({ characters: [], locations: [], houses: [] });
    for (const fragment of ['History', '^block']) {
      for (const label of ['', '|the keeper']) {
        const target = `Mara Vell#${fragment}`;
        const ok = buildBacklinkIndex([doc({ content: `Meet [[${target}${label}]] today.` })], collections);
        expect(ok.byTargetId['c-mara']?.map(b => b.snippet)).toEqual([`Meet [${label ? 'the keeper' : target}] today.`]);
        const miss = buildBacklinkIndex([doc({ content: `[[${target}${label}]] [[The Keeper#${fragment}${label}]] [[#${fragment}]]` })], empty);
        expect(excludedCountFor(miss, 'Mara Vell', ['The Keeper'])).toBe(2);
      }
    }
    const local = buildBacklinkIndex([doc({ content: '[[#Mara Vell]] [[#^block]]' })], collections);
    expect(local.byTargetId).toEqual({});
    expect(excludedCountFor(local, 'Mara Vell')).toBe(0);

    const unit7 = { id: 'unit-7', name: 'Unit #7', relativePath: 'unit-7/unit-7.md' };
    const unit = { id: 'unit', name: 'Unit', relativePath: 'unit/unit.md' };
    const withChars = (characters: any[]) => collectionsFrom({ characters, locations: [], houses: [] });
    const both = buildBacklinkIndex([doc({ content: 'Repaired [[Unit #7]] and [[Unit#Origins]].' })], withChars([unit, unit7]));
    expect(both.byTargetId['unit-7']?.map(b => b.snippet)).toEqual(['Repaired [Unit #7] and [[Unit#Origins]].']);
    expect(both.byTargetId['unit']?.length).toBe(1);

    const dup7 = buildBacklinkIndex([doc({ content: '[[Unit #7]] [[Unit #7#Origins]]' })], withChars([unit, unit7, { ...unit7, id: 'u7b', relativePath: 'b.md' }]));
    expect(excludedCountFor(dup7, 'Unit #7')).toBe(2);
    expect(excludedCountFor(dup7, 'Unit')).toBe(0);

    const dupU = buildBacklinkIndex([doc({ content: '[[Unit#Origins]]' })], withChars([unit, { ...unit, id: 'ub', relativePath: 'b.md' }, unit7]));
    expect(excludedCountFor(dupU, 'Unit')).toBe(1);
    expect(excludedCountFor(dupU, 'Unit #7')).toBe(0);
  });
});
