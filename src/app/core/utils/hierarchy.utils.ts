import * as yaml from 'js-yaml';
import { Character } from '../interfaces/character.interface';
import { parseMarkdown } from './markdown.utils';
import { asciiSlugify } from './slug.utils';

export type HierarchyCollectionKind = 'lore' | 'characters';
export type HierarchyLinkKind = 'hierarchy' | 'lateral';

export interface HierarchyMembership {
  collections: HierarchyCollectionKind[];
  tags: string[];
  categories: string[];
  books: string[];
  include: string[];
  exclude: string[];
}

export interface HierarchyTier {
  id: string;
  name: string;
  color?: string;
}

export interface HierarchyNode {
  characterId: string;
  tierId: string;
  order: number;
  role?: string;
  /** Optional explicit hex border color. When omitted, inherits from hierarchy progenitor. */
  color?: string;
}

export interface HierarchyLink {
  id: string;
  from: string;
  to: string;
  kind: HierarchyLinkKind;
  label?: string;
  color?: string;
}

export interface HierarchyData {
  membership?: HierarchyMembership;
  tiers: HierarchyTier[];
  nodes: HierarchyNode[];
  links: HierarchyLink[];
  notes: string;
}

export interface NamedHierarchy {
  id: string;
  name: string;
  hierarchy: HierarchyData;
}

export interface HierarchyCollection {
  hierarchies: NamedHierarchy[];
}

export interface HierarchiesParseResult {
  collection: HierarchyCollection;
  error?: string;
}

export interface ResolvedNodeColor {
  color: string | null;
  source: 'own' | 'inherited' | 'tier' | 'default';
  inheritedFromId?: string;
}

export interface PositionedHierarchyNode {
  node: HierarchyNode;
  tierIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionedHierarchyTier {
  tier: HierarchyTier;
  index: number;
  y: number;
  height: number;
  width: number;
}

export interface HierarchyLayout {
  tiers: PositionedHierarchyTier[];
  nodes: PositionedHierarchyNode[];
  nodeMap: Map<string, PositionedHierarchyNode>;
  width: number;
  height: number;
}

export const HIERARCHY_CARD_WIDTH = 148;
export const HIERARCHY_CARD_HEIGHT = 204;
export const HIERARCHY_TIER_LABEL_WIDTH = 124;
const CARD_GAP_X = 32;
const TIER_PADDING_X = 36;
const TIER_PADDING_Y = 22;
const TIER_GAP_Y = 28;
const CANVAS_PADDING = 32;
const MIN_CONTENT_WIDTH = 720;

export function defaultHierarchyMembership(): HierarchyMembership {
  return { collections: ['lore', 'characters'], tags: [], categories: [], books: [], include: [], exclude: [] };
}

export function emptyHierarchyData(defaultTiers = true): HierarchyData {
  return {
    tiers: defaultTiers ? [
      { id: 'tier-1', name: 'Tier 1' },
      { id: 'tier-2', name: 'Tier 2' },
      { id: 'tier-3', name: 'Tier 3' },
    ] : [],
    nodes: [],
    links: [],
    notes: '',
  };
}

export function emptyHierarchyCollection(): HierarchyCollection {
  return { hierarchies: [] };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toId(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : toText(value);
}

function toOrder(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

function toColor(value: unknown): string | undefined {
  const color = toText(value);
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) ? color : undefined;
}

function toLinkKind(value: unknown): HierarchyLinkKind | undefined {
  return value === 'hierarchy' || value === 'lateral' ? value : undefined;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.map(toText).filter(Boolean))] : [];
}

function normalizeMembership(raw: Record<string, unknown>): HierarchyMembership {
  const exclude = stringList(raw['exclude']);
  const excludedIds = new Set(exclude);
  return {
    collections: raw['collections'] === undefined
      ? defaultHierarchyMembership().collections
      : stringList(raw['collections']).filter((kind): kind is HierarchyCollectionKind =>
        kind === 'lore' || kind === 'characters'
      ),
    tags: stringList(raw['tags']),
    categories: stringList(raw['categories']),
    books: stringList(raw['books']),
    include: stringList(raw['include']).filter(id => !excludedIds.has(id)),
    exclude,
  };
}

