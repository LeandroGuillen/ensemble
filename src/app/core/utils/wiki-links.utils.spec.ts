import { buildWikiLinkTargets, extractWikiLinks, resolveWikiLinkTarget, WikiLinkCollection, wikiLinkRecordName } from './wiki-links.utils';

describe('wiki-links.utils', () => {
  const characters = (targets: any[], folder = 'characters', secondary = false): WikiLinkCollection =>
    ({ targets, folder, route: secondary ? 'character-draft' : 'character', singular: secondary ? 'Draft' : 'Character', secondary });
  const houses: WikiLinkCollection = {
    targets: [{ id: 'house-id', name: 'Bulanco', relativePath: 'bulanco/bulanco.md' }],
    folder: 'houses', route: 'house', singular: 'House',
  };
  const locations: WikiLinkCollection = {
    targets: [{ id: 'location-id', name: 'Harbor', relativePath: '_harbor.md' }],
    folder: 'locations', route: 'location', singular: 'Location',
  };

  it('indexes preview names once and matches wikiLinkRecordName across edge targets', () => {
    let reads = 0;
    const many = Array.from({ length: 50 }, (_, i) => ({
      id: String(i), relativePath: `p-${i}/p-${i}.md`, aliases: [`Alias#${i}`],
      get name() { reads++; return `Person#${i}`; },
    }));
    const indexed = buildWikiLinkTargets([characters(many)]);
    reads = 0;
    expect(indexed.recordName('Person#49#Heading')).toBe('Person#49');
    expect(indexed.recordName('Alias#49#Heading')).toBe('Alias#49');
    expect(indexed.recordName('Missing#Heading')).toBeUndefined();
    expect(reads).toBe(0);

    const cols = [
      characters([{ id: 'a', name: 'Unit#7', relativePath: 'unit/unit.md', aliases: ['Seven#7'] }, { id: 'b', name: 'Unit#7', relativePath: 'other/other.md' }, { id: 'c', name: 'Seven', relativePath: 'seven/seven.md' }]),
      houses,
      characters([{ id: 'd', name: 'Draft#1', relativePath: '@drafts/d/d.md', aliases: ['Seven#7'] }], 'characters', true),
      { ...houses, folder: 'characters/nested', targets: [] },
    ];
    const { recordName } = buildWikiLinkTargets(cols);
    for (const target of ['Unit#7', 'Unit#7#Heading', 'Seven#7', 'Seven#Heading', './CHARACTERS\\unit\\unit.md#Heading', 'characters/nested/unit/unit', '@drafts/d/d#Heading', 'Draft#1', 'houses/Bulanco', 'Missing#Heading', '', '#Heading']) {
      expect(recordName(target)).withContext(target).toBe(wikiLinkRecordName(target, cols));
    }
  });

  it('resolves names, paths, separators, missing creation routes, ambiguity, and suggestions', () => {
    const harbor = { id: 'harbor-id', name: 'Grey Harbor', relativePath: 'grey-harbor/grey-harbor.md' };
    const woods = { id: 'woods-id', name: 'Woods', relativePath: 'north/_woods.md' };
    const otherWoods = { ...woods, id: 'other', relativePath: 'south/_woods.md' };
    const idOf = (target: string, cols: WikiLinkCollection[]) => {
      const link = resolveWikiLinkTarget(target, cols);
      return link.state === 'resolved' ? link.id : link.state;
    };

    for (const target of ['Grey Harbor', 'grey harbor', 'grey-harbor', 'grey-harbor.md', 'grey-harbor/grey-harbor.md', 'characters/grey-harbor/grey-harbor.md']) {
      expect(idOf(target, [characters([harbor])])).withContext(target).toBe('harbor-id');
    }
    expect(idOf('places/north/_woods.md', [characters([woods], 'places')])).toBe('woods-id');
    expect(idOf('world\\places\\_harbor.md', [characters([]), { ...locations, folder: 'world/places' }])).toBe('location-id');

    expect(idOf('Woods', [characters([woods, otherWoods])])).toBe('ambiguous');
    expect(idOf('Woods#History', [characters([woods, otherWoods])])).toBe('ambiguous');
    expect(idOf('north/_woods', [characters([woods, otherWoods])])).toBe('woods-id');
    const all = [characters([{ id: 'char-id', name: 'Bulanco', relativePath: 'bulanco/bulanco.md' }]), houses, locations];
    expect(idOf('Bulanco', all)).toBe('ambiguous');
    expect(idOf('houses/bulanco/bulanco.md', all)).toBe('house-id');
    expect(idOf('characters/bulanco/bulanco', all)).toBe('char-id');

    const cols = [characters([{ id: 'ben', name: 'Ben', aliases: ['Benny'], relativePath: 'ben/ben.md' }]), houses, locations];
    const { resolve, suggestions } = buildWikiLinkTargets(cols);
    expect(resolve('Cove & Bay?fromLink=0').href).toBe('#/character?name=Cove%20%26%20Bay%3FfromLink%3D0&fromLink=1');
    expect(resolve('houses/new-house/new-house.md').href).toBe('#/house?name=new-house&fromLink=1');
    expect(resolve('locations/_cove.md').href).toBe('#/location?name=_cove&fromLink=1');
    expect(buildWikiLinkTargets([houses, characters([])]).resolve('Missing').href).toBe('#/house?name=Missing&fromLink=1');
    expect(suggestions.map(s => [s.label, s.target, s.detail])).toEqual([
      ['Ben', 'Ben', 'Character'], ['Benny', 'Ben', '→ Ben'], ['Bulanco', 'Bulanco', 'House'], ['Harbor', 'Harbor', 'Location'],
    ]);
  });

  it('handles primary vs secondary (drafts), duplicate suggestions, and heading/block fragments', () => {
    const { resolve, suggestions } = buildWikiLinkTargets([
      characters([{ id: 'ash', name: 'Ash', relativePath: 'ash/ash.md' }]),
      characters([{ id: 'ash-draft', name: 'Ash', relativePath: '@drafts/ash/ash.md' }], 'characters', true),
    ]);
    expect(resolve('Ash')).toEqual(jasmine.objectContaining({ state: 'resolved', href: '#/character/ash' }));
    expect(resolve('@drafts/ash/ash')).toEqual(jasmine.objectContaining({ state: 'resolved', href: '#/character-draft/ash-draft' }));
    expect(suggestions.map(s => s.target)).toEqual(['Ash', 'characters/@drafts/ash/ash']);
    expect(resolve('characters/@drafts/new/new').href).toBe('#/character?name=new&fromLink=1');
    expect(buildWikiLinkTargets([characters([], 'characters', true), characters([])]).resolve('Missing').href).toBe('#/character?name=Missing&fromLink=1');

    expect(buildWikiLinkTargets([characters([
      { id: 'a', name: 'Ash', relativePath: 'ash/ash.md' }, { id: 'b', name: 'Ash', relativePath: 'ash-2/ash-2.md' },
    ])]).suggestions.map(s => s.target)).toEqual(['characters/ash/ash', 'characters/ash-2/ash-2']);

    const headings = buildWikiLinkTargets([characters([{ id: 'mara', name: 'Mara Vell', relativePath: 'mara.md' }])]);
    for (const fragment of ['History', '^block']) {
      for (const label of ['', '|the keeper']) {
        const [span] = extractWikiLinks(`[[Mara Vell#${fragment}${label}]]`);
        expect(headings.resolve(span.target)).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'mara', fragment }));
      }
    }
    expect(headings.resolve('#Local').state).toBe('ambiguous');
    expect(headings.resolve('#^block').state).toBe('ambiguous');
  });

  it('handles names containing #, |, [ or ] without confusing them with heading links', () => {
    const unit7 = { id: 'unit-7', name: 'Unit #7', relativePath: 'unit-7/unit-7.md' };
    const unit = { id: 'unit', name: 'Unit', relativePath: 'unit/unit.md' };
    const { suggestions, resolve } = buildWikiLinkTargets([characters([
      unit7, unit,
      { id: 'pipe', name: 'A|B', relativePath: 'a-b/a-b.md' },
      { id: 'bracket', name: 'Subject [12]', relativePath: 'subject-12/subject-12.md' },
    ])]);
    expect(suggestions.map(s => [s.label, s.target])).toEqual([
      ['Unit #7', 'characters/unit-7/unit-7'], ['Unit', 'Unit'],
      ['A|B', 'characters/a-b/a-b'], ['Subject [12]', 'characters/subject-12/subject-12'],
    ]);
    for (const s of suggestions) {
      const inserted = `[[${s.target}|${s.label.replace(/[\[\]]/g, '')}]]`;
      const [span] = extractWikiLinks(inserted);
      expect(span.end).toBe(inserted.length);
      expect(resolve(span.target).state).toBe('resolved');
    }
    expect(resolve('unit #7')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'unit-7' }));
    expect(resolve('unit #7').fragment).toBeUndefined();
    expect(resolve('Unit #7#Origins')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'unit-7', fragment: 'Origins' }));
    expect(resolve('Unit#Origins')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'unit', fragment: 'Origins' }));

    const cross = buildWikiLinkTargets([characters([unit]), { ...locations, targets: [{ ...unit7, id: 'loc-7', relativePath: '_unit-7.md' }] }]);
    expect(cross.resolve('Unit #7')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'loc-7', href: '#/location/loc-7' }));
    expect(buildWikiLinkTargets([characters([unit])]).resolve('Unit #7')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'unit', fragment: '7' }));
  });

  it('applies alias resolution and canonical-over-alias fallback precedence across collections', () => {
    for (const route of ['character', 'location', 'house']) {
      const cols = [{ folder: `${route}s`, route, singular: route, targets: [{ id: 'one', name: 'New', relativePath: 'new.md', aliases: ['Old'] }] }];
      expect(resolveWikiLinkTarget('Old#History', cols)).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'one', fragment: 'History' }));
      cols[0].targets.push({ id: 'two', name: 'Two', relativePath: 'two.md', aliases: ['Old'] });
      expect(resolveWikiLinkTarget('Old', cols).state).toBe('ambiguous');
    }

    const ilse = { id: 'ilse', name: 'Ilse', relativePath: 'ilse/ilse.md' };
    const other = { id: 'other', name: 'Other', relativePath: 'other/other.md', aliases: ['Ilse', 'ilse/ilse', 'Ilse#History'] };
    const links = buildWikiLinkTargets([characters([ilse, other])]);
    for (const target of ['Ilse', 'ilse/ilse', 'characters/ilse/ilse.md', 'Ilse#History']) {
      expect(links.resolve(target)).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'ilse' }));
    }
    expect(links.resolve('Ilse#History').fragment).toBe('History');

    for (const route of ['house', 'location']) {
      const named: WikiLinkCollection = { folder: `${route}s`, route, singular: route, targets: [{ id: 'named', name: 'Ilse', relativePath: 'named.md' }] };
      for (const cols of [[characters([other]), named], [named, characters([other])]]) {
        expect(buildWikiLinkTargets(cols).resolve('Ilse')).toEqual(jasmine.objectContaining({ state: 'resolved', id: 'named', route }));
      }
    }

    const draft = { ...ilse, id: 'draft', relativePath: '@drafts/ilse/ilse.md' };
    expect(buildWikiLinkTargets([characters([other]), characters([draft], 'characters', true)]).resolve('Ilse').id).toBe('draft');
    expect(buildWikiLinkTargets([characters([ilse, other]), characters([draft], 'characters', true)]).resolve('Ilse').id).toBe('ilse');
    expect(buildWikiLinkTargets([characters([other]), characters([{ ...draft, name: 'Draft', relativePath: '@drafts/draft/draft.md', aliases: ['Ilse'] }], 'characters', true)]).resolve('Ilse').id).toBe('other');
  });
});
