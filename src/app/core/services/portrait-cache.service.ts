import { Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { pathExtname } from '../utils/path.utils';
import { ElectronService } from './electron.service';
import { FileWatcherService } from './file-watcher.service';
import { ProjectService } from './project.service';

const MAX_WIDTH = 640;
const MAX_CONCURRENT = 3;
const WEBP_QUALITY = 0.85;
const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
};

interface PortraitJob {
  path: string;
  promise: Promise<string | null>;
  resolve: (value: string | null) => void;
  generation: number;
  started: boolean;
  cancelled: boolean;
}

/**
 * Decodes and shrinks project pictures to small WebP object URLs, keyed by
 * absolute path so books and records share one URL for the same file. The main
 * process keeps the small copies between sessions (`lib/portrait-cache.js`).
 */
@Injectable({ providedIn: 'root' })
export class PortraitCacheService {
  private readonly entries = new Map<string, string>();
  private readonly inFlight = new Map<string, PortraitJob>();
  private readonly queue: PortraitJob[] = [];
  /** Replaced pictures. A list may still show or redraw them, so they last until the project closes. */
  private readonly replaced: string[] = [];
  private active = 0;
  private generation = 0;
  private projectPath: string | null | undefined;

  constructor(
    private electronService: ElectronService,
    private projectService: ProjectService,
    fileWatcher: FileWatcherService
  ) {
    // Pictures are often redrawn outside the app under the same name.
    fileWatcher.fileChanges$.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event && (this.entries.has(event.path) || this.inFlight.has(event.path))) this.invalidate(event.path);
    });
    this.projectService.currentProject$?.pipe(takeUntilDestroyed()).subscribe((project) => {
      const nextPath = project?.path ?? null;
      if (this.projectPath === undefined) {
        this.projectPath = nextPath;
        return;
      }
      if (nextPath !== this.projectPath) {
        this.projectPath = nextPath;
        this.clear();
      }
    });
  }

  /** Returns the cached URL for this path without reading or decoding it again. */
  peek(path: string): string | null {
    return this.entries.get(path) ?? null;
  }

  /** Loads a small portrait URL for an absolute path. Concurrent callers share one load. */
  load(path: string): Promise<string | null> {
    const cached = this.entries.get(path);
    if (cached) return Promise.resolve(cached);
    const pending = this.inFlight.get(path);
    if (pending) return pending.promise;

    let resolve!: (value: string | null) => void;
    const promise = new Promise<string | null>((done) => { resolve = done; });
    const job: PortraitJob = {
      path,
      promise,
      resolve,
      generation: this.generation,
      started: false,
      cancelled: false,
    };
    this.inFlight.set(path, job);
    this.queue.push(job);
    this.pump();
    return promise;
  }

  /** Moves waiting loads for these paths ahead of older waiting ones. */
  prioritize(paths: string[]): void {
    if (!paths.length || !this.queue.length) return;
    const order = new Map<string, number>();
    paths.forEach((path, index) => {
      if (!order.has(path)) order.set(path, index);
    });
    const front = this.queue
      .filter((job) => order.has(job.path))
      .sort((a, b) => order.get(a.path)! - order.get(b.path)!);
    if (!front.length) return;
    const rest = this.queue.filter((job) => !order.has(job.path));
    this.queue.splice(0, this.queue.length, ...front, ...rest);
  }

  /** Drops one path after its file was replaced. The next load reads it again. */
  invalidate(path: string): void {
    const cached = this.entries.get(path);
    if (cached) {
      this.entries.delete(path);
      this.replaced.push(cached);
    }
    const pending = this.inFlight.get(path);
    if (!pending) return;
    pending.cancelled = true;
    this.inFlight.delete(path);
    if (!pending.started) {
      const index = this.queue.indexOf(pending);
      if (index !== -1) this.queue.splice(index, 1);
      pending.resolve(null);
    }
  }

  /** Refresh: every picture is read again the next time it is needed. */
  invalidateAll(): void {
    for (const path of new Set([...this.entries.keys(), ...this.inFlight.keys()])) this.invalidate(path);
  }

  /** Drops every entry and cancels older in-flight loads (project change). */
  clear(): void {
    this.generation++;
    for (const url of [...this.entries.values(), ...this.replaced.splice(0)]) this.retire(url);
    this.entries.clear();
    const pending = [...this.inFlight.values()];
    this.inFlight.clear();
    for (const job of pending) job.cancelled = true;
    for (const job of this.queue.splice(0)) {
      if (!job.started) job.resolve(null);
    }
  }

  private pump(): void {
    while (this.active < MAX_CONCURRENT && this.queue.length) {
      const job = this.queue.shift()!;
      if (job.cancelled || job.generation !== this.generation) {
        job.resolve(null);
        continue;
      }
      job.started = true;
      this.active++;
      void this.run(job);
    }
  }

  private async run(job: PortraitJob): Promise<void> {
    let url: string | null = null;
    try {
      url = await this.resolveUrl(job);
      const current = !job.cancelled
        && job.generation === this.generation
        && this.inFlight.get(job.path) === job;
      if (url && current) {
        this.entries.set(job.path, url);
        this.inFlight.delete(job.path);
        job.resolve(url);
        return;
      }
      if (url) this.retire(url);
      if (this.inFlight.get(job.path) === job) this.inFlight.delete(job.path);
      job.resolve(null);
    } catch {
      if (url) this.retire(url);
      if (this.inFlight.get(job.path) === job) this.inFlight.delete(job.path);
      job.resolve(null);
    } finally {
      this.active--;
      this.pump();
    }
  }

  private isCurrent(job: PortraitJob): boolean {
    return !job.cancelled
      && job.generation === this.generation
      && this.inFlight.get(job.path) === job;
  }

  private async resolveUrl(job: PortraitJob): Promise<string | null> {
    const file = await this.electronService.readPortrait(job.path);
    if (!file || file.bytes.byteLength === 0 || !this.isCurrent(job)) return null;
    if (file.small) return URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: 'image/webp' }));

    const extension = pathExtname(job.path).toLowerCase();
    const type = MIME_TYPES[extension] || 'image/jpeg';
    const original = new Blob([file.bytes as BlobPart], { type });
    if (extension === '.svg' || extension === '.gif' || typeof createImageBitmap !== 'function') {
      return URL.createObjectURL(original);
    }

    let source: ImageBitmap | null = null;
    let bitmap: ImageBitmap | null = null;
    try {
      source = await createImageBitmap(original);
      if (!this.isCurrent(job)) return null;
      bitmap = source;
      if (source.width > MAX_WIDTH) {
        bitmap = await createImageBitmap(source, {
          resizeWidth: MAX_WIDTH,
          resizeQuality: 'medium',
        });
        source.close();
        source = null;
      }
      if (!this.isCurrent(job)) {
        return null;
      }
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Cannot draw portrait');
      context.drawImage(bitmap, 0, 0);
      const encoded = await canvas.convertToBlob({ type: 'image/webp', quality: WEBP_QUALITY });
      if (!encoded || !encoded.size) throw new Error('Cannot encode portrait');
      void this.keep(file.key, encoded);
      return URL.createObjectURL(encoded);
    } catch {
      return URL.createObjectURL(original);
    } finally {
      if (source && source !== bitmap) source.close();
      bitmap?.close();
    }
  }

  /** Saves a small copy for the next session. Without it the picture is just shrunk again. */
  private async keep(key: string, encoded: Blob): Promise<void> {
    try {
      await this.electronService.storePortrait(key, new Uint8Array(await encoded.arrayBuffer()));
    } catch {
      // The copy only saves time later.
    }
  }

  private retire(url: string): void {
    // Let the pages of the closing project go first.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