function parseTiers(raw: unknown): HierarchyTier[] {
  const tiers: HierarchyTier[] = [];
  const ids = new Set<string>();
  for (const value of Array.isArray(raw) ? raw : []) {
    const entry = asRecord(value);
    if (!entry) continue;
    const id = toId(entry['id']);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const color = toColor(entry['color']);
    tiers.push({ id, name: toText(entry['name']) || id, ...(color ? { color } : {}) });
  }
  return tiers;
}

function parseNodes(raw: unknown, tiers: HierarchyTier[]): HierarchyNode[] {
  const nodes: HierarchyNode[] = [];
  const ids = new Set<string>();
  const tierIds = new Set(tiers.map(tier => tier.id));
  const tierCounts = new Map<string, number>();
  for (const value of Array.isArray(raw) ? raw : []) {
    const entry = asRecord(value);
    if (!entry) continue;
    const characterId = toId(entry['character']) || toId(entry['characterId']);
    const requestedTier = toId(entry['tier']) || toId(entry['tierId']);
    const tierId = tiers.length && !tierIds.has(requestedTier) ? tiers[0].id : requestedTier;
    if (!characterId || !tierId || ids.has(characterId)) continue;
    ids.add(characterId);
    const index = tierCounts.get(tierId) ?? 0;
    tierCounts.set(tierId, index + 1);
    const order = toOrder(entry['order']) ?? index;
    const role = toText(entry['role']);
    const color = toColor(entry['color']);
    nodes.push({ characterId, tierId, order, ...(role ? { role } : {}), ...(color ? { color } : {}) });
  }
  return nodes;
}

function parseLinks(raw: unknown): HierarchyLink[] {
  const links: HierarchyLink[] = [];
  const pairs = new Set<string>();
  for (const value of Array.isArray(raw) ? raw : []) {
    const entry = asRecord(value);
    if (!entry) continue;
    const from = toId(entry['from']);
    const to = toId(entry['to']);
    const kind = toLinkKind(entry['kind']);
    if (!from || !to || from === to || !kind) continue;
    const pair = JSON.stringify([from, to, kind]);
    if (pairs.has(pair)) continue;
    pairs.add(pair);
    const label = toText(entry['label']);
    const color = toColor(entry['color']);
    links.push({ id: toId(entry['id']), from, to, kind, ...(label ? { label } : {}), ...(color ? { color } : {}) });
  }

  const reservedIds = new Set(links.map(link => link.id).filter(Boolean));
  const usedIds = new Set<string>();
  return links.map(link => {
    if (link.id && !usedIds.has(link.id)) {
      usedIds.add(link.id);
      return link;
    }
    const id = uniqueLinkId(link, reservedIds);
    reservedIds.add(id);
    return { ...link, id };
  });
}

export function parseHierarchies(text: string): HierarchiesParseResult {
  if (!text.trim()) return { collection: emptyHierarchyCollection() };
  const fail = (error: string) => ({ collection: emptyHierarchyCollection(), error });
  const parsed = parseMarkdown<Record<string, unknown>>(text);
  if (!parsed.success || !parsed.data) return fail(parsed.error || 'Could not read the hierarchies file.');
  const fm = asRecord(parsed.data.frontmatter);
  if (!fm || ('version' in fm && fm['version'] !== 1) || !Array.isArray(fm['hierarchies'])) {
    return fail('Unsupported or invalid hierarchy collection. Expected version 1 and a list of hierarchies.');
  }

  const hierarchies: NamedHierarchy[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const raw of fm['hierarchies']) {
    const entry = asRecord(raw);
    if (!entry) return fail('Invalid hierarchy entry.');
    const id = toText(entry['id']);
    const name = toText(entry['name']);
    if (!id || !name || ids.has(id) || names.has(name.toLowerCase())) {
      return fail('Each hierarchy needs a unique ID and name.');
    }
    ids.add(id);
    names.add(name.toLowerCase());

    const tiers = parseTiers(entry['tiers']);
    const membership = asRecord(entry['membership']);
    const notes = hierarchies.length === 0
      ? parsed.data.content
      : typeof entry['notes'] === 'string' ? entry['notes'] : '';
    hierarchies.push({ id, name, hierarchy: {
      ...(membership ? { membership: normalizeMembership(membership) } : {}),
      tiers,
      nodes: parseNodes(entry['nodes'], tiers),
      links: parseLinks(entry['links']),
      notes,
    } });
  }
  return { collection: { hierarchies } };
}

