import { CastService } from './cast.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { UndoDeleteService } from './undo-delete.service';
import { Project, Pinboard } from '../interfaces/project.interface';

describe('CastService', () => {
  let service: CastService;
  let project: Project;
  let files: Map<string, string>;
  let dirs: Set<string>;
  let stageCalls: any[];
  let restoreCalls: string[];
  let deleteDirCalls: string[];
  let undoRegister: jasmine.Spy;
  let showError: jasmine.Spy;
  let electron: any;
  let projects: any;

  const board = (id: string, name = 'Court'): Pinboard => ({
    id, name,
    nodes: [{ id: 'a', name: 'Alice', position: { x: 50, y: 75 } }, { id: 'b', name: 'Bob', position: { x: 200, y: 100 } }],
    edges: [{ id: 'e1', source: 'a', target: 'b', type: '', label: 'allies', color: '#fff' }],
    viewState: { zoomIndex: 2, viewPosition: { x: 10, y: 20 } },
  });

  beforeEach(() => {
    files = new Map(); dirs = new Set(); stageCalls = []; restoreCalls = []; deleteDirCalls = [];
    undoRegister = jasmine.createSpy('register'); showError = jasmine.createSpy('showError');
    project = { path: '/project', metadata: { projectName: 'T', version: '1', categories: [], tags: [], books: [], settings: { defaultCategory: '' }, pinboards: [] } };
    const staged = new Map<string, string>();
    const listChild = (set: Iterable<string>, p: string) => [...set].filter(i => i.startsWith(`${p}/`) && !i.slice(p.length + 1).includes('/')).map(i => i.slice(p.length + 1));

    electron = {
      fileExists: async (p: string) => files.has(p) || dirs.has(p),
      createDirectory: async (p: string) => { dirs.add(p); return { success: true }; },
      writeFileAtomic: async (p: string, c: string) => { files.set(p, c); return { success: true }; },
      readFile: async (p: string) => ({ success: files.has(p), content: files.get(p) }),
      readDirectoryFiles: async (p: string) => ({ success: true, directories: listChild(dirs, p), files: listChild(files.keys(), p) }),
      deleteDirectoryRecursive: async (p: string) => { deleteDirCalls.push(p); dirs.delete(p); return { success: true }; },
      stageForTrash: async (projectPath: string, targetPath: string, meta: any) => {
        stageCalls.push({ projectPath, targetPath, meta }); staged.set('tok-cast', targetPath); dirs.delete(targetPath);
        for (const f of [...files.keys()]) if (f.startsWith(`${targetPath}/`)) files.delete(f);
        return { success: true, token: 'tok-cast', expiresAt: Date.now() + 15000 };
      },
      restoreFromTrash: async (t: string) => { restoreCalls.push(t); const f = staged.get(t); if (f) { dirs.add(f); staged.delete(t); } return { success: true }; },
    };
    projects = {
      getCurrentProject: () => project, getCastsFolderPath: () => '/project/casts', getPinboards: () => project.metadata.pinboards || [],
      updateMetadata: async (u: Partial<Project['metadata']>) => Object.assign(project.metadata, u),
      deletePinboard: async (id: string) => { project.metadata.pinboards = project.metadata.pinboards?.filter(i => i.id !== id); },
      restorePinboard: async (p: Pinboard) => { const b = project.metadata.pinboards || []; if (!b.some(i => i.id === p.id)) project.metadata.pinboards = [...b, p]; },
    };
    service = new CastService(electron as unknown as ElectronService, projects as unknown as ProjectService,
      { error: () => {}, warn: () => {} } as unknown as LoggingService, { showError } as unknown as NotificationService, { register: undoRegister } as unknown as UndoDeleteService);
  });

  it('browses read-only projects without writes/migrations and repairs health orphans cleanly', async () => {
    project.readOnly = true; project.metadata.pinboards = [board('legacy')];
    const mkdir = spyOn(electron, 'createDirectory').and.resolveTo({ success: false, error: 'EACCES' });
    const write = spyOn(electron, 'writeFileAtomic').and.resolveTo({ success: false, error: 'EACCES' });
    await service.loadCasts('/project');
    dirs.add('/project/casts'); dirs.add('/project/casts/court');
    files.set('/project/casts/court/description.md', 'Court desc');
    project.metadata.casts = [{ id: 'old-id', name: 'court', characterIds: ['a'] }];
    await service.forceReloadCasts();
    expect(service.getCastsSnapshot()[0].description).toBe('Court desc');
    expect(mkdir).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled();

    project.readOnly = false; project.metadata.pinboards = []; write.and.callThrough();
    files.set('/project/casts/casts.json', JSON.stringify({ version: 1, casts: [{ id: 'court', name: 'Court', characterIds: ['alive', 'gone'], pinboardId: 'missing' }] }));
    expect((await service.readHealthSnapshot())[0].characterIds).toEqual(['alive', 'gone']);
    await service.removeOrphanedId('court', 'Members', 'gone');
    await service.removeOrphanedId('court', 'Pinboard', 'missing');
    expect(JSON.parse(files.get('/project/casts/casts.json')!).casts[0]).toEqual({ id: 'court', name: 'Court', characterIds: ['alive'] });
  });

  it('migrates legacy boards once (even across concurrent reloads), disambiguates names, and updates member connections', async () => {
    project.metadata.pinboards = [board('legacy'), board('second', 'Other')];
    await Promise.all([service.loadCasts(project.path), service.loadCasts(project.path)]);
    const first = service.getCastsSnapshot().find(c => c.pinboardId === 'legacy')!;
    await service.updateCast(first.id, { characterIds: ['a', 'c'] });
    const updated = project.metadata.pinboards!.find(b => b.id === 'legacy')!;
    expect(updated.nodes.map(n => n.id)).toEqual(['a', 'c']);
    expect(updated.edges).toEqual([]);
    expect(project.metadata.pinboards!.find(b => b.id === 'second')).toEqual(board('second', 'Other'));

    project.metadata.pinboards!.push(board('legacy-2', 'Court'));
    let reload: Promise<void> | null = null;
    const origMkdir = electron.createDirectory;
    electron.createDirectory = async (p: string) => { if (!reload && p.startsWith('/project/casts/court')) reload = service.forceReloadCasts(); return origMkdir(p); };
    await service.forceReloadCasts();
    if (reload) await reload;
    expect(service.getCastsSnapshot().map(c => c.name).sort()).toEqual(['Court', 'Court (2)', 'Other']);
  });

  it('stages deletes with Undo, dot-id sanitization, namesake conflict checks, and rollback/sticky-error fallbacks', async () => {
    await service.loadCasts(project.path);
    expect(service.getCastsSnapshot()).toEqual([]);
    const cast = await service.createCast({ name: 'New', characterIds: ['a', 'b'] });
    await service.deleteCast(cast.id);
    expect(deleteDirCalls).toEqual([]);
    expect(undoRegister).toHaveBeenCalledWith('tok-cast', jasmine.objectContaining({ kind: 'cast', recordId: cast.id }));

    const one = await service.createCast({ name: 'Court', characterIds: ['a'] });
    const two = await service.createCast({ name: 'Court', characterIds: ['b'] });
    (two as any).id = 'cast.court';
    (service as any).castsSubject.next([one, { ...two, name: 'Court' }]);
    await service.deleteCast('cast.court');
    expect(stageCalls[1].meta.recordId).toBe('cast_court');
    const entry = undoRegister.calls.mostRecent().args[1];
    expect(entry.hasConflict()).toBeFalse();
    (service as any).castsSubject.next([...service.getCastsSnapshot(), { ...one, id: 'cast-new', name: 'court' }]);
    expect(entry.hasConflict()).toBeTrue();

    // Rollbacks: staging failure, casts.json failure, deletePinboard failure, restore failure -> Undo -> sticky error
    const keep = await service.createCast({ name: 'Keep', characterIds: ['a'] });
    const origStage = electron.stageForTrash, origWrite = electron.writeFileAtomic, origDelBoard = projects.deletePinboard;

    electron.stageForTrash = async () => ({ success: false, error: 'nope' });
    await expectAsync(service.deleteCast(keep.id)).toBeRejected();
    expect(showError).toHaveBeenCalledWith(`Couldn't delete "Keep": nope. Nothing was changed.`);
    electron.stageForTrash = origStage;

    electron.writeFileAtomic = async (p: string, c: string) => p.endsWith('casts.json') ? { success: false, error: 'disk full' } : origWrite(p, c);
    await expectAsync(service.deleteCast(keep.id)).toBeRejected();
    expect(restoreCalls).toContain('tok-cast'); expect(dirs.has(keep.folderPath!)).toBeTrue();

    electron.writeFileAtomic = origWrite;
    projects.deletePinboard = async () => { throw new Error('pb fail'); };
    await expectAsync(service.deleteCast(keep.id)).toBeRejected();
    expect(project.metadata.pinboards!.some(b => b.id === keep.pinboardId)).toBeTrue();
    projects.deletePinboard = origDelBoard;

    electron.writeFileAtomic = async (p: string, c: string) => p.endsWith('casts.json') ? { success: false, error: 'disk full' } : origWrite(p, c);
    electron.restoreFromTrash = async () => ({ success: false, error: 'blocked' });
    undoRegister.calls.reset();
    await expectAsync(service.deleteCast(keep.id)).toBeRejected();
    expect(undoRegister).toHaveBeenCalledWith('tok-cast', jasmine.objectContaining({ name: 'Keep' }));

    undoRegister.and.throwError('boom');
    await expectAsync(service.deleteCast(keep.id)).toBeRejected();
    expect(showError).toHaveBeenCalledWith(jasmine.stringMatching(/\.ensemble-trash\//), 0);
  });
});
