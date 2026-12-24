import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { PortraitCacheService } from './portrait-cache.service';
import { ProjectService } from './project.service';

const bytes = () => new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const flush = () => new Promise(r => setTimeout(r, 0));

describe('PortraitCacheService', () => {
  let service: PortraitCacheService;
  let electron: jasmine.SpyObj<ElectronService>;
  let fileChanges$: Subject<FileChangeEvent>;
  let project$: BehaviorSubject<{ path: string } | null>;
  let createBitmap: jasmine.Spy;
  let origBitmap: any, origCanvas: any;
  let blobs: Blob[];
  let canvases: any[];
  let urlSeq = 0, bw = 1200, bh = 800, encodeFails = false;

  beforeEach(() => {
    blobs = []; canvases = []; urlSeq = 0; bw = 1200; bh = 800; encodeFails = false;
    project$ = new BehaviorSubject<{ path: string } | null>({ path: '/project' });
    fileChanges$ = new Subject();
    electron = jasmine.createSpyObj('ElectronService', ['getImageBytes']);
    electron.getImageBytes.and.callFake(async () => bytes());
    spyOn(URL, 'createObjectURL').and.callFake((b: any) => (blobs.push(b), `blob:p-${++urlSeq}`));
    spyOn(URL, 'revokeObjectURL');

    origBitmap = (window as any).createImageBitmap; origCanvas = (window as any).OffscreenCanvas;
    createBitmap = jasmine.createSpy('createImageBitmap').and.callFake(async (_b: Blob, o?: ImageBitmapOptions) => ({
      width: o?.resizeWidth ?? bw, height: o?.resizeWidth ? Math.round(bh * o.resizeWidth / bw) : bh, close: () => {},
    } as unknown as ImageBitmap));
    (window as any).createImageBitmap = createBitmap;
    (window as any).OffscreenCanvas = class {
      c: any;
      constructor(public width: number, public height: number) {
        this.c = { width, height, drawImage: jasmine.createSpy('drawImage'), convertToBlob: jasmine.createSpy('convertToBlob').and.callFake(async (o?: any) => {
          if (encodeFails) throw new Error('encode');
          return new Blob(['enc'], { type: o?.type || 'image/png' });
        }) };
        canvases.push(this.c);
      }
      getContext() { return this.c; }
      convertToBlob(o?: any) { return this.c.convertToBlob(o); }
    };

    TestBed.configureTestingModule({ providers: [
      PortraitCacheService,
      { provide: ElectronService, useValue: electron },
      { provide: FileWatcherService, useValue: { fileChanges$ } },
      { provide: ProjectService, useValue: { currentProject$: project$.asObservable() } },
    ] });
    service = TestBed.inject(PortraitCacheService);
  });

  afterEach(() => { (window as any).createImageBitmap = origBitmap; (window as any).OffscreenCanvas = origCanvas; });

  it('resizes wide images, preserves small/SVG/GIF/broken fallbacks, deduplicates loads, and skips null reads', async () => {
    expect(await service.load('/p/large.png')).toBe('blob:p-1');
    expect([canvases[0].width, canvases[0].height, blobs[0].type]).toEqual([640, 427, 'image/webp']);
    expect(service.peek('/p/large.png')).toBe('blob:p-1');

    bw = 300; bh = 200; createBitmap.calls.reset(); electron.getImageBytes.calls.reset();
    const p1 = service.load('/p/small.png'), p2 = service.load('/p/small.png');
    expect(p1).toBe(p2);
    expect(await p1).toBe('blob:p-2');
    expect([electron.getImageBytes.calls.count(), canvases[1].width]).toEqual([1, 300]);

    createBitmap.calls.reset();
    await service.load('/p/map.svg'); await service.load('/p/anim.gif');
    expect(createBitmap).not.toHaveBeenCalled();
    expect(blobs.slice(2, 4).map(b => b.type)).toEqual(['image/svg+xml', 'image/gif']);

    createBitmap.and.rejectWith(new Error('decode'));
    await service.load('/p/broken.png');
    expect(blobs[4].type).toBe('image/png');
    createBitmap.and.callFake(async () => ({ width: 300, height: 200, close: () => {} }) as any);
    encodeFails = true;
    await service.load('/p/bad.webp');
    expect(blobs[5].type).toBe('image/webp');

    electron.getImageBytes.calls.reset(); electron.getImageBytes.and.resolveTo(null);
    expect(await service.load('/p/missing.png')).toBeNull();
    expect(await service.load('/p/missing.png')).toBeNull();
    expect(electron.getImageBytes).toHaveBeenCalledTimes(2);
  });

  it('caps concurrency at 3 with prioritization, invalidates on watcher/refresh, cancels stale loads, and revokes on project close', async () => {
    const pending: Array<{ path: string; resolve: (v: Uint8Array) => void }> = [];
    electron.getImageBytes.and.callFake((path: string) => new Promise(resolve => pending.push({ path, resolve })));
    const loads = ['/a1.png', '/a2.png', '/a3.png', '/a4.png', '/b1.png'].map(p => service.load(p));
    expect(pending.map(p => p.path)).toEqual(['/a1.png', '/a2.png', '/a3.png']);
    service.prioritize(['/b1.png']);
    for (let i = 0; i < 5; i++) { pending[i].resolve(bytes()); await flush(); }
    await Promise.all(loads);
    expect(electron.getImageBytes.calls.allArgs().map(a => a[0])).toEqual(['/a1.png', '/a2.png', '/a3.png', '/b1.png', '/a4.png']);

    electron.getImageBytes.and.callFake(async () => bytes());
    const first = await service.load('/p/r.png');
    fileChanges$.next({ type: 'change', path: '/p/r.png', filename: 'r.png' });
    expect(service.peek('/p/r.png')).toBeNull();
    expect(await service.load('/p/r.png')).not.toBe(first);
    service.invalidateAll();
    expect(service.peek('/p/r.png')).toBeNull();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    let resolveStale!: (v: Uint8Array) => void;
    electron.getImageBytes.and.returnValue(new Promise(r => (resolveStale = r)));
    const stale = service.load('/p/stale.png');
    service.invalidate('/p/stale.png');
    resolveStale(bytes());
    expect(await stale).toBeNull();

    let resolveSwitch!: (v: Uint8Array) => void;
    electron.getImageBytes.and.returnValue(new Promise(r => (resolveSwitch = r)));
    const switched = service.load('/p/next.png');
    project$.next({ path: '/other' });
    resolveSwitch(bytes());
    expect(await switched).toBeNull();
    await flush();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first!);
  });
});