export function serializeHierarchies(collection: HierarchyCollection, characterNames?: Map<string, string>): string {
  const fm = { version: 1, hierarchies: collection.hierarchies.map(({ id, name, hierarchy }, index) => ({
    id,
    name,
    ...(hierarchy.membership ? { membership: hierarchy.membership } : {}),
    tiers: hierarchy.tiers,
    nodes: hierarchy.nodes.map(node => {
      const characterName = characterNames?.get(node.characterId);
      return {
        character: node.characterId,
        ...(characterName ? { name: characterName } : {}),
        tier: node.tierId,
        order: node.order,
        ...(node.role ? { role: node.role } : {}),
        ...(node.color ? { color: node.color } : {}),
      };
    }),
    links: hierarchy.links,
    ...(index > 0 && hierarchy.notes ? { notes: hierarchy.notes } : {}),
  })) };
  const body = yaml.dump(fm, { indent: 2, lineWidth: -1, noRefs: true, sortKeys: false });
  const notes = collection.hierarchies[0]?.hierarchy.notes.trim();
  return `---\n${body}---\n${notes ? `\n${notes}\n` : ''}`;
}

function uniqueId(base: string, existingIds: ReadonlySet<string>): string {
  let candidate = base;
  for (let suffix = 2; existingIds.has(candidate); suffix++) candidate = `${base}-${suffix}`;
  return candidate;
}

export function uniqueHierarchyId(name: string, existingIds: Iterable<string>): string {
  return uniqueId(asciiSlugify(name) || 'hierarchy', new Set(existingIds));
}

export function uniqueHierarchyCopyName(name: string, existingNames: Iterable<string>): string {
  const base = name.trim();
  const names = new Set(Array.from(existingNames, value => value.trim().toLowerCase()));
  let candidate = `${base} (copy)`;
  for (let suffix = 2; names.has(candidate.toLowerCase()); suffix++) {
    candidate = `${base} (copy ${suffix})`;
  }
  return candidate;
}

export function hierarchyMembership(hierarchy: HierarchyData): HierarchyMembership {
  return hierarchy.membership ? normalizeMembership({ ...hierarchy.membership }) : defaultHierarchyMembership();
}

export function isHierarchyMember(hierarchy: HierarchyData, character: Character): boolean {
  if (character.draft) return false;
  if (!hierarchy.membership) return hierarchy.nodes.some(node => node.characterId === character.id);
  const rules = hierarchyMembership(hierarchy);
  if (rules.exclude.includes(character.id)) return false;
  if (rules.include.includes(character.id)) return true;
  if (!rules.collections.includes(character.lore ? 'lore' : 'characters')) return false;
  if (rules.tags.length) {
    const tags = new Set(rules.tags.map(tag => tag.toLowerCase()));
    if (!character.tags.some(tag => tags.has(tag.toLowerCase()))) return false;
  }
  return (!rules.categories.length || rules.categories.includes(character.category))
    && (!rules.books.length || character.books.some(book => rules.books.includes(book)));
}

export function setHierarchyMembership(hierarchy: HierarchyData, rules: HierarchyMembership): HierarchyData {
  return { ...hierarchy, membership: normalizeMembership({ ...rules }) };
}

