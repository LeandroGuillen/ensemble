import { Character } from '../interfaces/character.interface';
import {
  addChildFromProgenitor,
  addLink,
  addTier,
  autoOrderNodes,
  computeHierarchyLayout,
  defaultHierarchyMembership,
  emptyHierarchyCollection,
  emptyHierarchyData,
  excludeHierarchyCharacter,
  getLineageHighlight,
  HIERARCHY_CARD_HEIGHT,
  HIERARCHY_CARD_WIDTH,
  HierarchyCollection,
  HierarchyData,
  hierarchyMembership,
  includeHierarchyCharacter,
  isHierarchyMember,
  moveNode,
  parseHierarchies,
  placeNode,
  removeLink,
  removeNode,
  removeTier,
  reorderTier,
  resolveNodeColor,
  serializeHierarchies,
  setHierarchyMembership,
  uniqueHierarchyCopyName,
  uniqueHierarchyId,
  updateLink,
  updateNode,
  updateTier,
} from './hierarchy.utils';

function character(id: string, fields: Partial<Character> = {}): Character {
  return {
    id, name: id, category: '', tags: [], books: [], prompts: [], content: '',
    created: new Date(0), modified: new Date(0), relativePath: '', filePath: '',
    ...fields,
  };
}

function tierOrder(hierarchy: HierarchyData, tierId: string): [string, number][] {
  return hierarchy.nodes.filter(node => node.tierId === tierId)
    .sort((a, b) => a.order - b.order)
    .map(node => [node.characterId, node.order]);
}

