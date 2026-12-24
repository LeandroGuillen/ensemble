const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { register, createPortraitCache } = require('./portrait-cache');
const { ok, err } = require('./ipc-result');
const IPC = require('../ipc-channels.json');

function webp(payloadSize) {
  const buffer = Buffer.alloc(12 + payloadSize, 7);
  buffer.write('RIFF', 0, 'latin1');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WEBP', 8, 'latin1');
  return new Uint8Array(buffer);
}

describe('portrait-cache', () => {
  let tmpDir;
  let cacheDir;
  let picture;
  let cache;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ensemble-portraits-'));
    cacheDir = path.join(tmpDir, 'userData', 'portrait-cache');
    picture = path.join(tmpDir, 'project', 'mara.png');
    await fs.mkdir(path.dirname(picture));
    await fs.writeFile(picture, 'original');
    cache = createPortraitCache({ fs, path, cacheDir });
  });

  afterEach(() => fs.rm(tmpDir, { recursive: true, force: true }));

  it('returns the original first, then the kept copy, and the original again once redrawn', async () => {
    const first = await cache.read(picture);
    assert.equal(first.small, false);
    assert.equal(Buffer.from(first.bytes).toString(), 'original');

    const copy = webp(20);
    await cache.store(first.key, copy);
    const second = await cache.read(picture);
    assert.deepEqual([second.small, second.key], [true, first.key]);
    assert.deepEqual(second.bytes, copy);
    assert.equal(Buffer.isBuffer(second.bytes), false);

    // Redrawn under the same name with the same size and an old date.
    const { atime, mtime } = await fs.stat(picture);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fs.writeFile(picture, 'ORIGINAL');
    await fs.utimes(picture, atime, mtime);
    const redrawn = await cache.read(picture);
    assert.equal(redrawn.small, false);
    assert.equal(Buffer.from(redrawn.bytes).toString(), 'ORIGINAL');
  });

  it('ignores a damaged copy and refuses bad keys and content', async () => {
    const { key } = await cache.read(picture);
    await cache.store(key, webp(20));
    await fs.truncate(path.join(cacheDir, `${key}.webp`), 16);
    assert.equal((await cache.read(picture)).small, false);

    for (const badKey of ['../../escape', '', null, `${key}0`]) {
      await assert.rejects(() => cache.store(badKey, webp(4)), /Invalid portrait key/);
    }
    for (const badBytes of ['text', new Uint8Array([1, 2, 3]), webp(20).slice(0, 18), webp(3 * 1024 * 1024)]) {
      await assert.rejects(() => cache.store(key, badBytes), /Invalid portrait copy/);
    }
  });

  it('prunes the least recently used copies past the limit', async () => {
    cache = createPortraitCache({ fs, path, cacheDir, maxBytes: 400 });
    const keys = ['a', 'b', 'c', 'd', 'e'].map((c) => c.repeat(40));
    for (const [index, key] of keys.entries()) {
      await cache.store(key, webp(88));
      const used = new Date(2026, 0, index === 0 ? 20 : index);
      await fs.utimes(path.join(cacheDir, `${key}.webp`), used, used);
    }
    await cache.prune();
    assert.deepEqual((await fs.readdir(cacheDir)).sort(), [keys[0], keys[3], keys[4]].map((k) => `${k}.webp`));
    await cache.prune();
    assert.equal((await fs.readdir(cacheDir)).length, 3);
  });

  it('keeps copies in the app data folder, guards the path, and still reads when the cache cannot be written', async () => {
    const handlers = new Map();
    const userData = path.join(tmpDir, 'blocked');
    await fs.writeFile(userData, 'a file where the folder should be');
    register({ handle: (channel, fn) => handlers.set(channel, fn) }, {
      app: { getPath: () => userData }, fs, path, IPC, ok, err,
      assertPath: (target) => {
        if (!target.startsWith(path.join(tmpDir, 'project'))) throw new Error('Path is outside the work folder');
        return target;
      },
    });
    const read = (file) => handlers.get(IPC.readPortrait)({}, file);

    const res = await read(picture);
    assert.deepEqual([res.success, res.small, Buffer.from(res.bytes).toString()], [true, false, 'original']);
    assert.equal((await handlers.get(IPC.storePortrait)({}, res.key, webp(4))).success, false);
    assert.match((await read(path.join(tmpDir, 'outside.png'))).error, /outside/);
    assert.match((await read(path.join(tmpDir, 'project', 'missing.png'))).error, /ENOENT/);
    assert.deepEqual(await fs.readdir(path.dirname(picture)), ['mara.png']);
  });
});