/** Keep implicit membership limited to placed characters when adding the first override. */
function membershipForOverride(hierarchy: HierarchyData): HierarchyMembership {
  return hierarchy.membership ? hierarchyMembership(hierarchy) : {
    ...defaultHierarchyMembership(),
    collections: [],
    include: hierarchy.nodes.map(node => node.characterId),
  };
}

export function includeHierarchyCharacter(hierarchy: HierarchyData, characterId: string): HierarchyData {
  const rules = membershipForOverride(hierarchy);
  return setHierarchyMembership(hierarchy, {
    ...rules,
    include: [...rules.include, characterId],
    exclude: rules.exclude.filter(id => id !== characterId),
  });
}

export function excludeHierarchyCharacter(hierarchy: HierarchyData, characterId: string): HierarchyData {
  return removeNode(hierarchy, characterId, true);
}

export function addTier(
  hierarchy: HierarchyData,
  name: string,
  options?: { color?: string; afterTierId?: string },
): { hierarchy: HierarchyData; tier: HierarchyTier } {
  const tierName = name.trim() || `Tier ${hierarchy.tiers.length + 1}`;
  const id = uniqueId(asciiSlugify(tierName) || 'tier', new Set(hierarchy.tiers.map(tier => tier.id)));
  const color = toColor(options?.color);
  const tier = { id, name: tierName, ...(color ? { color } : {}) };
  const tiers = [...hierarchy.tiers];
  const after = tiers.findIndex(entry => entry.id === options?.afterTierId);
  tiers.splice(after < 0 ? tiers.length : after + 1, 0, tier);
  return { hierarchy: { ...hierarchy, tiers }, tier };
}

export function updateTier(hierarchy: HierarchyData, tierId: string, patch: { name?: string; color?: string }): HierarchyData {
  const tiers = hierarchy.tiers.map(tier => {
    if (tier.id !== tierId) return tier;
    const color = patch.color === undefined ? tier.color : toColor(patch.color);
    return { id: tier.id, name: toText(patch.name) || tier.name, ...(color ? { color } : {}) };
  });
  return { ...hierarchy, tiers };
}

export function reorderTier(hierarchy: HierarchyData, tierId: string, direction: -1 | 1): HierarchyData {
  const index = hierarchy.tiers.findIndex(tier => tier.id === tierId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= hierarchy.tiers.length) return hierarchy;
  const tiers = [...hierarchy.tiers];
  [tiers[index], tiers[target]] = [tiers[target], tiers[index]];
  return { ...hierarchy, tiers };
}

export function removeTier(hierarchy: HierarchyData, tierId: string, moveNodesToTierId?: string | null): HierarchyData {
  if (!hierarchy.tiers.some(tier => tier.id === tierId)) return hierarchy;
  const tiers = hierarchy.tiers.filter(tier => tier.id !== tierId);
  const removedNodes = nodesInTier(hierarchy, tierId);
  if (moveNodesToTierId && tiers.some(tier => tier.id === moveNodesToTierId)) {
    const targetNodes = nodesInTier(hierarchy, moveNodesToTierId);
    const movedNodes = removedNodes.map(node => ({ ...node, tierId: moveNodesToTierId }));
    const nodes = hierarchy.nodes.filter(node => node.tierId !== tierId && node.tierId !== moveNodesToTierId);
    return { ...hierarchy, tiers, nodes: [...nodes, ...indexNodes([...targetNodes, ...movedNodes])] };
  }

  const removedIds = new Set(removedNodes.map(node => node.characterId));
  return {
    ...hierarchy,
    tiers,
    nodes: hierarchy.nodes.filter(node => node.tierId !== tierId),
    links: hierarchy.links.filter(link => !removedIds.has(link.from) && !removedIds.has(link.to)),
  };
}

function nodesInTier(hierarchy: HierarchyData, tierId: string): HierarchyNode[] {
  return hierarchy.nodes.filter(node => node.tierId === tierId).sort((a, b) => a.order - b.order);
}

function indexNodes(nodes: HierarchyNode[]): HierarchyNode[] {
  return nodes.map((node, order) => node.order === order ? node : { ...node, order });
}

