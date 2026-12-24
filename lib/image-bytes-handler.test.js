const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { register } = require('./fs-handlers');
const { ok, err } = require('./ipc-result');
const IPC = require('../ipc-channels.json');

function createIpcMain() {
  const handlers = new Map();
  return {
    handle(channel, fn) { handlers.set(channel, fn); },
    async invoke(channel, ...args) {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`No handler for ${channel}`);
      return fn({}, ...args);
    },
  };
}

describe('fs-handlers getImageBytes', () => {
  let tmpDir;
  let ipcMain;
  let assertPath;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ensemble-image-bytes-'));
    ipcMain = createIpcMain();
    assertPath = (target) => {
      const resolved = path.resolve(target);
      if (!resolved.startsWith(tmpDir + path.sep)) {
        throw new Error('Path is outside the work folder and allowed directories');
      }
      return resolved;
    };
    register(ipcMain, { fs, path, IPC, ok, err, assertPath, shell: {} });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('returns raw Uint8Array bytes through the path guard', async () => {
    const file = path.join(tmpDir, 'portrait.png');
    const expected = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2, 4]);
    await fs.writeFile(file, expected);

    const result = await ipcMain.invoke(IPC.getImageBytes, file);

    assert.equal(result.success, true);
    assert.equal(typeof result.bytes, 'object');
    assert.equal(result.bytes instanceof Uint8Array, true);
    assert.equal(Buffer.isBuffer(result.bytes), false);
    assert.deepEqual(Array.from(result.bytes), Array.from(expected));
    assert.equal(typeof result.bytes, 'object');
  });

  it('refuses a path outside the allowed folders', async () => {
    const outside = path.join(os.tmpdir(), 'ensemble-outside.png');
    const result = await ipcMain.invoke(IPC.getImageBytes, outside);

    assert.equal(result.success, false);
    assert.match(result.error, /outside/i);
    assert.equal(result.bytes, undefined);
  });

  it('returns an error result for a missing picture', async () => {
    const missing = path.join(tmpDir, 'missing.png');
    const result = await ipcMain.invoke(IPC.getImageBytes, missing);

    assert.equal(result.success, false);
    assert.match(result.error, /ENOENT/);
    assert.equal(result.bytes, undefined);
  });
});