describe('hierarchy.utils', () => {
  describe('file format', () => {
    it('provides independent defaults and accepts empty collections', () => {
      const data = emptyHierarchyData();
      expect(data.tiers).toEqual([
        { id: 'tier-1', name: 'Tier 1' },
        { id: 'tier-2', name: 'Tier 2' },
        { id: 'tier-3', name: 'Tier 3' },
      ]);
      data.tiers.pop();
      expect(emptyHierarchyData().tiers.length).toBe(3);
      expect(emptyHierarchyData(false)).toEqual({ tiers: [], nodes: [], links: [], notes: '' });
      expect(parseHierarchies('  \n')).toEqual({ collection: emptyHierarchyCollection() });
      expect(parseHierarchies(serializeHierarchies(emptyHierarchyCollection()))).toEqual({
        collection: emptyHierarchyCollection(),
      });
    });

    it('round-trips multiple hierarchies, with first notes in Markdown and later notes in YAML', () => {
      const collection: HierarchyCollection = { hierarchies: [
        { id: 'council', name: 'Council', hierarchy: {
          membership: { ...defaultHierarchyMembership(), tags: ['ceos'], exclude: ['out'] },
          tiers: [{ id: 'lead', name: 'Leadership', color: '#789abc' }],
          nodes: [
            { characterId: 'founder', tierId: 'lead', order: 0, role: 'Chair', color: '#abc' },
            { characterId: 'deleted', tierId: 'lead', order: 1 },
          ],
          links: [{ id: 'leadership', from: 'founder', to: 'deleted', kind: 'lateral', label: 'Co-chairs', color: '#fff' }],
          notes: '# Council notes\n\nThe next meeting is on Tuesday.',
        } },
        { id: 'guild', name: 'Guild', hierarchy: { ...emptyHierarchyData(), notes: 'Guild notes.\n\n- Item' } },
        { id: 'court', name: 'Court', hierarchy: emptyHierarchyData(false) },
      ] };
      const text = serializeHierarchies(collection, new Map([['founder', 'Nadia Torres']]));
      expect(text).toContain('version: 1');
      expect(text).toContain('character: founder\n        name: Nadia Torres\n        tier: lead\n        order: 0');
      expect(text).toContain('character: deleted\n        tier: lead\n        order: 1');
      expect(text).not.toContain('characterId:');
      expect(text).not.toContain('tierId:');
      expect(text.endsWith('\n---\n\n# Council notes\n\nThe next meeting is on Tuesday.\n')).toBeTrue();
      expect(parseHierarchies(text)).toEqual({ collection });
    });

    it('normalizes malformed optional fields, preserves missing character IDs, and generates stable link IDs', () => {
      const text = `---
hierarchies:
  - id:  lineage
    name: Lineage
    notes: This comes from the body instead.
    membership:
      collections: [" lore ", unknown, lore]
      tags: [ceos, " ceos ", null]
      categories: nope
      books: [one]
      include: [missing, deleted, missing]
      exclude: [deleted, deleted]
    tiers:
      - { id: upper, name: " ", color: " #AbC " }
      - { id: upper, name: Ignored }
      - { id: lower, name: Lower, color: red }
      - { name: Missing ID }
    nodes:
      - { characterId: missing, tierId: absent, order: "2", role: " Chair ", color: "#00abCD" }
      - { character: deleted, tier: lower, order: invalid, role: 25, color: "#1234" }
      - { character: missing, tier: lower }
      - { character: no-tier }
      - { tier: lower }
    links:
      - { from: missing, to: deleted, kind: hierarchy, label: " Leads ", color: "#abc" }
      - { id: repeat, from: missing, to: deleted, kind: hierarchy }
      - { id: hierarchy-missing-deleted, from: missing, to: deleted, kind: lateral }
      - { id: hierarchy-missing-deleted, from: deleted, to: missing, kind: lateral }
      - { from: missing, to: missing, kind: hierarchy }
      - { from: missing, to: deleted, kind: invalid }
      - { from: missing, kind: hierarchy }
  - { id: no-tiers, name: Unplaced, nodes: [{ character: retained, tier: original }] }
---

Body notes.
`;
      const result = parseHierarchies(text);
      expect(result.error).toBeUndefined();
      const [lineage, unplaced] = result.collection.hierarchies.map(entry => entry.hierarchy);
      expect(lineage.notes).toBe('Body notes.');
      expect(lineage.membership).toEqual({
        collections: ['lore'], tags: ['ceos'], categories: [], books: ['one'],
        include: ['missing'], exclude: ['deleted'],
      });
      expect(lineage.tiers).toEqual([
        { id: 'upper', name: 'upper', color: '#AbC' },
        { id: 'lower', name: 'Lower' },
      ]);
      expect(lineage.nodes).toEqual([
        { characterId: 'missing', tierId: 'upper', order: 2, role: 'Chair', color: '#00abCD' },
        { characterId: 'deleted', tierId: 'lower', order: 0 },
        { characterId: 'no-tier', tierId: 'upper', order: 1 },
      ]);
      expect(lineage.links).toEqual([
        { id: 'hierarchy-missing-deleted-2', from: 'missing', to: 'deleted', kind: 'hierarchy', label: 'Leads', color: '#abc' },
        { id: 'hierarchy-missing-deleted', from: 'missing', to: 'deleted', kind: 'lateral' },
        { id: 'lateral-deleted-missing', from: 'deleted', to: 'missing', kind: 'lateral' },
      ]);
      expect(unplaced).toEqual({ tiers: [], nodes: [{ characterId: 'retained', tierId: 'original', order: 0 }], links: [], notes: '' });
      expect(parseHierarchies(serializeHierarchies(result.collection))).toEqual(result);
    });

    it('returns an error for invalid YAML, unsupported versions, and missing hierarchy arrays', () => {
      for (const text of [
        '---\nhierarchies: [\n---',
        '---\nversion: 1\nhierarchies: []',
        '---\nversion: 2\nhierarchies: []\n---',
        '---\nversion: 0\nhierarchies: []\n---',
        '---\nversion: "1"\nhierarchies: []\n---',
        '---\nversion: null\nhierarchies: []\n---',
        '---\nversion: 1\n---',
        '---\nhierarchies: {}\n---',
        'Unrecognized content',
      ]) {
        const result = parseHierarchies(text);
        expect(result.error).withContext(text).toBeTruthy();
        expect(result.collection).toEqual(emptyHierarchyCollection());
      }
    });

    it('returns an error for invalid or duplicate hierarchy identities', () => {
      for (const entries of [
        '  - { id: same, name: One }\n  - { id: same, name: Two }',
        '  - { id: id1, name: One }\n  - { id: id2, name: " one " }',
        '  - { id: " ", name: One }',
        '  - { id: id1, name: " " }',
        '  - { id: id1 }',
        '  - []',
      ]) {
        const result = parseHierarchies(`---\nversion: 1\nhierarchies:\n${entries}\n---`);
        expect(result.error).withContext(entries).toBeTruthy();
        expect(result.collection).toEqual(emptyHierarchyCollection());
      }
    });

    it('generates ASCII IDs and unique copy names using numeric suffixes', () => {
      expect(uniqueHierarchyId('Círculo Norte', new Set(['circulo-norte', 'circulo-norte-2']))).toBe('circulo-norte-3');
      expect(uniqueHierarchyId('🎭', ['hierarchy'])).toBe('hierarchy-2');
      expect(uniqueHierarchyCopyName('Council', [])).toBe('Council (copy)');
      expect(uniqueHierarchyCopyName('Council', ['council (COPY)', 'Council (copy 2)'])).toBe('Council (copy 3)');
    });
  });

  describe('membership', () => {
    it('uses placed nodes for implicit membership and always excludes drafts', () => {
      const hierarchy = placeNode(emptyHierarchyData(), 'placed', 'tier-1');
      expect(hierarchyMembership(hierarchy)).toEqual(defaultHierarchyMembership());
      expect(isHierarchyMember(hierarchy, character('placed'))).toBeTrue();
      expect(isHierarchyMember(hierarchy, character('unplaced'))).toBeFalse();
      expect(isHierarchyMember(hierarchy, character('placed', { draft: true }))).toBeFalse();
    });

    it('preserves placed-only membership for other characters when adding the first override', () => {
      const hierarchy = placeNode(emptyHierarchyData(), 'placed', 'tier-1');
      const included = includeHierarchyCharacter(hierarchy, 'extra');
      expect(isHierarchyMember(included, character('placed'))).toBeTrue();
      expect(isHierarchyMember(included, character('extra'))).toBeTrue();
      expect(isHierarchyMember(included, character('unrelated'))).toBeFalse();
      const excluded = excludeHierarchyCharacter(hierarchy, 'unrelated');
      expect(isHierarchyMember(excluded, character('placed'))).toBeTrue();
      expect(isHierarchyMember(excluded, character('extra'))).toBeFalse();
    });

    it('combines collection, tag ID, category and book rules', () => {
      const hierarchy = setHierarchyMembership(emptyHierarchyData(), {
        ...defaultHierarchyMembership(),
        collections: ['lore'], tags: ['ceos', 'chairs'], categories: ['leader'], books: ['book2', 'book3'],
      });
      const matching = character('a', { lore: true, tags: ['CEOS'], category: 'leader', books: ['book1', 'book2'] });
      expect(isHierarchyMember(hierarchy, matching)).toBeTrue();
      expect(isHierarchyMember(hierarchy, { ...matching, lore: false })).toBeFalse();
      expect(isHierarchyMember(hierarchy, { ...matching, tags: ['chief-executives'] })).toBeFalse();
      expect(isHierarchyMember(hierarchy, { ...matching, category: 'captain' })).toBeFalse();
      expect(isHierarchyMember(hierarchy, { ...matching, books: ['book1'] })).toBeFalse();
    });

    it('applies exclude, include and draft precedence with empty collection rules', () => {
      const hierarchy = setHierarchyMembership(emptyHierarchyData(), {
        ...defaultHierarchyMembership(), collections: [], tags: ['ceos'],
        include: ['forced', 'blocked', 'draft'], exclude: ['blocked'],
      });
      expect(isHierarchyMember(hierarchy, character('forced'))).toBeTrue();
      expect(isHierarchyMember(hierarchy, character('blocked'))).toBeFalse();
      expect(isHierarchyMember(hierarchy, character('draft', { draft: true }))).toBeFalse();
      expect(isHierarchyMember(hierarchy, character('ordinary', { lore: true, tags: ['ceos'] }))).toBeFalse();
    });

    it('normalizes a copy of rules and preserves placed nodes when rules change', () => {
      const hierarchy = placeNode(emptyHierarchyData(), 'person', 'tier-1');
      const changed = setHierarchyMembership(hierarchy, {
        ...defaultHierarchyMembership(), tags: ['ceos', ' ceos ', ''],
        include: ['person', 'another', 'another'], exclude: ['person', 'person'],
      });
      const rules = hierarchyMembership(changed);
      expect(rules.tags).toEqual(['ceos']);
      expect(rules.include).toEqual(['another']);
      expect(rules.exclude).toEqual(['person']);
      rules.tags.push('chair');
      expect(changed.membership?.tags).toEqual(['ceos']);
      expect(changed.nodes).toEqual(hierarchy.nodes);
      expect(isHierarchyMember(changed, character('person'))).toBeFalse();
    });

    it('includes and excludes individual characters, removing connected links on exclusion', () => {
      const initial = setHierarchyMembership(emptyHierarchyData(), {
        ...defaultHierarchyMembership(), collections: [], exclude: ['a'],
      });
      const included = includeHierarchyCharacter(initial, 'a');
      const placed = placeNode(placeNode(included, 'a', 'tier-1'), 'b', 'tier-2');
      const withLink = addLink(placed, { from: 'a', to: 'b', kind: 'hierarchy' }).hierarchy;
      expect(isHierarchyMember(included, character('a'))).toBeTrue();
      expect(included.membership?.exclude).toEqual([]);
      const excluded = excludeHierarchyCharacter(withLink, 'a');
      expect(excluded.membership?.exclude).toEqual(['a']);
      expect(excluded.membership?.include).toEqual([]);
      expect(excluded.nodes.map(node => node.characterId)).toEqual(['b']);
      expect(excluded.links).toEqual([]);
      expect(withLink.links.length).toBe(1);
    });
  });

  describe('graph edits', () => {
    it('adds, renames, recolors and reorders tiers immutably', () => {
      const original = emptyHierarchyData();
      const { hierarchy, tier } = addTier(original, ' Tier 1 ', { afterTierId: 'tier-2', color: '#123' });
      expect(tier).toEqual({ id: 'tier-1-2', name: 'Tier 1', color: '#123' });
      expect(hierarchy.tiers.map(entry => entry.id)).toEqual(['tier-1', 'tier-2', 'tier-1-2', 'tier-3']);
      const renamed = updateTier(hierarchy, tier.id, { name: ' Middle ', color: '' });
      expect(renamed.tiers[2]).toEqual({ id: tier.id, name: 'Middle' });
      const moved = reorderTier(renamed, tier.id, -1);
      expect(moved.tiers[1].id).toBe(tier.id);
      expect(reorderTier(moved, 'tier-1', -1)).toBe(moved);
      expect(original.tiers.length).toBe(3);
      expect(hierarchy.tiers[2].color).toBe('#123');
    });

    it('appends removed-tier nodes to the destination in order, or prunes only their links', () => {
      let hierarchy = placeNode(emptyHierarchyData(), 'a', 'tier-1');
      hierarchy = placeNode(placeNode(hierarchy, 'x', 'tier-2'), 'y', 'tier-2', { order: 0 });
      hierarchy = placeNode(hierarchy, 'b', 'tier-3');
      hierarchy = addLink(hierarchy, { from: 'a', to: 'x', kind: 'hierarchy' }).hierarchy;
      hierarchy = addLink(hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' }).hierarchy;
      const moved = removeTier(hierarchy, 'tier-2', 'tier-1');
      expect(tierOrder(moved, 'tier-1')).toEqual([['a', 0], ['y', 1], ['x', 2]]);
      expect(moved.links).toEqual(hierarchy.links);
      const removed = removeTier(hierarchy, 'tier-2', 'invalid');
      expect(removed.tiers.map(tier => tier.id)).toEqual(['tier-1', 'tier-3']);
      expect(removed.nodes.map(node => node.characterId).sort()).toEqual(['a', 'b']);
      expect(removed.links.map(link => link.to)).toEqual(['b']);
    });

    it('places and moves nodes at clamped indexes, reindexing both affected tiers', () => {
      let hierarchy = placeNode(emptyHierarchyData(), 'a', 'tier-1');
      hierarchy = placeNode(hierarchy, 'b', 'tier-1');
      hierarchy = placeNode(hierarchy, 'c', 'tier-1', { order: -3, role: ' Scout ', color: '#abc' });
      expect(tierOrder(hierarchy, 'tier-1')).toEqual([['c', 0], ['a', 1], ['b', 2]]);
      const reordered = moveNode(hierarchy, 'c', 'tier-1', 99);
      expect(tierOrder(reordered, 'tier-1')).toEqual([['a', 0], ['b', 1], ['c', 2]]);
      const moved = updateNode(reordered, 'a', { tierId: 'tier-2', order: 0, role: 'Leader' });
      expect(tierOrder(moved, 'tier-1')).toEqual([['b', 0], ['c', 1]]);
      expect(tierOrder(moved, 'tier-2')).toEqual([['a', 0]]);
      const appended = moveNode(moved, 'c', 'tier-2');
      expect(tierOrder(appended, 'tier-2')).toEqual([['a', 0], ['c', 1]]);
      expect(appended.nodes.find(node => node.characterId === 'c')).toEqual({
        characterId: 'c', tierId: 'tier-2', order: 1, role: 'Scout', color: '#abc',
      });
      expect(moveNode(appended, 'c', 'missing')).toBe(appended);
      expect(placeNode(appended, 'd', 'missing')).toBe(appended);
      expect(tierOrder(hierarchy, 'tier-1')).toEqual([['c', 0], ['a', 1], ['b', 2]]);
    });

    it('removes a node and its links, reindexes its tier, and can exclude it from membership', () => {
      let hierarchy = placeNode(placeNode(emptyHierarchyData(), 'a', 'tier-1'), 'b', 'tier-1');
      hierarchy = includeHierarchyCharacter(hierarchy, 'a');
      hierarchy = addLink(hierarchy, { from: 'a', to: 'b', kind: 'lateral' }).hierarchy;
      const removed = removeNode(hierarchy, 'a');
      expect(tierOrder(removed, 'tier-1')).toEqual([['b', 0]]);
      expect(removed.links).toEqual([]);
      expect(isHierarchyMember(removed, character('a'))).toBeTrue();
      expect(isHierarchyMember(removeNode(hierarchy, 'a', true), character('a'))).toBeFalse();
    });

    it('rejects self-links, missing endpoints and duplicate links while allowing reverse hierarchy links', () => {
      const hierarchy = placeNode(placeNode(emptyHierarchyData(), 'a', 'tier-1'), 'b', 'tier-2');
      expect(addLink(hierarchy, { from: 'a', to: 'a', kind: 'hierarchy' })).toEqual({ hierarchy, link: null });
      expect(addLink(hierarchy, { from: 'a', to: 'missing', kind: 'lateral' })).toEqual({ hierarchy, link: null });
      const lateral = addLink(hierarchy, { from: 'a', to: 'b', kind: 'lateral', label: ' Allies ', color: '#abc' });
      expect(lateral.link).toEqual({ id: 'lateral-a-b', from: 'a', to: 'b', kind: 'lateral', label: 'Allies', color: '#abc' });
      expect(addLink(lateral.hierarchy, { from: 'b', to: 'a', kind: 'lateral' }).link).toBeNull();
      const directed = addLink(lateral.hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' });
      expect(addLink(directed.hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' }).link).toBeNull();
      const reversed = addLink(directed.hierarchy, { from: 'b', to: 'a', kind: 'hierarchy' });
      expect(reversed.link).not.toBeNull();
      expect(updateLink(reversed.hierarchy, reversed.link!.id, { swapDirection: true })).toBe(reversed.hierarchy);
      expect(updateLink(reversed.hierarchy, reversed.link!.id, { kind: 'lateral' })).toBe(reversed.hierarchy);

      const updated = updateLink(directed.hierarchy, directed.link!.id, { swapDirection: true, label: 'Directs' });
      expect(updated.links[1]).toEqual({
        id: directed.link!.id, from: 'b', to: 'a', kind: 'hierarchy', label: 'Directs',
      });
      expect(removeLink(updated, lateral.link!.id).links).toEqual([updated.links[1]]);
    });

    it('generates unique link IDs even when different character IDs slug to the same text', () => {
      let hierarchy = placeNode(placeNode(emptyHierarchyData(), 'a-é', 'tier-1'), 'a-e', 'tier-1');
      hierarchy = placeNode(hierarchy, 'b', 'tier-2');
      const first = addLink(hierarchy, { from: 'a-é', to: 'b', kind: 'hierarchy' });
      const second = addLink(first.hierarchy, { from: 'a-e', to: 'b', kind: 'hierarchy' });
      expect(first.link?.id).toBe('hierarchy-a-e-b');
      expect(second.link?.id).toBe('hierarchy-a-e-b-2');
    });

    it('places and includes a child in the next tier with an inheritable link', () => {
      let hierarchy = placeNode(emptyHierarchyData(), 'parent', 'tier-1', { color: '#c01' });
      hierarchy = setHierarchyMembership(hierarchy, { ...defaultHierarchyMembership(), collections: [], exclude: ['child'] });
      const added = addChildFromProgenitor(hierarchy, 'parent', 'child', { role: 'Heir', linkLabel: 'Daughter' });
      expect(added.childTierId).toBe('tier-2');
      expect(added.hierarchy.nodes.find(node => node.characterId === 'child')).toEqual({
        characterId: 'child', tierId: 'tier-2', order: 0, role: 'Heir',
      });
      expect(added.hierarchy.links).toEqual([
        { id: 'hierarchy-parent-child', from: 'parent', to: 'child', kind: 'hierarchy', label: 'Daughter' },
      ]);
      expect(isHierarchyMember(added.hierarchy, character('child'))).toBeTrue();
      expect(resolveNodeColor(added.hierarchy, 'child')).toEqual({
        color: '#c01', source: 'inherited', inheritedFromId: 'parent',
      });
    });

    it('creates a new bottom tier or uses an explicitly selected tier', () => {
      const hierarchy = placeNode(emptyHierarchyData(), 'parent', 'tier-3');
      const added = addChildFromProgenitor(hierarchy, 'parent', 'child', { newTierName: 'Next generation' });
      expect(added.childTierId).toBe('next-generation');
      expect(added.hierarchy.tiers[3]).toEqual({ id: 'next-generation', name: 'Next generation' });
      expect(addChildFromProgenitor(hierarchy, 'parent', 'child').childTierId).toBe('tier-4');
      const explicit = addChildFromProgenitor(hierarchy, 'parent', 'child', { targetTierId: 'tier-1' });
      expect(explicit.childTierId).toBe('tier-1');
      expect(explicit.hierarchy.tiers).toEqual(hierarchy.tiers);
    });

    it('keeps an existing child’s tier and color while updating its role', () => {
      let hierarchy = placeNode(emptyHierarchyData(), 'parent', 'tier-3');
      hierarchy = placeNode(hierarchy, 'child', 'tier-1', { color: '#dcd', role: 'Old role' });
      const added = addChildFromProgenitor(hierarchy, 'parent', 'child', { role: 'New role', targetTierId: 'tier-2' });
      expect(added.childTierId).toBe('tier-1');
      expect(added.hierarchy.tiers).toEqual(hierarchy.tiers);
      expect(added.hierarchy.nodes.find(node => node.characterId === 'child')).toEqual({
        characterId: 'child', tierId: 'tier-1', order: 0, color: '#dcd', role: 'New role',
      });
      expect(added.hierarchy.links.length).toBe(1);
      expect(addChildFromProgenitor(hierarchy, 'missing', 'new')).toEqual({ hierarchy, childTierId: '' });
    });
  });

  describe('lineage and color', () => {
    it('inherits the nearest explicit ancestor color, using link order within a generation', () => {
      let hierarchy = placeNode(emptyHierarchyData(), 'grandparent', 'tier-1', { color: '#111' });
      hierarchy = placeNode(hierarchy, 'p1', 'tier-2');
      hierarchy = placeNode(hierarchy, 'p2', 'tier-2', { color: '#222' });
      hierarchy = placeNode(hierarchy, 'child', 'tier-3', { color: '#444' });
      hierarchy = addLink(hierarchy, { from: 'grandparent', to: 'p1', kind: 'hierarchy' }).hierarchy;
      hierarchy = addLink(hierarchy, { from: 'p1', to: 'child', kind: 'hierarchy' }).hierarchy;
      hierarchy = addLink(hierarchy, { from: 'p2', to: 'child', kind: 'hierarchy' }).hierarchy;
      expect(resolveNodeColor(hierarchy, 'child')).toEqual({ color: '#444', source: 'own' });
      hierarchy = updateNode(hierarchy, 'child', { color: null });
      expect(resolveNodeColor(hierarchy, 'child')).toEqual({ color: '#222', source: 'inherited', inheritedFromId: 'p2' });
      hierarchy = updateNode(hierarchy, 'p1', { color: '#333' });
      expect(resolveNodeColor(hierarchy, 'child')).toEqual({ color: '#333', source: 'inherited', inheritedFromId: 'p1' });
      hierarchy = updateNode(updateNode(hierarchy, 'p1', { color: '' }), 'p2', { color: null });
      expect(resolveNodeColor(hierarchy, 'child')).toEqual({
        color: '#111', source: 'inherited', inheritedFromId: 'grandparent',
      });
    });

    it('breaks cycles and falls back to the focus tier color or default', () => {
      let hierarchy = updateTier(emptyHierarchyData(), 'tier-2', { color: '#bad' });
      hierarchy = updateTier(hierarchy, 'tier-1', { color: '#aaa' });
      hierarchy = placeNode(placeNode(hierarchy, 'a', 'tier-1'), 'b', 'tier-2');
      hierarchy = placeNode(hierarchy, 'other', 'tier-3', { color: '#fed' });
      hierarchy = addLink(hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' }).hierarchy;
      hierarchy = addLink(hierarchy, { from: 'b', to: 'a', kind: 'hierarchy' }).hierarchy;
      hierarchy = addLink(hierarchy, { from: 'other', to: 'b', kind: 'lateral' }).hierarchy;
      expect(resolveNodeColor(hierarchy, 'b')).toEqual({ color: '#bad', source: 'tier' });
      const cleared = updateTier(hierarchy, 'tier-2', { color: '' });
      expect(resolveNodeColor(cleared, 'b')).toEqual({ color: null, source: 'default' });
      expect(resolveNodeColor(cleared, 'missing')).toEqual({ color: null, source: 'default' });
    });

    it('highlights ancestors, descendants, direct lateral neighbors and their links', () => {
      const hierarchy = emptyHierarchyData();
      hierarchy.links = [
        { id: 'gp', from: 'grandparent', to: 'parent', kind: 'hierarchy' },
        { id: 'pf', from: 'parent', to: 'focus', kind: 'hierarchy' },
        { id: 'fc', from: 'focus', to: 'child', kind: 'hierarchy' },
        { id: 'cg', from: 'child', to: 'grandchild', kind: 'hierarchy' },
        { id: 'fa', from: 'focus', to: 'ally', kind: 'lateral' },
        { id: 'bf', from: 'buddy', to: 'focus', kind: 'lateral' },
        { id: 'ao', from: 'ally', to: 'other', kind: 'lateral' },
        { id: 'au', from: 'ally', to: 'unrelated', kind: 'hierarchy' },
      ];
      expect(getLineageHighlight(hierarchy, 'focus')).toEqual({
        focusId: 'focus',
        ancestors: new Set(['parent', 'grandparent']),
        descendants: new Set(['child', 'grandchild']),
        lateral: new Set(['ally', 'buddy']),
        linkIds: new Set(['gp', 'pf', 'fc', 'cg', 'fa', 'bf']),
      });
    });

    it('follows cyclic lineage links without highlighting the focus as its own relative', () => {
      const hierarchy = emptyHierarchyData();
      hierarchy.links = [
        { id: 'ab', from: 'a', to: 'b', kind: 'hierarchy' },
        { id: 'bc', from: 'b', to: 'c', kind: 'hierarchy' },
        { id: 'ca', from: 'c', to: 'a', kind: 'hierarchy' },
      ];
      expect(getLineageHighlight(hierarchy, 'a')).toEqual({
        focusId: 'a', ancestors: new Set(['b', 'c']), descendants: new Set(['b', 'c']),
        lateral: new Set(), linkIds: new Set(['ab', 'bc', 'ca']),
      });
    });
  });

  describe('ordering and layout', () => {
    it('orders tiers by already ordered parents, preserving stable ties and parentless slots', () => {
      let hierarchy = emptyHierarchyData();
      for (const id of ['left', 'right']) hierarchy = placeNode(hierarchy, id, 'tier-1');
      for (const id of ['right-child', 'unrelated', 'left-child1', 'left-child2']) {
        hierarchy = placeNode(hierarchy, id, 'tier-2');
      }
      for (const id of ['r-grandchild', 'l-grandchild']) hierarchy = placeNode(hierarchy, id, 'tier-3');
      for (const [from, to] of [
        ['left', 'left-child1'], ['left', 'left-child2'], ['right', 'right-child'],
        ['right-child', 'r-grandchild'], ['left-child2', 'l-grandchild'],
      ]) {
        hierarchy = addLink(hierarchy, { from, to, kind: 'hierarchy' }).hierarchy;
      }
      const ordered = autoOrderNodes(hierarchy);
      expect(tierOrder(ordered, 'tier-2')).toEqual([
        ['left-child1', 0], ['unrelated', 1], ['left-child2', 2], ['right-child', 3],
      ]);
      expect(tierOrder(ordered, 'tier-3')).toEqual([['l-grandchild', 0], ['r-grandchild', 1]]);
      expect(tierOrder(hierarchy, 'tier-2')[0]).toEqual(['right-child', 0]);
    });

    it('uses children to align the top tier and ignores hidden nodes in the barycenter', () => {
      let hierarchy = emptyHierarchyData();
      for (const id of ['top1', 'hidden', 'top2']) hierarchy = placeNode(hierarchy, id, 'tier-1');
      for (const id of ['middle1', 'middle2', 'child1']) hierarchy = placeNode(hierarchy, id, 'tier-2');
      hierarchy = placeNode(hierarchy, 'child2', 'tier-3');
      for (const [from, to] of [['top1', 'child1'], ['top2', 'child2'], ['hidden', 'middle2']]) {
        hierarchy = addLink(hierarchy, { from, to, kind: 'hierarchy' }).hierarchy;
      }
      const ordered = autoOrderNodes(hierarchy, new Set(['top1', 'top2', 'middle1', 'middle2', 'child1', 'child2']));
      expect(tierOrder(ordered, 'tier-1')).toEqual([['top2', 0], ['hidden', 1], ['top1', 2]]);
      expect(tierOrder(ordered, 'tier-2')).toEqual([['middle1', 0], ['middle2', 1], ['child1', 2]]);
    });

    it('averages all earlier-tier parents when ordering a node', () => {
      let hierarchy = emptyHierarchyData();
      for (const id of ['left', 'center', 'right']) hierarchy = placeNode(hierarchy, id, 'tier-1');
      for (const id of ['center-child', 'shared-child']) hierarchy = placeNode(hierarchy, id, 'tier-2');
      for (const [from, to] of [['left', 'shared-child'], ['right', 'shared-child'], ['center', 'center-child']]) {
        hierarchy = addLink(hierarchy, { from, to, kind: 'hierarchy' }).hierarchy;
      }
      expect(tierOrder(autoOrderNodes(hierarchy), 'tier-2')).toEqual([['center-child', 0], ['shared-child', 1]]);
    });

    it('centers visible tier rows on the same axis with the requested spacing', () => {
      let hierarchy = placeNode(emptyHierarchyData(), 'top', 'tier-1');
      for (const id of ['a', 'b', 'c', 'd', 'hidden']) hierarchy = placeNode(hierarchy, id, 'tier-2');
      hierarchy = moveNode(hierarchy, 'd', 'tier-2', 0);
      const layout = computeHierarchyLayout(hierarchy, new Set(['top', 'a', 'b', 'c', 'd']));
      const top = layout.nodeMap.get('top')!;
      const row = layout.nodes.filter(node => node.tierIndex === 1);
      expect(row.map(node => node.node.characterId)).toEqual(['d', 'a', 'b', 'c']);
      expect(layout.nodeMap.has('hidden')).toBeFalse();
      expect(top.width).toBe(HIERARCHY_CARD_WIDTH);
      expect(top.height).toBe(HIERARCHY_CARD_HEIGHT);
      expect(top.x + top.width / 2).toBe((row[0].x + row[3].x + row[3].width) / 2);
      expect(row[1].x - row[0].x - row[0].width).toBe(32);
      expect(layout.tiers.map(tier => [tier.y, tier.height])).toEqual([[32, 248], [308, 248], [584, 248]]);
      expect(top.y).toBe(layout.tiers[0].y + 22);
      expect(layout.width).toBe(32 * 2 + 124 + 36 * 2 + Math.max(720, HIERARCHY_CARD_WIDTH * 4 + 32 * 3));
      expect(layout.height).toBe(864);
    });

    it('keeps empty tier bands and a padded canvas when no nodes are visible', () => {
      const hierarchy = placeNode(emptyHierarchyData(), 'hidden', 'tier-1');
      const layout = computeHierarchyLayout(hierarchy, new Set());
      expect(layout.nodes).toEqual([]);
      expect(layout.nodeMap.size).toBe(0);
      expect(layout.tiers.length).toBe(3);
      expect(layout.width).toBe(32 * 2 + 124 + 36 * 2 + 720);
      expect(computeHierarchyLayout(emptyHierarchyData(false)).height).toBe(64);
    });
  });
});