function editNodeFields(node: HierarchyNode, patch: { role?: string; color?: string | null }): HierarchyNode {
  const role = patch.role === undefined ? node.role : toText(patch.role);
  const color = patch.color === undefined ? node.color : toColor(patch.color);
  return {
    characterId: node.characterId,
    tierId: node.tierId,
    order: node.order,
    ...(role ? { role } : {}),
    ...(color ? { color } : {}),
  };
}

/** Replace affected tiers while preserving the stored order of unrelated nodes. */
function insertNode(hierarchy: HierarchyData, node: HierarchyNode, order?: number, oldTierId?: string): HierarchyData {
  const targetNodes = nodesInTier(hierarchy, node.tierId).filter(entry => entry.characterId !== node.characterId);
  const position = toOrder(order) ?? targetNodes.length;
  targetNodes.splice(Math.max(0, Math.min(targetNodes.length, Math.trunc(position))), 0, node);
  const nodes = hierarchy.nodes.filter(entry => entry.tierId !== node.tierId && entry.tierId !== oldTierId);
  if (oldTierId !== undefined && oldTierId !== node.tierId) {
    const oldNodes = nodesInTier(hierarchy, oldTierId).filter(entry => entry.characterId !== node.characterId);
    nodes.push(...indexNodes(oldNodes));
  }
  nodes.push(...indexNodes(targetNodes));
  return { ...hierarchy, nodes };
}

export function placeNode(
  hierarchy: HierarchyData,
  characterId: string,
  tierId: string,
  options?: { order?: number; role?: string; color?: string },
): HierarchyData {
  if (!characterId || !hierarchy.tiers.some(tier => tier.id === tierId)) return hierarchy;
  const existing = hierarchy.nodes.find(node => node.characterId === characterId);
  const node = editNodeFields({ ...existing, characterId, tierId, order: existing?.order ?? 0 }, options ?? {});
  return insertNode(hierarchy, node, options?.order, existing?.tierId);
}

export function updateNode(
  hierarchy: HierarchyData,
  characterId: string,
  patch: { tierId?: string; order?: number; role?: string; color?: string | null },
): HierarchyData {
  const existing = hierarchy.nodes.find(node => node.characterId === characterId);
  if (!existing) return hierarchy;
  if (patch.tierId !== undefined && !hierarchy.tiers.some(tier => tier.id === patch.tierId)) return hierarchy;
  const node = editNodeFields({ ...existing, tierId: patch.tierId ?? existing.tierId }, patch);
  if (node.tierId !== existing.tierId || patch.order !== undefined) {
    return insertNode(hierarchy, node, patch.order, existing.tierId);
  }
  return { ...hierarchy, nodes: hierarchy.nodes.map(entry => entry.characterId === characterId ? node : entry) };
}

export function moveNode(hierarchy: HierarchyData, characterId: string, targetTierId: string, targetOrder?: number): HierarchyData {
  const node = hierarchy.nodes.find(entry => entry.characterId === characterId);
  if (!node || !hierarchy.tiers.some(tier => tier.id === targetTierId)) return hierarchy;
  return insertNode(hierarchy, { ...node, tierId: targetTierId }, targetOrder, node.tierId);
}

export function removeNode(hierarchy: HierarchyData, characterId: string, alsoExclude = false): HierarchyData {
  const existing = hierarchy.nodes.find(node => node.characterId === characterId);
  let nodes = hierarchy.nodes.filter(node => node.characterId !== characterId);
  if (existing) {
    const indexed = indexNodes(nodesInTier(hierarchy, existing.tierId).filter(node => node.characterId !== characterId));
    const updatedNodes = new Map(indexed.map(node => [node.characterId, node]));
    nodes = nodes.map(node => updatedNodes.get(node.characterId) ?? node);
  }
  const links = hierarchy.links.filter(link => link.from !== characterId && link.to !== characterId);
  const next = { ...hierarchy, nodes, links };
  if (!alsoExclude) return next;
  const rules = membershipForOverride(hierarchy);
  return setHierarchyMembership(next, { ...rules, exclude: [...rules.exclude, characterId] });
}

