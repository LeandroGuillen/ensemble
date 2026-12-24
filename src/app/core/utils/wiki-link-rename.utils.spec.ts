import { buildWikiLinkTargets, WikiLinkCollection } from './wiki-links.utils';
import { collectionsAfterRename, countRetargetedLinks, findRenameConflicts, RetargetCount, rewriteRenamedLinks } from './wiki-link-rename.utils';

describe('wiki-link-rename.utils', () => {
  it('rewrites name, path, and dropped-alias links while keeping intact aliases, protected markdown, and colliding owners', () => {
    const before = buildWikiLinkTargets([{ folder: 'characters', route: 'character', singular: 'Character', targets: [
      { id: 'dess', name: 'Dess', relativePath: 'dess/dess.md', aliases: ['Witch'] },
      { id: 'other', name: 'Other', relativePath: 'other/other.md' },
    ] }]);
    expect(rewriteRenamedLinks('[[Dess]] [[characters/dess/dess.md#Past|the witch]] [[Other]]', before, before, 'dess', 'character', 'Dessir'))
      .toEqual({ content: '[[Dessir]] [[Dessir#Past|the witch]] [[Other]]', count: 2 });

    const afterDropped = buildWikiLinkTargets([{ folder: 'characters', route: 'character', singular: 'Character', targets: [
      { id: 'dess', name: 'Dessir', relativePath: 'dessir/dessir.md' },
    ] }]);
    expect(rewriteRenamedLinks('[[Witch|old]]', before, afterDropped, 'dess', 'character', 'Dessir'))
      .toEqual({ content: '[[Dessir|old]]', count: 1 });

    const protectedSrc = '`[[Dess]]` ![[Dess]] \\[[Dess]]\n```\n[[Dess]]\n```\n[[Other]]';
    expect(rewriteRenamedLinks(protectedSrc, before, before, 'dess', 'character', 'New').content).toBe(protectedSrc);
    expect(rewriteRenamedLinks('[[Dess]]', before, before, 'dess', 'house', 'New').count).toBe(0);

    const colliding = buildWikiLinkTargets([{ folder: 'characters', route: 'character', singular: 'Character', targets: [
      { id: 'a', name: 'Ilse', relativePath: 'ilse/ilse.md' },
      { id: 'b', name: 'Other', relativePath: 'other/other.md', aliases: ['Ilse', 'ilse/ilse'] },
    ] }]);
    const src = '[[Ilse|friend]] [[ilse/ilse#History]]';
    expect(rewriteRenamedLinks(src, colliding, colliding, 'a', 'character', 'New Ilse')).toEqual({ content: '[[New Ilse|friend]] [[New Ilse#History]]', count: 2 });
    expect(rewriteRenamedLinks(src, colliding, colliding, 'b', 'character', 'New Other')).toEqual({ content: src, count: 0 });

    for (const [folder, route, singular] of [['characters', 'character', 'Character'], ['locations', 'location', 'Location'], ['houses', 'house', 'House']] as const) {
      const mk = (name: string) => buildWikiLinkTargets([{ folder, route, singular, targets: [{ id: 'x', name, relativePath: 'x.md', aliases: ['Nick'] }] }]);
      expect(rewriteRenamedLinks('[[Nick]] [[Nick|her]] [[Old]] [[Nick#Past]]', mk('Old'), mk('New'), 'x', route, 'New'))
        .toEqual({ content: '[[Nick]] [[Nick|her]] [[New]] [[Nick#Past]]', count: 1 });
    }
  });

  it('finds cross-collection rename conflicts and counts retargeted vs lost links', () => {
    const collections: WikiLinkCollection[] = [
      { folder: 'characters', route: 'character', singular: 'Character', targets: [
        { id: 'mara', name: 'Mara Vell', relativePath: 'mara/mara.md', aliases: ['The Lamplighter'] },
        { id: 'oren', name: 'Oren Vell', relativePath: 'oren/oren.md', aliases: ['Old Oren'] },
      ] },
      { folder: 'locations', route: 'location', singular: 'Location', targets: [{ id: 'harbor', name: 'Grey Harbor', relativePath: '_harbor.md', aliases: ['The Docks'] }] },
      { folder: 'characters', route: 'character-draft', singular: 'Draft', secondary: true, targets: [{ id: 'heir', name: 'The Heir', relativePath: '@drafts/h/h.md' }] },
    ];
    expect(findRenameConflicts(collections, 'character', 'oren', ' the lamplighter '))
      .toEqual([{ id: 'mara', name: 'Mara Vell', route: 'character', singular: 'Character', via: 'alias' }]);
    expect(findRenameConflicts(collections, 'character', 'oren', 'Grey Harbor'))
      .toEqual([{ id: 'harbor', name: 'Grey Harbor', route: 'location', singular: 'Location', via: 'name' }]);
    expect(findRenameConflicts(collections, 'location', 'harbor', 'The Heir').map(c => c.route)).toEqual(['character-draft']);
    expect(findRenameConflicts(collections, 'character', 'oren', 'Old Oren')).toEqual([]);

    const before = buildWikiLinkTargets(collections);
    const retargeted = new Map<string, RetargetCount>();
    countRetargetedLinks('[[The Lamplighter]] [[The Lamplighter#Past|x]] [[Mara Vell]] `[[The Lamplighter]]`', before,
      buildWikiLinkTargets(collectionsAfterRename(collections, 'character', 'oren', 'The Lamplighter')),
      findRenameConflicts(collections, 'character', 'oren', 'The Lamplighter'), 'oren', 'character', retargeted);
    expect(retargeted.get('character:mara')).toEqual({ retarget: 2, lost: 0 });

    const lost = new Map<string, RetargetCount>();
    countRetargetedLinks('[[Mara Vell]] [[The Lamplighter]]', before,
      buildWikiLinkTargets(collectionsAfterRename(collections, 'character', 'oren', 'Mara Vell')),
      findRenameConflicts(collections, 'character', 'oren', 'Mara Vell'), 'oren', 'character', lost);
    expect(lost.get('character:mara')).toEqual({ retarget: 0, lost: 1 });
  });
});
