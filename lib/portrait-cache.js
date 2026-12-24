const { createHash } = require('node:crypto');
const { atomicWriteFile } = require('./fs-handlers');

/** Raise when the small copies change (size, format, quality), so old ones are not used. */
const CACHE_VERSION = 1;
const MAX_CACHE_BYTES = 200 * 1024 * 1024;
const MAX_ENTRY_BYTES = 2 * 1024 * 1024;
/** Pruning runs on the first store of a session, then once per this many stores. */
const PRUNE_EVERY = 500;
const KEY_PATTERN = /^[0-9a-f]{40}$/;

/** True for a complete WebP file: a copy cut short by a crash must not be shown. */
function isCompleteWebp(bytes) {
  return bytes.length > 12
    && bytes.toString('latin1', 0, 4) === 'RIFF'
    && bytes.toString('latin1', 8, 12) === 'WEBP'
    && bytes.readUInt32LE(4) + 8 === bytes.length;
}

/**
 * Small copies of project pictures, kept in the app's own data folder (never in the
 * project). The key covers path, size and times, so a redrawn picture gets a new copy.
 * The cache is optional: when it fails, callers get the original picture.
 *
 * @param {{ fs: import('fs').promises, path: typeof import('path'), cacheDir: string, maxBytes?: number }} deps
 */
function createPortraitCache({ fs, path, cacheDir, maxBytes = MAX_CACHE_BYTES }) {
  let stores = 0;

  const fileFor = (key) => path.join(cacheDir, `${key}.webp`);

  async function keyFor(filePath) {
    const { size, mtimeMs, ctimeMs } = await fs.stat(filePath);
    return createHash('sha1')
      .update(JSON.stringify([CACHE_VERSION, filePath, size, mtimeMs, ctimeMs]))
      .digest('hex');
  }

  /** The small copy when there is one (`small: true`), otherwise the original picture. */
  async function read(filePath) {
    // The key is taken before the picture is read: if the file changes in between,
    // the copy is filed under a key nobody asks for again.
    const key = await keyFor(filePath);
    try {
      const file = fileFor(key);
      const bytes = await fs.readFile(file);
      if (isCompleteWebp(bytes)) {
        const now = new Date();
        // Pruning drops the copies that were used least recently.
        fs.utimes(file, now, now).catch(() => {});
        return { key, small: true, bytes: new Uint8Array(bytes) };
      }
    } catch {
      // No copy yet.
    }
    return { key, small: false, bytes: new Uint8Array(await fs.readFile(filePath)) };
  }

  async function store(key, bytes) {
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw new Error('Invalid portrait key');
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_ENTRY_BYTES) throw new Error('Invalid portrait copy');
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (!isCompleteWebp(buffer)) throw new Error('Invalid portrait copy');
    await atomicWriteFile(fs, path, fileFor(key), buffer);
    if (stores++ % PRUNE_EVERY === 0) await prune();
  }

  /** Deletes the least recently used copies once the folder passes its limit. */
  async function prune() {
    const files = [];
    for (const name of await fs.readdir(cacheDir)) {
      const file = path.join(cacheDir, name);
      const stats = await fs.stat(file).catch(() => null);
      if (stats?.isFile()) files.push({ file, size: stats.size, used: stats.mtimeMs });
    }
    let total = files.reduce((sum, entry) => sum + entry.size, 0);
    if (total <= maxBytes) return;
    files.sort((a, b) => a.used - b.used);
    for (const entry of files) {
      // Leave some room, so the next copies do not prune again.
      if (total <= maxBytes * 0.8) break;
      await fs.unlink(entry.file).catch(() => {});
      total -= entry.size;
    }
  }

  return { read, store, prune };
}

function register(ipcMain, deps) {
  const { app, fs, path, IPC, ok, err, assertPath } = deps;
  const cache = createPortraitCache({ fs, path, cacheDir: path.join(app.getPath('userData'), 'portrait-cache') });

  ipcMain.handle(IPC.readPortrait, async (event, filePath) => {
    try {
      return ok(await cache.read(assertPath(filePath)));
    } catch (error) {
      return err(error.message);
    }
  });

  ipcMain.handle(IPC.storePortrait, async (event, key, bytes) => {
    try {
      await cache.store(key, bytes);
      return ok();
    } catch (error) {
      return err(error.message);
    }
  });
}

module.exports = { register, createPortraitCache };