function uniqueLinkId(link: Pick<HierarchyLink, 'from' | 'to' | 'kind'>, ids: ReadonlySet<string>): string {
  return uniqueId(asciiSlugify(`${link.kind}-${link.from}-${link.to}`), ids);
}

function linkConflicts(a: HierarchyLink, b: Pick<HierarchyLink, 'from' | 'to' | 'kind'>): boolean {
  return a.kind === b.kind && ((a.from === b.from && a.to === b.to)
    || (a.kind === 'lateral' && a.from === b.to && a.to === b.from));
}

export function addLink(
  hierarchy: HierarchyData,
  input: { from: string; to: string; kind: HierarchyLinkKind; label?: string; color?: string },
): { hierarchy: HierarchyData; link: HierarchyLink | null } {
  const { from, to, kind } = input;
  if (from === to || !hierarchy.nodes.some(node => node.characterId === from)
    || !hierarchy.nodes.some(node => node.characterId === to)
    || hierarchy.links.some(link => linkConflicts(link, input))) {
    return { hierarchy, link: null };
  }
  const id = uniqueLinkId(input, new Set(hierarchy.links.map(link => link.id)));
  const label = toText(input.label);
  const color = toColor(input.color);
  const link = { id, from, to, kind, ...(label ? { label } : {}), ...(color ? { color } : {}) };
  return { hierarchy: { ...hierarchy, links: [...hierarchy.links, link] }, link };
}

export function updateLink(
  hierarchy: HierarchyData,
  linkId: string,
  patch: { label?: string; kind?: HierarchyLinkKind; color?: string; swapDirection?: boolean },
): HierarchyData {
  const existing = hierarchy.links.find(link => link.id === linkId);
  if (!existing) return hierarchy;
  const from = patch.swapDirection ? existing.to : existing.from;
  const to = patch.swapDirection ? existing.from : existing.to;
  const kind = patch.kind ?? existing.kind;
  const label = patch.label === undefined ? existing.label : toText(patch.label);
  const color = patch.color === undefined ? existing.color : toColor(patch.color);
  const link = { id: linkId, from, to, kind, ...(label ? { label } : {}), ...(color ? { color } : {}) };
  if ((from !== existing.from || to !== existing.to || kind !== existing.kind)
    && hierarchy.links.some(entry => entry.id !== linkId && linkConflicts(entry, link))) {
    return hierarchy;
  }
  return { ...hierarchy, links: hierarchy.links.map(entry => entry.id === linkId ? link : entry) };
}

export function removeLink(hierarchy: HierarchyData, linkId: string): HierarchyData {
  return { ...hierarchy, links: hierarchy.links.filter(link => link.id !== linkId) };
}

export function addChildFromProgenitor(
  hierarchy: HierarchyData,
  progenitorId: string,
  childId: string,
  options?: { targetTierId?: string; role?: string; linkLabel?: string; newTierName?: string },
): { hierarchy: HierarchyData; childTierId: string } {
  const progenitor = hierarchy.nodes.find(node => node.characterId === progenitorId);
  const child = hierarchy.nodes.find(node => node.characterId === childId);
  if (!progenitor || !childId || progenitorId === childId) {
    return { hierarchy, childTierId: child?.tierId ?? '' };
  }

  let next = hierarchy.membership ? includeHierarchyCharacter(hierarchy, childId) : hierarchy;
  let childTierId = child?.tierId;
  if (child) {
    if (options?.role !== undefined) next = updateNode(next, childId, { role: options.role });
  } else {
    const progenitorTierIndex = hierarchy.tiers.findIndex(tier => tier.id === progenitor.tierId);
    let tier = hierarchy.tiers.find(entry => entry.id === options?.targetTierId)
      ?? hierarchy.tiers[progenitorTierIndex + 1];
    if (!tier) {
      const added = addTier(next, options?.newTierName || `Tier ${next.tiers.length + 1}`);
      next = added.hierarchy;
      tier = added.tier;
    }
    childTierId = tier.id;
    next = placeNode(next, childId, tier.id, { role: options?.role });
  }
  next = addLink(next, { from: progenitorId, to: childId, kind: 'hierarchy', label: options?.linkLabel }).hierarchy;
  return { hierarchy: next, childTierId: childTierId ?? '' };
}

