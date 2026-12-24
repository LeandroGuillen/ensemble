import { Character } from '../interfaces/character.interface';
import {
  addChildFromProgenitor, addLink, addTier, autoOrderNodes, computeHierarchyLayout,
  defaultHierarchyMembership, emptyHierarchyCollection, emptyHierarchyData,
  excludeHierarchyCharacter, getLineageHighlight, HIERARCHY_CARD_HEIGHT, HIERARCHY_CARD_WIDTH,
  HierarchyCollection, HierarchyData, hierarchyMembership, includeHierarchyCharacter,
  isHierarchyMember, moveNode, parseHierarchies, placeNode, removeLink, removeNode,
  removeTier, reorderTier, resolveNodeColor, serializeHierarchies, setHierarchyMembership,
  uniqueHierarchyCopyName, uniqueHierarchyId, updateLink, updateNode, updateTier,
} from './hierarchy.utils';

const character = (id: string, fields: Partial<Character> = {}): Character => ({
  id, name: id, category: '', tags: [], books: [], prompts: [], content: '',
  created: new Date(0), modified: new Date(0), relativePath: '', filePath: '', ...fields,
});
const tierOrder = (h: HierarchyData, tierId: string): [string, number][] =>
  h.nodes.filter(n => n.tierId === tierId).sort((a, b) => a.order - b.order).map(n => [n.characterId, n.order]);

