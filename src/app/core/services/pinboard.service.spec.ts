import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, EMPTY, of } from 'rxjs';
import { PinboardService } from './pinboard.service';
import { ProjectService } from './project.service';
import { CharacterService } from './character.service';
import { CastService } from './cast.service';
import { CastEditorSessionService } from './cast-editor-session.service';
import { LoggingService } from './logging.service';
import { Cast, Pinboard } from '../interfaces/project.interface';

describe('PinboardService & CastEditorSessionService', () => {
  let service: PinboardService;
  let cast: { id: string; name: string; pinboardId: string; characterIds: string[] };
  let updateCast: jasmine.Spy;
  let updatePinboard: jasmine.Spy;

  beforeEach(() => {
    cast = { id: 'cast1', name: 'Crew', pinboardId: 'board1', characterIds: [] };
    updateCast = jasmine.createSpy('updateCast').and.callFake(async (_id: string, u: { characterIds: string[] }) => Object.assign(cast, u));
    updatePinboard = jasmine.createSpy('updatePinboard').and.resolveTo();
    TestBed.configureTestingModule({ providers: [
      PinboardService,
      { provide: ProjectService, useValue: {
        currentProject$: of(null), getCurrentProject: () => ({ path: '/w', metadata: { pinboards: [] } }),
        getCurrentPinboard: () => ({ id: 'board1', nodes: [], edges: [] }), getDefaultCharacterStyle: () => 'default',
        updatePinboard, setCurrentPinboard: jasmine.createSpy('setCurrentPinboard').and.resolveTo(),
      } },
      { provide: CharacterService, useValue: {} },
      { provide: CastService, useValue: { getCastsSnapshot: () => [cast], updateCast } },
      { provide: CastEditorSessionService, useValue: { changes$: EMPTY, cast: null, board: null, updateData: () => {}, updateCast: () => {} } },
      { provide: LoggingService, useValue: { error: () => {}, warn: () => {}, info: () => {} } },
    ] });
    service = TestBed.inject(PinboardService);
  });

  it('filters deleted/former cast members without mutating saved data, and handles edge/pin CRUD', async () => {
    const board = {
      id: 'board1',
      nodes: ['c1', 'c2', 'deleted', 'former'].map(id => ({ id, name: id, position: { x: 10, y: 20 } })),
      edges: [{ id: 'valid', source: 'c1', target: 'c2' }, { id: 'del-e', source: 'c1', target: 'deleted' }, { id: 'f-e', source: 'c1', target: 'former' }],
    };
    spyOn(TestBed.inject(ProjectService), 'getCurrentPinboard').and.returnValue(board as any);
    cast.characterIds = ['c1', 'c2', 'deleted'];
    await service.switchPinboard('board1');

    const data = await service.getVisJsDataWithThumbnails([{ id: 'c1', name: 'Mara' }, { id: 'c2', name: 'Ivo' }, { id: 'former', name: 'Former' }]);
    expect(data.nodes.map(n => n.id)).toEqual(['c1', 'c2']);
    expect(data.edges.map(e => e.id)).toEqual(['valid']);
    expect(service.getCurrentPinboardDataSnapshot().nodes.length).toBe(4);
    expect(updatePinboard).not.toHaveBeenCalled();

    const restored = await service.getVisJsDataWithThumbnails([{ id: 'c1', name: 'Mara' }, { id: 'c2', name: 'Ivo' }, { id: 'deleted', name: 'Restored' }]);
    expect(restored.edges.map(e => e.id)).toEqual(['valid', 'del-e']);
    expect((await service.getVisJsDataWithThumbnails([])).nodes).toEqual([]);

    // Connections & pins CRUD
    const created = await service.createConnection({ source: 'c1', target: 'c2', label: 'knows', color: '#fff' } as any);
    expect((await service.updateConnection(created.id, { label: 'rivals', color: '#000' } as any))?.label).toBe('rivals');
    expect(await service.updateConnection('missing', { label: 'x' } as any)).toBeNull();
    expect(await service.deleteConnection(created.id)).toBeTrue();
    expect(await service.deleteConnection('missing')).toBeFalse();

    cast.characterIds = [];
    await service.addPin({ id: 'c1', name: 'Mara' });
    await service.addPin({ id: 'c1', name: 'Mara' });
    expect(updateCast).toHaveBeenCalledTimes(1);
    cast.characterIds = ['c1', 'c2'];
    await service.removePin('c1');
    expect(updateCast).toHaveBeenCalledWith('cast1', { characterIds: ['c2'] });
  });

  it('isolates pending membership, layout, connections, and view state in CastEditorSessionService until ended', async () => {
    const session = new CastEditorSessionService();
    const savedCast: Cast = { id: 'cast', name: 'Court', pinboardId: 'board', characterIds: ['a', 'b'] };
    const savedBoard: Pinboard = { id: 'board', name: 'Court', nodes: [{ id: 'a', name: 'A', position: { x: 10, y: 20 } }, { id: 'b', name: 'B', position: { x: 200, y: 0 } }], edges: [] };
    const project = { path: '/test', metadata: { lastSession: { lastPinboardId: 'board' } } };
    const write = jasmine.createSpy('write').and.resolveTo();
    const pins = TestBed.runInInjectionContext(() => new PinboardService(
      { currentProject$: new BehaviorSubject(project), getCurrentProject: () => project, getCurrentPinboard: () => savedBoard, updatePinboard: write } as any,
      {} as CharacterService, {} as CastService, session,
    ));

    session.begin(savedCast, savedBoard);
    await pins.addPin({ id: 'c', name: 'Carol', category: '' });
    await pins.createConnection({ source: 'a', target: 'b', label: 'allies', type: '', color: '#fff' });
    await pins.updatePinPosition('a', { x: 400, y: 300 });
    session.updateCast({ name: 'New Court', description: 'Pending', characterIds: ['a', 'b', 'c'] });
    expect([session.cast?.characterIds, session.board?.name, session.board?.nodes[0].position, session.board?.edges.length])
      .toEqual([['a', 'b', 'c'], 'New Court', { x: 400, y: 300 }, 1]);

    await pins.removePin('b');
    expect(session.board?.edges).toEqual([]);
    session.updateViewState({ zoomIndex: 3, viewPosition: { x: 100, y: 100 } });
    session.end();
    expect(session.cast).toBeNull();
    expect(pins.getCurrentPinboardDataSnapshot()).toEqual({ nodes: savedBoard.nodes, edges: savedBoard.edges });
    expect(savedBoard.viewState).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });
});