function hierarchyLinksByEndpoint(links: HierarchyLink[], endpoint: 'from' | 'to'): Map<string, HierarchyLink[]> {
  const grouped = new Map<string, HierarchyLink[]>();
  for (const link of links) {
    if (link.kind !== 'hierarchy') continue;
    const id = link[endpoint];
    const group = grouped.get(id);
    if (group) group.push(link);
    else grouped.set(id, [link]);
  }
  return grouped;
}

export function resolveNodeColor(hierarchy: HierarchyData, characterId: string): ResolvedNodeColor {
  const node = hierarchy.nodes.find(entry => entry.characterId === characterId);
  if (!node) return { color: null, source: 'default' };
  if (node.color) return { color: node.color, source: 'own' };

  const nodes = new Map(hierarchy.nodes.map(entry => [entry.characterId, entry]));
  const parents = hierarchyLinksByEndpoint(hierarchy.links, 'to');
  const visited = new Set([characterId]);
  const queue = [characterId];
  for (let i = 0; i < queue.length; i++) {
    for (const link of parents.get(queue[i]) ?? []) {
      if (visited.has(link.from)) continue;
      const ancestor = nodes.get(link.from);
      if (ancestor?.color) return { color: ancestor.color, source: 'inherited', inheritedFromId: ancestor.characterId };
      visited.add(link.from);
      queue.push(link.from);
    }
  }

  const tierColor = hierarchy.tiers.find(tier => tier.id === node.tierId)?.color;
  return tierColor ? { color: tierColor, source: 'tier' } : { color: null, source: 'default' };
}

export function getLineageHighlight(hierarchy: HierarchyData, characterId: string): {
  focusId: string;
  ancestors: Set<string>;
  descendants: Set<string>;
  lateral: Set<string>;
  linkIds: Set<string>;
} {
  const linkIds = new Set<string>();
  const walk = (from: 'from' | 'to', to: 'from' | 'to'): Set<string> => {
    const connections = hierarchyLinksByEndpoint(hierarchy.links, from);
    const visited = new Set([characterId]);
    for (const id of visited) {
      for (const link of connections.get(id) ?? []) {
        linkIds.add(link.id);
        visited.add(link[to]);
      }
    }
    visited.delete(characterId);
    return visited;
  };

  const ancestors = walk('to', 'from');
  const descendants = walk('from', 'to');
  const lateral = new Set<string>();
  for (const link of hierarchy.links) {
    if (link.kind !== 'lateral' || (link.from !== characterId && link.to !== characterId)) continue;
    lateral.add(link.from === characterId ? link.to : link.from);
    linkIds.add(link.id);
  }
  return { focusId: characterId, ancestors, descendants, lateral, linkIds };
}

function nodesByTier(hierarchy: HierarchyData): Map<string, HierarchyNode[]> {
  const groups = new Map(hierarchy.tiers.map(tier => [tier.id, [] as HierarchyNode[]]));
  for (const node of hierarchy.nodes) groups.get(node.tierId)?.push(node);
  for (const nodes of groups.values()) nodes.sort((a, b) => a.order - b.order);
  return groups;
}

