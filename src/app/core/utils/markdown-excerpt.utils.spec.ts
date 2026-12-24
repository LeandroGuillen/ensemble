import { markdownExcerpt, wikiLinksAsText } from './markdown-excerpt.utils';
import { WikiLinkCollection, buildWikiLinkTargets } from './wiki-links.utils';

const collections: WikiLinkCollection[] = [{
  folder: 'characters', route: 'character', singular: 'Character',
  targets: [
    { id: 'c', name: 'C#', relativePath: 'c/c.md' },
    { id: 'u', name: 'Unit#7', relativePath: 'unit-7/unit-7.md' },
    { id: 'm', name: 'Mara', relativePath: 'mara/mara.md' },
  ],
}];
const recordName = buildWikiLinkTargets(collections).recordName;

describe('markdown-excerpt.utils', () => {
  it('renders excerpts stripping markdown/embeds, preserving escapes and # names, and truncating at word boundaries', () => {
    expect(markdownExcerpt('Uses [[C#]] with [[Unit#7#Origins]] and [[mara-vell|Mara]].', 160, recordName)).toBe('Uses C# with Unit#7 and Mara.');
    expect(markdownExcerpt('Uses [[C#]] and [[Unit #7#Origins]] and [[Mara#^b1]].')).toBe('Uses C# and Unit #7 and Mara.');
    expect(markdownExcerpt('not \\[[Mara]] but \\\\[[Mara]]')).toBe('not \\[[Mara]] but \\\\Mara');
    expect(markdownExcerpt('# Title\n\n- **Bold** and _soft_ [link](http://x.y)\n> quoted')).toBe('Title Bold and soft link quoted');
    expect(markdownExcerpt('Before ![[img/a.png]] after ![alt](b.png)')).toBe('Before after');
    expect(markdownExcerpt('one two three four five six seven', 20)).toBe('one two three four…');
    expect(markdownExcerpt(undefined)).toBe('');
  });

  it('converts wiki links to text while keeping newlines, embeds, escapes, and # resolution', () => {
    expect(wikiLinksAsText('[[C#]] / [[Unit#7]] [[C##Intro]] [[Mara#^b1]]', recordName)).toBe('C# / Unit#7 C# Mara');
    expect(wikiLinksAsText('[[C#]] [[Unit#7]] [[Unit #7]]')).toBe('C# Unit Unit #7');
    expect(wikiLinksAsText('[[Mara Vell]] finds\n[[lc/_harbor|the harbor]] ![[img.png]]')).toBe('Mara Vell finds\nthe harbor ![[img.png]]');
    expect(wikiLinksAsText('not \\[[Literal]] but [[Mara]]\n\\[[Unit #7|Seven]]')).toBe('not \\[[Literal]] but Mara\n\\[[Unit #7|Seven]]');
  });
});
