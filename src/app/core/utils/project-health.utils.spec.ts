import { checkProjectHealth, HealthSnapshot } from './project-health.utils';
import { Character } from '../interfaces/character.interface';
import { ProjectMetadata } from '../interfaces/project.interface';

const character = (id: string, changes: Partial<Character> = {}): Character => ({
  id, name: id, category: '', tags: [], books: [], prompts: [], content: '',
  created: new Date(), modified: new Date(), filePath: `/project/${id}.md`, relativePath: `${id}/${id}.md`, ...changes,
});
const snapshot = (): HealthSnapshot => ({
  metadata: { books: [], pinboards: [], settings: { defaultCharacterStyle: 'ink' } } as unknown as ProjectMetadata,
  characters: [], drafts: [], locations: [], houses: [], casts: [], boards: [], documents: [],
});

describe('project-health.utils', () => {
  it('reports broken/ambiguous wiki links, custom house folder resolution, duplicate names/aliases, and missing portraits', () => {
    const data = snapshot();
    data.housesFolder = 'noble-houses';
    data.characters = [
      character('one', { name: 'Mara', aliases: ['First', 'Grey', 'Mara'], thumbnails: { default: 'x.png' }, content: '[[First]] [[Ghost]] [[Twin]] `[[Code]]` ![[image]]' }),
      character('two', { name: 'Twin', aliases: ['grey'], thumbnails: { ink: 'x.png' } }),
      character('three', { name: 'Twin', thumbnails: { ink: 'x.png' } }),
      character('four', { name: ' mara ', thumbnails: { ink: 'x.png' } }),
      character('five', { name: 'Grey', thumbnails: { ink: 'x.png' } }),
    ];
    data.drafts = [character('draft', { name: 'First', draft: true, thumbnails: { ink: 'x.png' } })];
    data.houses = [{ id: 'house', name: 'House Vell', relativePath: 'vell/vell.md', content: '', characterIds: [], leadership: [] } as any];
    data.documents = [{ name: 'Note', content: 'See [[noble-houses/vell/vell]].', route: ['/note'] }];

    const findings = checkProjectHealth(data);
    expect(findings.filter(f => f.group === 'Wiki links').map(f => f.message)).toEqual(['Unresolved link: Ghost', 'Ambiguous link: Twin']);
    expect(findings.filter(f => f.group === 'Duplicate names and aliases').length).toBeGreaterThanOrEqual(5);
    expect(findings.filter(f => f.group === 'Missing portraits').map(f => f.route[1])).toEqual(['one']);
  });

  it('detects orphaned IDs across houses, casts, pinboards, boards, and books with fix/manual handling', () => {
    const data = snapshot();
    data.characters = [character('alive', { thumbnails: { ink: '[[p.png]]' } })];
    data.casts = [{ id: 'cast', name: 'Cast', characterIds: ['alive', 'gone'], pinboardId: 'board' }];
    data.houses = [
      { id: 'h1', name: 'H1', relativePath: 'h1.md', content: '', characterIds: ['gone'], leadership: [{ id: 'r1', characterIds: ['alive', 'gone'], notes: '', books: [] }], seatId: 'lost' } as any,
      { id: 'h2', name: 'H2', relativePath: 'h2.md', content: '', characterIds: [], leadership: [{ id: 'r2', characterIds: ['gone'], notes: 'History', books: [] }] } as any,
    ];
    data.metadata.books = [{ id: 'book', name: 'Book', color: '', povCharacterIds: ['gone'] }];
    data.metadata.pinboards = [
      { id: 'board', name: 'Board', nodes: [{ id: 'alive' } as any, { id: 'gone' } as any], edges: [{ id: 'edge', source: 'alive', target: 'gone' } as any] },
      { id: 'unowned', name: 'Unowned', nodes: [{ id: 'gone' } as any], edges: [] },
    ];
    data.boards = [{ path: 'story.pinboard.md', board: { threads: [{ id: 't', name: 'T', characters: ['gone'] }], rows: [], cells: {}, cellMeta: {} } }];

    const orphans = checkProjectHealth(data).filter(f => f.group === 'Orphaned IDs');
    expect(orphans.length).toBe(10);
    const manual = orphans.find(f => f.route.join('/') === '/house/h2')!;
    expect(manual.fix).toBeUndefined();
    expect(manual.message).toContain('replacement head');
    const unowned = orphans.find(f => f.route.join('/') === '/project-health/pinboard/unowned')!;
    expect(unowned.fix).toBeDefined();
    expect(orphans.filter(f => f !== manual).every(f => !!f.fix)).toBeTrue();
  });
});