export function autoOrderNodes(hierarchy: HierarchyData, visibleIds?: Set<string>): HierarchyData {
  const groups = nodesByTier(hierarchy);
  const tiers = hierarchy.tiers.map(tier => groups.get(tier.id) ?? []);
  const parents = hierarchyLinksByEndpoint(hierarchy.links, 'to');
  const children = hierarchyLinksByEndpoint(hierarchy.links, 'from');
  const visibleOrders = new Map<string, { tier: number; index: number }>();
  const isVisible = (node: HierarchyNode) => !visibleIds || visibleIds.has(node.characterId);
  const recordOrders = (nodes: HierarchyNode[], tier: number) => {
    nodes.filter(isVisible).forEach((node, index) => visibleOrders.set(node.characterId, { tier, index }));
  };
  tiers.forEach(recordOrders);

  const reorder = (tier: number, endpoint: 'from' | 'to') => {
    const links = endpoint === 'to' ? parents : children;
    const barycenters = new Map<string, number>();
    for (const node of tiers[tier]) {
      if (!isVisible(node)) continue;
      let sum = 0;
      let count = 0;
      for (const link of links.get(node.characterId) ?? []) {
        const other = visibleOrders.get(endpoint === 'to' ? link.from : link.to);
        if (!other || (endpoint === 'to' ? other.tier >= tier : other.tier <= tier)) continue;
        sum += other.index;
        count++;
      }
      if (count) barycenters.set(node.characterId, sum / count);
    }

    // Keep the slots of hidden nodes and nodes without relevant connections.
    const ordered = tiers[tier].filter(node => barycenters.has(node.characterId))
      .sort((a, b) => barycenters.get(a.characterId)! - barycenters.get(b.characterId)!);
    let index = 0;
    tiers[tier] = tiers[tier].map(node => barycenters.has(node.characterId) ? ordered[index++] : node);
    recordOrders(tiers[tier], tier);
  };

  for (let tier = 1; tier < tiers.length; tier++) reorder(tier, 'to');
  if (tiers.length) reorder(0, 'from');

  const ordered = new Map(tiers.flatMap(nodes => indexNodes(nodes).map(node => [node.characterId, node] as const)));
  return { ...hierarchy, nodes: hierarchy.nodes.map(node => ordered.get(node.characterId) ?? node) };
}

export function computeHierarchyLayout(hierarchy: HierarchyData, visibleCharacterIds?: Set<string>): HierarchyLayout {
  const groups = nodesByTier(hierarchy);
  const rows = hierarchy.tiers.map(tier =>
    (groups.get(tier.id) ?? []).filter(node => !visibleCharacterIds || visibleCharacterIds.has(node.characterId))
  );
  const rowWidths = rows.map(row => row.length
    ? row.length * HIERARCHY_CARD_WIDTH + (row.length - 1) * CARD_GAP_X
    : 0
  );
  const contentWidth = rowWidths.reduce((widest, width) => Math.max(widest, width), MIN_CONTENT_WIDTH);
  const tierWidth = HIERARCHY_TIER_LABEL_WIDTH + TIER_PADDING_X * 2 + contentWidth;
  const tierHeight = HIERARCHY_CARD_HEIGHT + TIER_PADDING_Y * 2;
  const tiers = hierarchy.tiers.map((tier, index) => ({
    tier, index, y: CANVAS_PADDING + index * (tierHeight + TIER_GAP_Y), height: tierHeight, width: tierWidth,
  }));
  const nodes = rows.flatMap((row, tierIndex) => {
    const startX = CANVAS_PADDING + HIERARCHY_TIER_LABEL_WIDTH + TIER_PADDING_X + (contentWidth - rowWidths[tierIndex]) / 2;
    return row.map((node, index) => ({
      node,
      tierIndex,
      x: startX + index * (HIERARCHY_CARD_WIDTH + CARD_GAP_X),
      y: tiers[tierIndex].y + TIER_PADDING_Y,
      width: HIERARCHY_CARD_WIDTH,
      height: HIERARCHY_CARD_HEIGHT,
    }));
  });
  return {
    tiers,
    nodes,
    nodeMap: new Map(nodes.map(node => [node.node.characterId, node])),
    width: tierWidth + CANVAS_PADDING * 2,
    height: CANVAS_PADDING * 2 + tiers.length * tierHeight + Math.max(0, tiers.length - 1) * TIER_GAP_Y,
  };
}
