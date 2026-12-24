import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { ElectronService } from './electron.service';
import { FileChangeEvent, FileWatcherService } from './file-watcher.service';
import { PortraitCacheService } from './portrait-cache.service';
import { ProjectService } from './project.service';

function bytes(): Uint8Array {
  return new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('PortraitCacheService', () => {
  let service: PortraitCacheService;
  let electron: jasmine.SpyObj<ElectronService>;
  let fileChanges$: Subject<FileChangeEvent>;
  let project$: BehaviorSubject<{ path: string } | null>;
  let createBitmap: jasmine.Spy;
  let originalCreateBitmap: any;
  let originalOffscreenCanvas: any;
  let createdBlobs: Blob[];
  let urlCounter: number;
  let bitmapWidth: number;
  let bitmapHeight: number;
  let convertFails: boolean;
  let canvases: Array<{
    width: number;
    height: number;
    drawImage: jasmine.Spy;
    convertToBlob: jasmine.Spy;
  }>;

  beforeEach(() => {
    createdBlobs = [];
    urlCounter = 0;
    bitmapWidth = 1200;
    bitmapHeight = 800;
    convertFails = false;
    canvases = [];
    project$ = new BehaviorSubject<{ path: string } | null>({ path: '/project' });
    fileChanges$ = new Subject();
    electron = jasmine.createSpyObj('ElectronService', ['getImageBytes']);
    electron.getImageBytes.and.callFake(async () => bytes());

    spyOn(URL, 'createObjectURL').and.callFake((blob: any) => {
      createdBlobs.push(blob);
      urlCounter += 1;
      return `blob:portrait-${urlCounter}`;
    });
    spyOn(URL, 'revokeObjectURL');

    originalCreateBitmap = (window as any).createImageBitmap;
    originalOffscreenCanvas = (window as any).OffscreenCanvas;
    createBitmap = jasmine.createSpy('createImageBitmap').and.callFake(
      async (_blob: Blob, options?: ImageBitmapOptions) => {
        const width = options?.resizeWidth ?? bitmapWidth;
        const height = options?.resizeWidth
          ? Math.round(bitmapHeight * options.resizeWidth / bitmapWidth)
          : bitmapHeight;
        return { width, height, close: jasmine.createSpy('close') } as unknown as ImageBitmap;
      }
    );
    (window as any).createImageBitmap = createBitmap;
    (window as any).OffscreenCanvas = class {
      private readonly canvas: any;
      constructor(public width: number, public height: number) {
        this.canvas = {
          width,
          height,
          drawImage: jasmine.createSpy('drawImage'),
          convertToBlob: jasmine.createSpy('convertToBlob').and.callFake(async (options?: ImageEncodeOptions) => {
            if (convertFails) throw new Error('encode failed');
            return new Blob(['encoded'], { type: options?.type || 'image/png' });
          }),
        };
        canvases.push(this.canvas);
      }
      getContext() { return this.canvas; }
      convertToBlob(options?: ImageEncodeOptions) { return this.canvas.convertToBlob(options); }
    };

    TestBed.configureTestingModule({
      providers: [
        PortraitCacheService,
        { provide: ElectronService, useValue: electron },
        { provide: FileWatcherService, useValue: { fileChanges$ } },
        { provide: ProjectService, useValue: { currentProject$: project$.asObservable() } },
      ],
    });
    service = TestBed.inject(PortraitCacheService);
  });

  afterEach(() => {
    (window as any).createImageBitmap = originalCreateBitmap;
    (window as any).OffscreenCanvas = originalOffscreenCanvas;
  });

  it('shrinks a wide picture to 640 px webp and keeps the aspect ratio', async () => {
    const url = await service.load('/project/img/large.png');

    expect(url).toBe('blob:portrait-1');
    expect(createBitmap.calls.count()).toBe(2);
    expect(createBitmap.calls.argsFor(1)[1]).toEqual({ resizeWidth: 640, resizeQuality: 'medium' });
    expect(canvases[0].width).toBe(640);
    expect(canvases[0].height).toBe(427);
    expect(canvases[0].drawImage).toHaveBeenCalledTimes(1);
    expect(canvases[0].convertToBlob).toHaveBeenCalledWith({ type: 'image/webp', quality: 0.85 });
    expect(createdBlobs[0].type).toBe('image/webp');
    expect(service.peek('/project/img/large.png')).toBe(url);
  });

  it('never enlarges a picture narrower than 640 px', async () => {
    bitmapWidth = 300;
    bitmapHeight = 200;

    await service.load('/project/img/small.png');

    expect(createBitmap).toHaveBeenCalledTimes(1);
    expect(canvases[0].width).toBe(300);
    expect(canvases[0].height).toBe(200);
  });

  it('falls back to the original bytes for SVG and GIF', async () => {
    const svg = await service.load('/project/img/map.svg');
    const gif = await service.load('/project/img/anim.gif');

    expect(svg).toBe('blob:portrait-1');
    expect(gif).toBe('blob:portrait-2');
    expect(createBitmap).not.toHaveBeenCalled();
    expect(canvases.length).toBe(0);
    expect(createdBlobs[0].type).toBe('image/svg+xml');
    expect(createdBlobs[0].size).toBe(bytes().byteLength);
    expect(createdBlobs[1].type).toBe('image/gif');
  });

  it('falls back to the original bytes when decoding or encoding fails', async () => {
    createBitmap.and.rejectWith(new Error('decode failed'));
    const decoded = await service.load('/project/img/broken.png');

    expect(decoded).toBe('blob:portrait-1');
    expect(createdBlobs[0].type).toBe('image/png');
    expect(createdBlobs[0].size).toBe(bytes().byteLength);

    createBitmap.and.callFake(async (_blob: Blob, options?: ImageBitmapOptions) =>
      ({ width: options?.resizeWidth ?? 300, height: 200, close: jasmine.createSpy('close') } as unknown as ImageBitmap));
    convertFails = true;
    const encoded = await service.load('/project/img/unencodable.webp');

    expect(encoded).toBe('blob:portrait-2');
    expect(createdBlobs[1].type).toBe('image/webp');
    expect(createdBlobs[1].size).toBe(bytes().byteLength);
  });

  it('shares one promise and one read for concurrent requests of one path', async () => {
    bitmapWidth = 300;
    bitmapHeight = 200;
    const first = service.load('/project/img/shared.png');
    const second = service.load('/project/img/shared.png');

    expect(first).toBe(second);
    expect(await first).toBe('blob:portrait-1');
    expect(await second).toBe('blob:portrait-1');
    expect(electron.getImageBytes).toHaveBeenCalledTimes(1);
    expect(createBitmap).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed read and retries next time', async () => {
    electron.getImageBytes.and.resolveTo(null);

    expect(await service.load('/project/img/missing.png')).toBeNull();
    expect(service.peek('/project/img/missing.png')).toBeNull();
    expect(await service.load('/project/img/missing.png')).toBeNull();
    expect(electron.getImageBytes).toHaveBeenCalledTimes(2);
  });

  it('loads at most three pictures at a time and starts the next one after one finishes', async () => {
    const pending: Array<{ path: string; resolve: (value: Uint8Array) => void }> = [];
    electron.getImageBytes.and.callFake((path: string) =>
      new Promise((resolve) => { pending.push({ path, resolve }); }));
    const paths = ['/p1.png', '/p2.png', '/p3.png', '/p4.png', '/p5.png'];
    const loads = paths.map((path) => service.load(path));

    expect(electron.getImageBytes.calls.count()).toBe(3);
    expect(pending.map((entry) => entry.path)).toEqual(['/p1.png', '/p2.png', '/p3.png']);

    pending[0].resolve(bytes());
    await loads[0];
    expect(electron.getImageBytes.calls.count()).toBe(4);
    expect(electron.getImageBytes.calls.argsFor(3)[0]).toBe('/p4.png');

    pending[1].resolve(bytes());
    pending[2].resolve(bytes());
    pending[3].resolve(bytes());
    await flush();
    expect(electron.getImageBytes.calls.count()).toBe(5);
    pending[4].resolve(bytes());

    const urls = await Promise.all(loads);
    expect(urls.every((url) => !!url)).toBeTrue();
  });

  it('moves a new batch ahead of older waiting pictures', async () => {
    const pending: Array<{ path: string; resolve: (value: Uint8Array) => void }> = [];
    electron.getImageBytes.and.callFake((path: string) =>
      new Promise((resolve) => { pending.push({ path, resolve }); }));
    const active = ['/a1.png', '/a2.png', '/a3.png'].map((path) => service.load(path));
    const older = ['/a4.png', '/a5.png'].map((path) => service.load(path));
    const fresh = service.load('/b1.png');

    service.prioritize(['/b1.png']);
    pending[0].resolve(bytes());
    await active[0];

    expect(electron.getImageBytes.calls.argsFor(3)[0]).toBe('/b1.png');
    pending[1].resolve(bytes());
    pending[2].resolve(bytes());
    await flush();
    pending[3].resolve(bytes());
    await flush();
    pending[4].resolve(bytes());
    await flush();
    pending[5].resolve(bytes());
    await Promise.all([...active, ...older, fresh]);
    expect(electron.getImageBytes.calls.allArgs().map((args) => args[0])).toEqual([
      '/a1.png', '/a2.png', '/a3.png', '/b1.png', '/a4.png', '/a5.png',
    ]);
  });

  it('reads a picture again after it changed on disk or on refresh, and keeps old URLs usable until the project closes', async () => {
    const path = '/project/img/replaced.png';
    const first = await service.load(path);

    fileChanges$.next({ type: 'change', path, filename: 'replaced.png' });
    expect(service.peek(path)).toBeNull();

    const second = await service.load(path);
    expect(second).toBe('blob:portrait-2');
    expect(second).not.toBe(first);
    service.invalidateAll();
    expect(await service.load(path)).toBe('blob:portrait-3');
    expect(electron.getImageBytes).toHaveBeenCalledTimes(3);

    await flush();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    project$.next({ path: '/other' });
    await flush();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(first!);
  });

  it('does not cache a load that finishes after invalidation', async () => {
    let resolveBytes!: (value: Uint8Array) => void;
    electron.getImageBytes.and.returnValue(new Promise((resolve) => { resolveBytes = resolve; }));
    const path = '/project/img/stale.png';
    const stale = service.load(path);

    service.invalidate(path);
    resolveBytes(bytes());

    expect(await stale).toBeNull();
    expect(service.peek(path)).toBeNull();
    expect(createBitmap).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('clears entries and cancels stale loads on project change, releasing URLs', async () => {
    const loaded = await service.load('/project/img/keep.png');
    let resolveBytes!: (value: Uint8Array) => void;
    electron.getImageBytes.and.returnValue(new Promise((resolve) => { resolveBytes = resolve; }));
    const stale = service.load('/project/img/next.png');

    project$.next({ path: '/other' });
    resolveBytes(bytes());

    expect(service.peek('/project/img/keep.png')).toBeNull();
    expect(await stale).toBeNull();
    expect(service.peek('/project/img/next.png')).toBeNull();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    await flush();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(loaded!);
  });
});
