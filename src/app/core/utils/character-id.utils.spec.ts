import {
  buildCharacterIdRemap, normalizeCharacterRelativePath, remapCharacterId,
  remapCharacterRoute, remapPlotBoardCharacterIds, remapProjectCharacterIds,
} from './character-id.utils';
import { ProjectMetadata } from '../interfaces/project.interface';
import { PlotBoard } from '../interfaces/plot-board.interface';

describe('character-id.utils', () => {
  it('builds unambiguous remaps, normalizes paths, and rewrites character routes', () => {
    const idMap = buildCharacterIdRemap([
      { id: 'id-a', relativePath: 'main-character/_alice.md' },
      { id: 'id-b', relativePath: '_bob.md' },
      { id: 'id-c', relativePath: 'dessir-galsea/dessir-galsea.md' },
      { id: 'id-d', relativePath: 'main/_dup.md' },
      { id: 'id-e', relativePath: 'side/_dup.md' },
    ]);
    expect(idMap.get('main-character/_alice.md')).toBe('id-a');
    expect(idMap.get('_alice.md')).toBe('id-a');
    expect(idMap.get('_bob.md')).toBe('id-b');
    expect(idMap.get('dessir-galsea')).toBe('id-c');
    expect(idMap.get('_dup.md')).toBeUndefined();
    expect(idMap.get('main/_dup.md')).toBe('id-d');

    expect(normalizeCharacterRelativePath('\\foo\\_a.md')).toBe('foo/_a.md');
    expect(remapCharacterId('foo\\_a.md', new Map([['foo/_a.md', 'id-a']]))).toBe('id-a');

    const lookup = (id: string) => (id === 'main/_a.md' ? 'stable' : undefined);
    expect(remapCharacterRoute('/character/main%2F_a.md', lookup)).toBe('/character/stable');
    expect(remapCharacterRoute('/character/main/_a.md?x=1', lookup)).toBe('/character/stable?x=1');
    expect(remapCharacterRoute('/characters', lookup)).toBe('/characters');
  });

  it('rewrites character IDs across project metadata and plot boards', () => {
    const metadata: ProjectMetadata = {
      projectName: 'Test', version: '1.0.0', categories: [], tags: [],
      casts: [{ id: 'c1', name: 'Main', characterIds: ['_alice.md', 'keep'] }],
      books: [{ id: 'b1', name: 'Book', color: '#000', povCharacterIds: ['_alice.md'] }],
      settings: { defaultCategory: 'main' },
      pinboards: [{
        id: 'pb-1', name: 'Default',
        nodes: [{ id: '_alice.md', name: 'Alice', position: { x: 0, y: 0 } }],
        edges: [{ id: 'e1', source: '_alice.md', target: 'keep', type: 'knows', label: '', color: '#fff' }],
      }],
      lastSession: { lastRoute: '/character/_alice.md' },
    };
    const idMap = new Map([['_alice.md', 'id-a']]);
    expect(remapProjectCharacterIds(metadata, idMap)).toBeTrue();
    expect(metadata.casts![0].characterIds).toEqual(['id-a', 'keep']);
    expect(metadata.books[0].povCharacterIds).toEqual(['id-a']);
    expect(metadata.pinboards?.[0].nodes[0].id).toBe('id-a');
    expect(metadata.pinboards?.[0].edges[0].source).toBe('id-a');
    expect(metadata.lastSession?.lastRoute).toBe('/character/id-a');
    expect(remapProjectCharacterIds(metadata, idMap)).toBeFalse();

    const board: PlotBoard = { threads: [{ id: 't1', name: 'A', characters: ['_alice.md', 'keep'] }], rows: [], cells: {}, cellMeta: {} };
    expect(remapPlotBoardCharacterIds(board, idMap)).toBeTrue();
    expect(board.threads[0].characters).toEqual(['id-a', 'keep']);
  });
});