describe('hierarchy.utils', () => {
  it('round-trips defaults and multi-hierarchy files with Markdown and YAML notes', () => {
    const data = emptyHierarchyData();
    data.tiers.pop();
    expect(emptyHierarchyData().tiers.length).toBe(3);
    expect(emptyHierarchyData(false)).toEqual({ tiers: [], nodes: [], links: [], notes: '' });
    expect(parseHierarchies('  \n')).toEqual({ collection: emptyHierarchyCollection() });
    expect(parseHierarchies(serializeHierarchies(emptyHierarchyCollection()))).toEqual({ collection: emptyHierarchyCollection() });

    const collection: HierarchyCollection = { hierarchies: [
      { id: 'council', name: 'Council', hierarchy: {
        membership: { ...defaultHierarchyMembership(), tags: ['ceos'], exclude: ['out'] },
        tiers: [{ id: 'lead', name: 'Leadership', color: '#789abc' }],
        nodes: [{ characterId: 'founder', tierId: 'lead', order: 0, role: 'Chair', color: '#abc' }, { characterId: 'deleted', tierId: 'lead', order: 1 }],
        links: [{ id: 'leadership', from: 'founder', to: 'deleted', kind: 'lateral', label: 'Co-chairs', color: '#fff' }],
        notes: '# Council notes\n\nMeeting Tuesday.',
      } },
      { id: 'guild', name: 'Guild', hierarchy: { ...emptyHierarchyData(), notes: 'Guild notes.\n\n- Item' } },
      { id: 'court', name: 'Court', hierarchy: emptyHierarchyData(false) },
    ] };
    const text = serializeHierarchies(collection, new Map([['founder', 'Nadia Torres']]));
    expect(text).toContain('version: 1');
    expect(text).toContain('character: founder\n        name: Nadia Torres\n        tier: lead\n        order: 0');
    expect(text).not.toContain('characterId:');
    expect(text.endsWith('\n---\n\n# Council notes\n\nMeeting Tuesday.\n')).toBeTrue();
    expect(parseHierarchies(text)).toEqual({ collection });
  });

  it('normalizes malformed fields, rejects broken files/identities, and generates unique IDs and copy names', () => {
    const parsed = parseHierarchies(`---
hierarchies:
  - id:  lineage
    name: Lineage
    notes: Ignored for first
    membership: { collections: [" lore ", unknown, lore], tags: [ceos, " ceos ", null], categories: nope, books: [one], include: [missing, deleted, missing], exclude: [deleted, deleted] }
    tiers: [{ id: upper, name: " ", color: " #AbC " }, { id: upper, name: Ignored }, { id: lower, name: Lower, color: red }, { name: Missing }]
    nodes: [{ characterId: missing, tierId: absent, order: "2", role: " Chair ", color: "#00abCD" }, { character: deleted, tier: lower, order: invalid, role: 25, color: "#1234" }, { character: missing, tier: lower }, { character: no-tier }, { tier: lower }]
    links: [{ from: missing, to: deleted, kind: hierarchy, label: " Leads ", color: "#abc" }, { id: repeat, from: missing, to: deleted, kind: hierarchy }, { id: hierarchy-missing-deleted, from: missing, to: deleted, kind: lateral }, { id: hierarchy-missing-deleted, from: deleted, to: missing, kind: lateral }, { from: missing, to: missing, kind: hierarchy }, { from: missing, to: deleted, kind: invalid }]
  - { id: no-tiers, name: Unplaced, nodes: [{ character: retained, tier: original }] }
---

Body notes.
`);
    expect(parsed.error).toBeUndefined();
    const [lineage, unplaced] = parsed.collection.hierarchies.map(e => e.hierarchy);
    expect(lineage.notes).toBe('Body notes.');
    expect(lineage.membership).toEqual({ collections: ['lore'], tags: ['ceos'], categories: [], books: ['one'], include: ['missing'], exclude: ['deleted'] });
    expect(lineage.tiers).toEqual([{ id: 'upper', name: 'upper', color: '#AbC' }, { id: 'lower', name: 'Lower' }]);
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
    expect(parseHierarchies(serializeHierarchies(parsed.collection))).toEqual(parsed);

    for (const bad of [
      '---\nhierarchies: [\n---', '---\nversion: 1\nhierarchies: []', '---\nversion: 2\nhierarchies: []\n---',
      '---\nversion: "1"\nhierarchies: []\n---', '---\nversion: 1\n---', '---\nhierarchies: {}\n---', 'Plain text',
      '---\nversion: 1\nhierarchies:\n  - { id: same, name: One }\n  - { id: same, name: Two }\n---',
      '---\nversion: 1\nhierarchies:\n  - { id: id1, name: One }\n  - { id: id2, name: " one " }\n---',
      '---\nversion: 1\nhierarchies:\n  - { id: " ", name: One }\n---',
      '---\nversion: 1\nhierarchies:\n  - { id: id1, name: " " }\n---',
    ]) {
      const res = parseHierarchies(bad);
      expect(res.error).withContext(bad).toBeTruthy();
      expect(res.collection).toEqual(emptyHierarchyCollection());
    }
    expect(uniqueHierarchyId('Círculo Norte', new Set(['circulo-norte', 'circulo-norte-2']))).toBe('circulo-norte-3');
    expect(uniqueHierarchyId('🎭', ['hierarchy'])).toBe('hierarchy-2');
    expect(uniqueHierarchyCopyName('Council', ['council (COPY)', 'Council (copy 2)'])).toBe('Council (copy 3)');
  });

  it('evaluates implicit, rule-based, include/exclude, and draft-excluding membership immutably', () => {
    const placed = placeNode(emptyHierarchyData(), 'placed', 'tier-1');
    expect(isHierarchyMember(placed, character('placed'))).toBeTrue();
    expect(isHierarchyMember(placed, character('unplaced'))).toBeFalse();
    expect(isHierarchyMember(placed, character('placed', { draft: true }))).toBeFalse();

    const firstOverride = includeHierarchyCharacter(placed, 'extra');
    expect(isHierarchyMember(firstOverride, character('placed'))).toBeTrue();
    expect(isHierarchyMember(firstOverride, character('extra'))).toBeTrue();
    expect(isHierarchyMember(firstOverride, character('other'))).toBeFalse();

    const ruled = setHierarchyMembership(placed, {
      ...defaultHierarchyMembership(), collections: ['lore'], tags: ['ceos', ' ceos ', ''],
      categories: ['leader'], books: ['b2'], include: ['forced', 'blocked', 'draft'], exclude: ['blocked'],
    });
    const match = character('a', { lore: true, tags: ['CEOS'], category: 'leader', books: ['b1', 'b2'] });
    expect(isHierarchyMember(ruled, match)).toBeTrue();
    expect(isHierarchyMember(ruled, { ...match, lore: false })).toBeFalse();
    expect(isHierarchyMember(ruled, { ...match, tags: ['other'] })).toBeFalse();
    expect(isHierarchyMember(ruled, { ...match, category: 'other' })).toBeFalse();
    expect(isHierarchyMember(ruled, { ...match, books: ['b1'] })).toBeFalse();
    expect(isHierarchyMember(ruled, character('forced'))).toBeTrue();
    expect(isHierarchyMember(ruled, character('blocked'))).toBeFalse();
    expect(isHierarchyMember(ruled, character('draft', { draft: true }))).toBeFalse();
    const copy = hierarchyMembership(ruled);
    copy.tags.push('mutated');
    expect(ruled.membership?.tags).toEqual(['ceos']);

    const linked = addLink(placeNode(placeNode(includeHierarchyCharacter(setHierarchyMembership(emptyHierarchyData(), { ...defaultHierarchyMembership(), collections: [], exclude: ['a'] }), 'a'), 'a', 'tier-1'), 'b', 'tier-2'), { from: 'a', to: 'b', kind: 'hierarchy' }).hierarchy;
    const excluded = excludeHierarchyCharacter(linked, 'a');
    expect(excluded.nodes.map(n => n.characterId)).toEqual(['b']);
    expect(excluded.links).toEqual([]);
    expect(linked.links.length).toBe(1);
  });

  it('edits tiers and nodes immutably with clamping, reindexing, and link cleanup', () => {
    const orig = emptyHierarchyData();
    const { hierarchy: added, tier } = addTier(orig, ' Tier 1 ', { afterTierId: 'tier-2', color: '#123' });
    expect(tier).toEqual({ id: 'tier-1-2', name: 'Tier 1', color: '#123' });
    const renamed = updateTier(added, tier.id, { name: ' Middle ', color: '' });
    const movedTier = reorderTier(renamed, tier.id, -1);
    expect(movedTier.tiers[1]).toEqual({ id: tier.id, name: 'Middle' });
    expect(reorderTier(movedTier, 'tier-1', -1)).toBe(movedTier);
    expect(orig.tiers.length).toBe(3);

    let h = placeNode(placeNode(placeNode(emptyHierarchyData(), 'a', 'tier-1'), 'x', 'tier-2'), 'y', 'tier-2', { order: 0 });
    h = addLink(addLink(placeNode(h, 'b', 'tier-3'), { from: 'a', to: 'x', kind: 'hierarchy' }).hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' }).hierarchy;
    expect(tierOrder(removeTier(h, 'tier-2', 'tier-1'), 'tier-1')).toEqual([['a', 0], ['y', 1], ['x', 2]]);
    const pruned = removeTier(h, 'tier-2', 'invalid');
    expect(pruned.nodes.map(n => n.characterId).sort()).toEqual(['a', 'b']);
    expect(pruned.links.map(l => l.to)).toEqual(['b']);

    let n = placeNode(placeNode(emptyHierarchyData(), 'a', 'tier-1'), 'b', 'tier-1');
    n = placeNode(n, 'c', 'tier-1', { order: -3, role: ' Scout ', color: '#abc' });
    expect(tierOrder(moveNode(n, 'c', 'tier-1', 99), 'tier-1')).toEqual([['a', 0], ['b', 1], ['c', 2]]);
    const updated = updateNode(n, 'a', { tierId: 'tier-2', order: 0, role: 'Leader' });
    expect(tierOrder(moveNode(updated, 'c', 'tier-2'), 'tier-2')).toEqual([['a', 0], ['c', 1]]);
    expect(moveNode(updated, 'c', 'missing')).toBe(updated);
    expect(placeNode(updated, 'd', 'missing')).toBe(updated);

    const withLink = addLink(includeHierarchyCharacter(n, 'a'), { from: 'a', to: 'b', kind: 'lateral' }).hierarchy;
    expect(removeNode(withLink, 'a').links).toEqual([]);
    expect(isHierarchyMember(removeNode(withLink, 'a'), character('a'))).toBeTrue();
    expect(isHierarchyMember(removeNode(withLink, 'a', true), character('a'))).toBeFalse();
  });

  it('validates links, handles slug collisions, and adds children from progenitors', () => {
    const base = placeNode(placeNode(emptyHierarchyData(), 'a', 'tier-1'), 'b', 'tier-2');
    expect(addLink(base, { from: 'a', to: 'a', kind: 'hierarchy' }).link).toBeNull();
    expect(addLink(base, { from: 'a', to: 'missing', kind: 'lateral' }).link).toBeNull();
    const lat = addLink(base, { from: 'a', to: 'b', kind: 'lateral', label: ' Allies ', color: '#abc' });
    expect(addLink(lat.hierarchy, { from: 'b', to: 'a', kind: 'lateral' }).link).toBeNull();
    const dir = addLink(lat.hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' });
    expect(addLink(dir.hierarchy, { from: 'a', to: 'b', kind: 'hierarchy' }).link).toBeNull();
    const rev = addLink(dir.hierarchy, { from: 'b', to: 'a', kind: 'hierarchy' });
    expect(updateLink(rev.hierarchy, rev.link!.id, { swapDirection: true })).toBe(rev.hierarchy);
    expect(updateLink(rev.hierarchy, rev.link!.id, { kind: 'lateral' })).toBe(rev.hierarchy);
    const swapped = updateLink(dir.hierarchy, dir.link!.id, { swapDirection: true, label: 'Directs' });
    expect(removeLink(swapped, lat.link!.id).links).toEqual([{ id: dir.link!.id, from: 'b', to: 'a', kind: 'hierarchy', label: 'Directs' }]);

    const slugH = placeNode(placeNode(placeNode(emptyHierarchyData(), 'a-é', 'tier-1'), 'a-e', 'tier-1'), 'b', 'tier-2');
    const l1 = addLink(slugH, { from: 'a-é', to: 'b', kind: 'hierarchy' });
    expect(addLink(l1.hierarchy, { from: 'a-e', to: 'b', kind: 'hierarchy' }).link?.id).toBe('hierarchy-a-e-b-2');

    let prog = placeNode(emptyHierarchyData(), 'parent', 'tier-1', { color: '#c01' });
    prog = setHierarchyMembership(prog, { ...defaultHierarchyMembership(), collections: [], exclude: ['child'] });
    const child = addChildFromProgenitor(prog, 'parent', 'child', { role: 'Heir', linkLabel: 'Daughter' });
    expect(child.childTierId).toBe('tier-2');
    expect(isHierarchyMember(child.hierarchy, character('child'))).toBeTrue();
    expect(resolveNodeColor(child.hierarchy, 'child')).toEqual({ color: '#c01', source: 'inherited', inheritedFromId: 'parent' });

    const bottom = placeNode(emptyHierarchyData(), 'parent', 'tier-3');
    expect(addChildFromProgenitor(bottom, 'parent', 'child', { newTierName: 'Next gen' }).childTierId).toBe('next-gen');
    expect(addChildFromProgenitor(bottom, 'parent', 'child').childTierId).toBe('tier-4');
    expect(addChildFromProgenitor(bottom, 'parent', 'child', { targetTierId: 'tier-1' }).childTierId).toBe('tier-1');
    const existing = placeNode(bottom, 'child', 'tier-1', { color: '#dcd', role: 'Old' });
    const kept = addChildFromProgenitor(existing, 'parent', 'child', { role: 'New', targetTierId: 'tier-2' });
    expect(kept.childTierId).toBe('tier-1');
    expect(kept.hierarchy.nodes.find(n => n.characterId === 'child')).toEqual({ characterId: 'child', tierId: 'tier-1', order: 0, color: '#dcd', role: 'New' });
    expect(addChildFromProgenitor(existing, 'missing', 'new')).toEqual({ hierarchy: existing, childTierId: '' });
  });

  it('resolves inherited/tier/default colors and highlights linear and cyclic lineage', () => {
    let h = placeNode(placeNode(placeNode(placeNode(emptyHierarchyData(), 'gp', 'tier-1', { color: '#111' }), 'p1', 'tier-2'), 'p2', 'tier-2', { color: '#222' }), 'c', 'tier-3', { color: '#444' });
    for (const [from, to] of [['gp', 'p1'], ['p1', 'c'], ['p2', 'c']]) h = addLink(h, { from, to, kind: 'hierarchy' }).hierarchy;
    expect(resolveNodeColor(h, 'c')).toEqual({ color: '#444', source: 'own' });
    h = updateNode(h, 'c', { color: null });
    expect(resolveNodeColor(h, 'c')).toEqual({ color: '#222', source: 'inherited', inheritedFromId: 'p2' });
    h = updateNode(h, 'p1', { color: '#333' });
    expect(resolveNodeColor(h, 'c')).toEqual({ color: '#333', source: 'inherited', inheritedFromId: 'p1' });
    h = updateNode(updateNode(h, 'p1', { color: '' }), 'p2', { color: null });
    expect(resolveNodeColor(h, 'c')).toEqual({ color: '#111', source: 'inherited', inheritedFromId: 'gp' });

    let cyc = updateTier(placeNode(placeNode(emptyHierarchyData(), 'a', 'tier-1'), 'b', 'tier-2'), 'tier-2', { color: '#bad' });
    cyc = addLink(addLink(cyc, { from: 'a', to: 'b', kind: 'hierarchy' }).hierarchy, { from: 'b', to: 'a', kind: 'hierarchy' }).hierarchy;
    expect(resolveNodeColor(cyc, 'b')).toEqual({ color: '#bad', source: 'tier' });
    expect(resolveNodeColor(updateTier(cyc, 'tier-2', { color: '' }), 'b')).toEqual({ color: null, source: 'default' });
    expect(resolveNodeColor(cyc, 'missing')).toEqual({ color: null, source: 'default' });

    const lin = emptyHierarchyData();
    lin.links = [
      { id: 'gp', from: 'gp', to: 'p', kind: 'hierarchy' }, { id: 'pf', from: 'p', to: 'f', kind: 'hierarchy' },
      { id: 'fc', from: 'f', to: 'c', kind: 'hierarchy' }, { id: 'fa', from: 'f', to: 'ally', kind: 'lateral' },
      { id: 'ao', from: 'ally', to: 'other', kind: 'lateral' },
    ];
    expect(getLineageHighlight(lin, 'f')).toEqual({
      focusId: 'f', ancestors: new Set(['p', 'gp']), descendants: new Set(['c']), lateral: new Set(['ally']), linkIds: new Set(['gp', 'pf', 'fc', 'fa']),
    });
    const loop = emptyHierarchyData();
    loop.links = [{ id: 'ab', from: 'a', to: 'b', kind: 'hierarchy' }, { id: 'bc', from: 'b', to: 'c', kind: 'hierarchy' }, { id: 'ca', from: 'c', to: 'a', kind: 'hierarchy' }];
    expect(getLineageHighlight(loop, 'a')).toEqual({
      focusId: 'a', ancestors: new Set(['b', 'c']), descendants: new Set(['b', 'c']), lateral: new Set(), linkIds: new Set(['ab', 'bc', 'ca']),
    });
  });

  it('auto-orders tiers by parent/child barycenters and computes centered layout bounds', () => {
    let h = emptyHierarchyData();
    for (const id of ['left', 'center', 'right']) h = placeNode(h, id, 'tier-1');
    for (const id of ['r-child', 'unrelated', 'l-child', 'shared']) h = placeNode(h, id, 'tier-2');
    for (const [from, to] of [['left', 'l-child'], ['right', 'r-child'], ['left', 'shared'], ['right', 'shared']]) {
      h = addLink(h, { from, to, kind: 'hierarchy' }).hierarchy;
    }
    expect(tierOrder(autoOrderNodes(h), 'tier-2')).toEqual([['l-child', 0], ['unrelated', 1], ['shared', 2], ['r-child', 3]]);

    let top = emptyHierarchyData();
    for (const id of ['top1', 'hidden', 'top2']) top = placeNode(top, id, 'tier-1');
    for (const id of ['m1', 'm2', 'c1']) top = placeNode(top, id, 'tier-2');
    top = placeNode(top, 'c2', 'tier-3');
    for (const [from, to] of [['top1', 'c1'], ['top2', 'c2'], ['hidden', 'm2']]) top = addLink(top, { from, to, kind: 'hierarchy' }).hierarchy;
    expect(tierOrder(autoOrderNodes(top, new Set(['top1', 'top2', 'm1', 'm2', 'c1', 'c2'])), 'tier-1')).toEqual([['top2', 0], ['hidden', 1], ['top1', 2]]);

    let lay = placeNode(emptyHierarchyData(), 'top', 'tier-1');
    for (const id of ['a', 'b', 'c', 'd', 'hidden']) lay = placeNode(lay, id, 'tier-2');
    lay = moveNode(lay, 'd', 'tier-2', 0);
    const layout = computeHierarchyLayout(lay, new Set(['top', 'a', 'b', 'c', 'd']));
    const row = layout.nodes.filter(n => n.tierIndex === 1);
    const topBox = layout.nodeMap.get('top')!;
    expect(row.map(n => n.node.characterId)).toEqual(['d', 'a', 'b', 'c']);
    expect(layout.nodeMap.has('hidden')).toBeFalse();
    expect([topBox.width, topBox.height]).toEqual([HIERARCHY_CARD_WIDTH, HIERARCHY_CARD_HEIGHT]);
    expect(topBox.x + topBox.width / 2).toBe((row[0].x + row[3].x + row[3].width) / 2);
    expect(row[1].x - row[0].x - row[0].width).toBe(32);
    expect(layout.height).toBe(864);
    expect(computeHierarchyLayout(lay, new Set()).nodes).toEqual([]);
    expect(computeHierarchyLayout(emptyHierarchyData(false)).height).toBe(64);
  });
});
