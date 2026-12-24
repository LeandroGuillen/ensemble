import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { LocationService } from './location.service';
import { PortraitCacheService } from './portrait-cache.service';
import { ElectronService } from './electron.service';
import { ProjectService } from './project.service';
import { FileWatcherService } from './file-watcher.service';
import { LoggingService } from './logging.service';
import { NotificationService } from './notification.service';
import { ReferenceCleanupService } from './reference-cleanup.service';
import { UndoDeleteService } from './undo-delete.service';
import { Project } from '../interfaces/project.interface';
import { LOCATION_TYPES, LocationFormData } from '../interfaces/location.interface';

describe('LocationService', () => {
  let service: LocationService;
  let electron: jasmine.SpyObj<ElectronService>;
  let projectService: jasmine.SpyObj<ProjectService>;
  let project$: BehaviorSubject<Project | null>;
  let notifications: jasmine.SpyObj<NotificationService>;
  let undoDelete: jasmine.SpyObj<UndoDeleteService>;
  let cleanup: jasmine.SpyObj<ReferenceCleanupService>;
  let files: Map<string, string>;

  const createProject = (): Project => ({
    path: '/test/project',
    metadata: {
      projectName: 'Test Project',
      version: '1.0.0',
      categories: [{ id: 'setting', name: 'Setting', color: '#F00' }],
      tags: [{ id: 'coastal', name: 'Coastal', color: '#00F' }],
      casts: [],
      books: [{ id: 'n23', name: 'Book 23', color: '#0F0' }],
      settings: { defaultCategory: 'setting' },
    },
  });

  const form = (over: Partial<LocationFormData> = {}): LocationFormData => ({
    name: 'Grey Harbor',
    books: [],
    content: 'A foggy port city.',
    ...over,
  });

  const norm = (p: string) => p.replace(/\\/g, '/');

  beforeEach(() => {
    files = new Map();
    project$ = new BehaviorSubject<Project | null>(null);
    electron = jasmine.createSpyObj('ElectronService', [
      'fileExists', 'createDirectory', 'readDirectoryRecursive', 'readFile', 'writeFileAtomic',
      'moveDirectory', 'deleteFile', 'stageForTrash', 'restoreFromTrash', 'getFileStats', 'getImageAsDataUrl',
    ]);
    electron.getFileStats.and.resolveTo({
      success: true,
      stats: { mtime: new Date('2024-01-02T00:00:00Z'), ctime: new Date('2024-01-01T00:00:00Z') },
    });
    electron.fileExists.and.callFake(async p => norm(p) === '/test/project/locations' ? files.size > 0 : files.has(norm(p)));
    electron.createDirectory.and.resolveTo({ success: true });
    electron.readDirectoryRecursive.and.callFake(async (root: string) => ({
      success: true,
      files: [...files.keys()].filter(k => k.startsWith(`${norm(root)}/`))
        .map(k => ({ absolutePath: k, relativePath: k.slice(norm(root).length + 1) })),
    }));
    electron.readFile.and.callFake(async p =>
      files.has(norm(p)) ? { success: true, content: files.get(norm(p))! } : { success: false, error: 'ENOENT' }
    );
    electron.writeFileAtomic.and.callFake(async (p, content) => { files.set(norm(p), content); return { success: true }; });
    electron.moveDirectory.and.callFake(async (from, to) => {
      const s = norm(from), d = norm(to);
      if (s === d) return { success: true };
      if (files.has(d)) return { success: false, error: `Destination already exists: ${to}` };
      if (!files.has(s)) return { success: false, error: 'Source missing' };
      files.set(d, files.get(s)!);
      files.delete(s);
      return { success: true };
    });
    electron.deleteFile.and.callFake(async p => { files.delete(norm(p)); return { success: true }; });
    electron.stageForTrash.and.callFake(async (_project, target) => {
      files.delete(norm(target));
      return { success: true, token: 'tok-loc', expiresAt: Date.now() + 15000 };
    });
    electron.restoreFromTrash.and.resolveTo({ success: true });

    projectService = jasmine.createSpyObj('ProjectService', ['getCurrentProject', 'getLocationsFolderPath'], { currentProject$: project$ });
    projectService.getCurrentProject.and.returnValue(createProject());
    projectService.getLocationsFolderPath.and.returnValue('/test/project/locations');

    notifications = jasmine.createSpyObj('NotificationService', ['showError']);
    undoDelete = jasmine.createSpyObj('UndoDeleteService', ['register', 'dismissAll']);
    cleanup = jasmine.createSpyObj('ReferenceCleanupService', ['clearLocationReferences', 'restoreLocationReferences', 'rememberPromptLinkName']);
    cleanup.rememberPromptLinkName.and.resolveTo();
    cleanup.clearLocationReferences.and.resolveTo({ locationId: '', seats: [] });
    cleanup.restoreLocationReferences.and.resolveTo({ restored: 0, skipped: [] });

    TestBed.configureTestingModule({
      providers: [
        LocationService,
        { provide: ElectronService, useValue: electron },
        { provide: ProjectService, useValue: projectService },
        { provide: FileWatcherService, useValue: { fileChanges$: new BehaviorSubject(null) } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'error', 'warn']) },
        { provide: NotificationService, useValue: notifications },
        { provide: UndoDeleteService, useValue: undoDelete },
        { provide: ReferenceCleanupService, useValue: cleanup },
      ],
    });
    service = TestBed.inject(LocationService);
  });

  it('handles read-only browsing, readHealthSnapshot without writes, and loadLocations creating missing dir or assigning IDs', async () => {
    // Read-only with missing folder never creates dir.
    projectService.getCurrentProject.and.returnValue({ ...createProject(), readOnly: true });
    electron.createDirectory.and.resolveTo({ success: false, error: 'EACCES' });
    await service.loadLocations('/test/project');
    expect(electron.createDirectory).not.toHaveBeenCalled();

    // Writable missing folder creates dir.
    projectService.getCurrentProject.and.returnValue(createProject());
    electron.createDirectory.and.resolveTo({ success: true });
    await service.forceReloadLocations();
    expect(electron.createDirectory).toHaveBeenCalledWith('/test/project/locations');

    // Health snapshot reads without persisting IDs or publishing.
    files.set('/test/project/locations/_harbor.md', '---\nname: Harbor\nbooks: []\ncreated: 2025-01-01\nmodified: 2025-01-01\n---\n[[Gone]]');
    const health = await service.readHealthSnapshot();
    expect(health.length).toBe(1);
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
    expect(service.getLocationsSnapshot()).toEqual([]);

    // loadLocations assigns and persists missing IDs.
    await service.forceReloadLocations();
    const loaded = service.getLocationsSnapshot();
    expect(loaded.length).toBe(1);
    expect(loaded[0].id).toBeTruthy();
    expect(loaded[0].type).toBeUndefined();
    expect(electron.writeFileAtomic).toHaveBeenCalled();

    // Refresh reads every picture again; a location added outside the app does not.
    const invalidateAll = spyOn(TestBed.inject(PortraitCacheService), 'invalidateAll');
    files.set('/test/project/locations/_mill.md', '---\nid: mill\nname: Mill\nbooks: []\n---\n');
    await (service as any).handleFileChange({ type: 'add', path: '/test/project/locations/_mill.md', filename: '_mill.md' });
    expect(service.getLocationById('mill')?.name).toBe('Mill');
    expect(invalidateAll).not.toHaveBeenCalled();
    await service.forceReloadLocations();
    expect(invalidateAll).toHaveBeenCalledTimes(1);
  });

  it('round-trips every location type, destinationMapId, mapIcon, aliases, and rejects unknown books', async () => {
    await expectAsync(service.createLocation(form({ books: ['missing-book'] }))).toBeRejected();

    for (const t of LOCATION_TYPES) {
      files.clear();
      const created = await service.createLocation(form({ type: t.value }));
      await service.forceReloadLocations();
      expect(service.getLocationById(created.id)?.type).toBe(t.value);
    }

    files.clear();
    const created = await service.createLocation(form({ type: 'building', mapIcon: 'crown', destinationMapId: 'city-map' }));
    await service.updateLocation(created.id, { aliases: ['Old Harbor'] });
    await service.forceReloadLocations();
    const reloaded = service.getLocationById(created.id)!;
    expect(reloaded.type).toBe('building');
    expect(reloaded.mapIcon).toBe('crown');
    expect(reloaded.destinationMapId).toBe('city-map');
    expect(reloaded.aliases).toEqual(['Old Harbor']);

    // Unrelated edit preserves fields; setting undefined removes them from frontmatter.
    const edited = await service.updateLocation(created.id, { content: 'New notes' });
    expect([edited?.type, edited?.mapIcon, edited?.destinationMapId]).toEqual(['building', 'crown', 'city-map']);
    const cleared = await service.updateLocation(created.id, { type: undefined, mapIcon: undefined, destinationMapId: undefined });
    expect([cleared?.type, cleared?.mapIcon, cleared?.destinationMapId]).toEqual([undefined, undefined, undefined]);
    const raw = electron.writeFileAtomic.calls.mostRecent().args[1];
    expect(raw).not.toContain('type:');
    expect(raw).not.toContain('mapIcon:');
    expect(raw).not.toContain('destinationMapId:');
  });

  it('transliterates filenames, avoids collisions on create/rename, and keeps file on case-only rename', async () => {
    const accented = await service.createLocation(form({ name: 'Alcázar de Sotero' }));
    expect(accented.relativePath).toBe('_alcazar-de-sotero.md');

    const c1 = await service.createLocation(form({ name: 'Café Real' }));
    const c2 = await service.createLocation(form({ name: 'Cafe Real!' }));
    expect(c1.relativePath).toBe('_cafe-real.md');
    expect(c2.relativePath).toMatch(/^_cafe-real-[a-z0-9]+\.md$/);

    const tokyo = await service.createLocation(form({ name: '東京' }));
    const moscow = await service.createLocation(form({ name: 'Москва' }));
    expect(tokyo.relativePath).toBe('_location.md');
    expect(moscow.relativePath).toMatch(/^_location-[a-z0-9]+\.md$/);

    // Rename moves file; colliding rename picks free slug; case-only rename skips moveDirectory.
    const renamed = await service.updateLocation(c2.id, { name: 'Black Harbor' });
    expect(renamed?.relativePath).toBe('_black-harbor.md');
    expect(electron.moveDirectory).toHaveBeenCalled();

    const collided = await service.updateLocation(c2.id, { name: 'Café Real!' });
    expect(collided?.relativePath).toMatch(/^_cafe-real-[a-z0-9]+\.md$/);
    expect(collided?.filePath).not.toBe(c1.filePath);

    const castle = await service.createLocation(form({ name: 'castle a' }));
    electron.moveDirectory.calls.reset();
    const recased = await service.updateLocation(castle.id, { name: 'Castle A' });
    expect(recased?.filePath).toBe(castle.filePath);
    expect(electron.moveDirectory).not.toHaveBeenCalled();
  });

  it('drops deleted books from in-memory locations on same-project update but not on project switch', async () => {
    const project = createProject();
    project.metadata.books = [
      { id: 'lc1', name: 'Book 1', code: 'lc1', color: '#0F0' },
      { id: 'lc2', name: 'Book 2', code: 'lc2', color: '#00F' },
    ];
    projectService.getCurrentProject.and.returnValue(project);
    project$.next(project);

    const created = await service.createLocation(form({ books: ['lc1', 'lc2'] }));
    const afterDelete: Project = { ...project, metadata: { ...project.metadata, books: [project.metadata.books![0]] } };
    projectService.getCurrentProject.and.returnValue(afterDelete);
    project$.next(afterDelete);
    expect(service.getLocationById(created.id)?.books).toEqual(['lc1']);

    await service.updateLocation(created.id, { content: 'Edited' });
    expect(electron.writeFileAtomic.calls.mostRecent().args[1]).not.toContain('lc2');

    // Switching projects does not strip books from the old in-memory list before reload.
    project$.next({ path: '/other/project', metadata: { ...afterDelete.metadata, books: [] } });
    expect(service.getLocationById(created.id)?.books).toEqual(['lc1']);
  });

  it('stages deletes safely next to colliding files, sanitizes dotted IDs, clears refs, and checks Undo namesake conflicts', async () => {
    const first = await service.createLocation(form({ name: 'The Castle' }));
    const second = await service.createLocation(form({ name: 'The Castle' }));
    expect(first.filePath).not.toBe(second.filePath);
    (second as any).id = 'loc.harbour';
    (service as any).locationsSubject.next([first, second]);

    expect(await service.deleteLocation('loc.harbour')).toBeTrue();
    expect(electron.stageForTrash).toHaveBeenCalledWith(
      '/test/project', second.filePath, jasmine.objectContaining({ kind: 'location', recordId: 'loc_harbour' })
    );
    expect(electron.deleteFile).not.toHaveBeenCalled();
    expect(files.has(first.filePath)).toBeTrue();
    expect(files.has(second.filePath)).toBeFalse();
    expect(cleanup.clearLocationReferences).toHaveBeenCalledWith('loc.harbour');

    const entry = undoDelete.register.calls.mostRecent().args[1];
    expect(entry.recordId).toBe('loc.harbour');
    expect(entry.hasConflict()).toBeFalse(); // first is a pre-existing namesake
    await service.createLocation(form({ name: 'The Castle' }));
    expect(entry.hasConflict()).toBeTrue();
  });

  it('rolls back delete on cleanup throw, staging failure, or post-stage register failure', async () => {
    const loc = await service.createLocation(form());

    // Reference cleanup throw restores staged file.
    cleanup.clearLocationReferences.and.rejectWith(new Error('could not update prompt "Harbor"'));
    await expectAsync(service.deleteLocation(loc.id)).toBeRejected();
    expect(service.getLocationById(loc.id)).toBeTruthy();
    expect(electron.restoreFromTrash).toHaveBeenCalled();
    cleanup.clearLocationReferences.and.resolveTo({ locationId: '', seats: [] });

    // Staging failure leaves file & list intact.
    electron.stageForTrash.and.resolveTo({ success: false, error: 'busy' });
    await expectAsync(service.deleteLocation(loc.id)).toBeRejected();
    expect(service.getLocationById(loc.id)).toBeTruthy();
    expect(notifications.showError).toHaveBeenCalledWith(`Couldn't delete "${loc.name}": busy. Nothing was changed.`);
    expect(undoDelete.register).not.toHaveBeenCalled();

    // Post-stage register throw restores from trash & re-lists.
    electron.stageForTrash.and.resolveTo({ success: true, token: 'tok-loc', expiresAt: Date.now() + 15000 });
    undoDelete.register.and.throwError('register boom');
    await expectAsync(service.deleteLocation(loc.id)).toBeRejected();
    expect(electron.restoreFromTrash).toHaveBeenCalledWith('tok-loc');
    expect(service.getLocationById(loc.id)).toBeTruthy();
    expect(notifications.showError).toHaveBeenCalledWith(`Couldn't delete "${loc.name}": register boom. Nothing was changed.`);
  });

  it('loads thumbnails via PortraitCacheService for cards and getImageAsDataUrl for editor preview', async () => {
    const cache = TestBed.inject(PortraitCacheService);
    spyOn(cache, 'load').and.resolveTo('blob:place');
    spyOn(cache, 'peek').and.returnValue('blob:place');
    const loc = { id: 'loc-1', name: 'Grey Harbor', thumbnail: '[[img/place.png]]' } as any;

    expect(await service.loadThumbnailForLocation(loc)).toBe('blob:place');
    expect(cache.load).toHaveBeenCalledWith('/test/project/img/place.png');
    expect(service.getCachedThumbnail(loc.id)).toBe('blob:place');

    electron.getImageAsDataUrl.and.resolveTo('data:image/png;base64,full');
    expect(await service.loadThumbnailForLocation(loc, true)).toBe('data:image/png;base64,full');
    expect(electron.getImageAsDataUrl).toHaveBeenCalledWith('/test/project/img/place.png');
  });
});
