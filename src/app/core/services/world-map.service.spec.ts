import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { LocationService } from './location.service';
import { LoggingService } from './logging.service';
import { ProjectService } from './project.service';
import { WorldMapService } from './world-map.service';
import { INK_MAP_FIXTURE } from '../utils/ink-map.fixture';
import { parseWorldMaps, setPinPosition, setLocationArea, removeAreaPin } from '../utils/world-map.utils';

const PROJECT = '/vault';
const MAP_PATH = `${PROJECT}/world-map.md`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><path d="M0 0L10 10"/></svg>';

describe('WorldMapService', () => {
  let service: WorldMapService;
  let electron: jasmine.SpyObj<ElectronService>;
  let fileChanges: Subject<FileChangeEvent>;
  let project$: BehaviorSubject<any>;
  let disk: string | null;
  let writable: boolean;

  beforeEach(() => {
    disk = null; writable = true;
    fileChanges = new Subject<FileChangeEvent>();
    electron = jasmine.createSpyObj('ElectronService', [
      'fileExists', 'readFile', 'writeFileAtomic', 'isWritable', 'createDirectory', 'saveBase64Image', 'getImageAsDataUrl',
    ]);
    electron.createDirectory.and.resolveTo({ success: true });
    electron.saveBase64Image.and.resolveTo({ success: true });
    electron.fileExists.and.callFake(async () => disk !== null);
    electron.readFile.and.callFake(async () => disk === null ? { success: false, error: 'ENOENT' } : { success: true, content: disk });
    electron.writeFileAtomic.and.callFake(async (_p: string, c: string) => writable ? ((disk = c), { success: true }) : { success: false, error: 'EACCES' });
    electron.isWritable.and.callFake(async () => writable);
    project$ = new BehaviorSubject<any>({ path: PROJECT, metadata: {} });

    TestBed.configureTestingModule({ providers: [
      WorldMapService,
      { provide: ElectronService, useValue: electron },
      { provide: ProjectService, useValue: { currentProject$: project$ } },
      { provide: LocationService, useValue: { getLocationsSnapshot: () => [{ id: 'a1', name: 'Grey Harbor' }] } },
      { provide: FileWatcherService, useValue: { fileChanges$: fileChanges.asObservable() } },
      { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'log']) },
    ] });
    service = TestBed.inject(WorldMapService);
  });

  it('persists pins/areas and multi-map CRUD (create, rename, select, duplicate, delete) with cross-map undo/redo', async () => {
    await service.load();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    const withArea = setLocationArea(
      { ...service.snapshot!.map, pins: [{ locationId: 'a1', x: 120, y: -40 }], roads: [] },
      'a1', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 80 }], '#123456',
    );
    expect(await service.apply(withArea)).toBeTrue();
    await service.apply(removeAreaPin(withArea, 'a1'));
    await service.undo();
    expect(service.snapshot!.map).toEqual(withArea);

    const rules = { types: ['country'], include: ['landmark'], exclude: ['hidden'] };
    expect(await service.createMap('City', rules)).toBeTrue();
    const cityId = service.snapshot!.activeMapId!;
    await service.renameMap(cityId, 'Capital');
    await service.apply(setPinPosition(service.snapshot!.map, 'a1', 80, 90));

    const writes = electron.writeFileAtomic.calls.count();
    expect(service.selectMap('missing')).toBeFalse();
    expect(service.selectMap('world')).toBeTrue();
    expect(electron.writeFileAtomic.calls.count()).toBe(writes);

    await service.undo();
    expect(service.snapshot!.activeMapId).toBe(cityId);
    await service.undo();
    expect(service.snapshot!.maps![1].name).toBe('City');
    await service.redo(); await service.redo();
    expect(service.snapshot!.maps![1].map.pins).toEqual([{ locationId: 'a1', x: 80, y: 90 }]);

    expect(await service.duplicateMap('world')).toBeTrue();
    const copyId = service.snapshot!.activeMapId!;
    expect(service.snapshot!.map.areas).not.toBe(service.snapshot!.maps![0].map.areas);
    expect(await service.deleteMap(copyId)).toBeTrue();
    await service.undo();
    expect(service.snapshot!.activeMapId).toBe(copyId);
    await service.redo();

    project$.next(null); project$.next({ path: PROJECT, metadata: {} });
    await service.load();
    expect(parseWorldMaps(disk!).collection.maps.length).toBe(2);
  });

  it('guards read-only/unwritable/corrupt files, rolls back failed writes, and handles watcher echoes vs external edits', async () => {
    await service.load();
    await service.apply(setPinPosition(service.snapshot!.map, 'a1', 10, 10));
    fileChanges.next({ type: 'change', path: MAP_PATH, filename: 'world-map.md' });
    await new Promise(r => setTimeout(r));
    expect(service.snapshot?.canUndo).toBeTrue();

    disk = '---\npins:\n  - location: a1\n    x: 99\n    y: 1\n---\n';
    fileChanges.next({ type: 'change', path: MAP_PATH, filename: 'world-map.md' });
    await new Promise(r => setTimeout(r));
    await new Promise(r => setTimeout(r));
    expect(service.snapshot?.map.pins).toEqual([{ locationId: 'a1', x: 99, y: 1 }]);
    expect(service.snapshot?.canUndo).toBeFalse();

    expect(await service.createMap('  world MAP  ')).toBeFalse();
    expect(await service.deleteMap('world')).toBeFalse();

    writable = false;
    expect(await service.apply(setPinPosition(service.snapshot!.map, 'a1', 1, 1))).toBeFalse();
    expect(service.snapshot?.readOnly).toBeTrue();
    writable = true;
    await service.load(true);
    await service.createMap('City');
    const cityId = service.snapshot!.activeMapId!;
    electron.writeFileAtomic.and.resolveTo({ success: false, error: 'Disk full' });
    expect(await service.createMap('Town')).toBeFalse();
    expect(await service.duplicateMap('world')).toBeFalse();
    expect(await service.deleteMap(cityId)).toBeFalse();

    project$.next({ path: PROJECT, metadata: {}, readOnly: true });
    await service.load(true);
    electron.writeFileAtomic.calls.reset();
    expect(service.selectMap('world')).toBeTrue();
    expect(await service.createMap('X')).toBeFalse();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();

    project$.next({ path: PROJECT, metadata: {} });
    for (const bad of ['---\npins: [\n---\n', '---\nversion: 99\nmaps: []\n---\n']) {
      disk = bad;
      await service.load(true);
      expect(service.snapshot?.error).toBeTruthy();
      expect(await service.createMap('X')).toBeFalse();
    }
  });

  it('imports SVG & raster backgrounds with undo, async targeting, path checks, and read-only/project-switch guards', async () => {
    await service.load();
    expect(await service.importBackground(SVG, 'World.svg')).toBeTrue();
    const bg = service.snapshot!.map.background!;
    expect(bg.file).toMatch(/^assets\/maps\/[^/]+\.svg$/);
    electron.readFile.and.resolveTo({ success: true, content: SVG });
    expect(await service.backgroundImage(bg)).toContain('data:image/svg+xml;');
    await expectAsync(service.backgroundImage({ ...bg, file: '../../secret.svg' })).toBeRejected();

    const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 4;
    const pngUrl = canvas.toDataURL('image/png');
    expect(await service.importBackground(pngUrl, 'World.PNG')).toBeTrue();
    const raster = service.snapshot!.map.background!;
    expect(raster.width / raster.height).toBe(2);
    electron.getImageAsDataUrl.and.resolveTo(pngUrl);
    expect(await service.backgroundImage(raster)).toBe(pngUrl);

    await expectAsync(service.importBackground('<html/>', 'Bad.svg')).toBeRejected();
    electron.saveBase64Image.and.resolveTo({ success: false, error: 'Disk full' });
    await expectAsync(service.importBackground(pngUrl, 'Fail.png')).toBeRejectedWithError('Disk full');

    // A drawing uses its own coordinates, and an image that replaces it does not inherit them
    const ink = JSON.stringify(INK_MAP_FIXTURE);
    expect(await service.importBackground(ink, 'Isle.inkmap.json')).toBeTrue();
    const drawing = service.snapshot!.map.background!;
    expect(drawing.file).toMatch(/^assets\/maps\/[^/]+\.inkmap\.json$/);
    expect([drawing.x, drawing.y, drawing.width, drawing.height]).toEqual([-100, -50, 200, 100]);
    electron.readFile.and.resolveTo({ success: true, content: ink });
    expect((await service.drawnMap(drawing)).find(['Hamlet'])).toEqual(jasmine.objectContaining({ x: 10, y: 10 }));
    await expectAsync(service.drawnMap(raster)).toBeRejected();
    await expectAsync(service.importBackground('{}', 'Bad.inkmap.json')).toBeRejectedWithError(/not a drawn map/);
    await service.importBackground(SVG, 'World.svg');
    expect(service.snapshot!.map.background!.width).toBe(1000);

    // Selection change during async import attaches to original map; project switch discards it
    await service.createMap('City');
    const cityId = service.snapshot!.activeMapId!;
    let finish!: (v: { success: boolean }) => void;
    electron.createDirectory.and.returnValue(new Promise(r => (finish = r)));
    const imp = service.importBackground(SVG, 'City.svg');
    service.selectMap('world');
    finish({ success: true });
    expect(await imp).toBeTrue();
    expect(service.snapshot!.maps!.find(m => m.id === cityId)!.map.background!.name).toBe('City.svg');

    electron.createDirectory.and.returnValue(new Promise(r => (finish = r)));
    const stale = service.importBackground(SVG, 'Stale.svg');
    project$.next({ path: '/other' });
    await service.load();
    electron.writeFileAtomic.calls.reset();
    finish({ success: true });
    expect(await stale).toBeFalse();
    expect(electron.writeFileAtomic).not.toHaveBeenCalled();
  });
});
