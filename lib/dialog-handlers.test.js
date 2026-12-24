const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const realFs = require('node:fs/promises');
const { register } = require('./dialog-handlers');
const { setWorkFolder, getWorkFolder } = require('./path-guard');
const { ok, err } = require('./ipc-result');
const IPC = require('../ipc-channels.json');
const { createTrashManager, FLUSH_TIMEOUT_MS, TRASH_DIR_NAME } = require('./trash-manager');

function registerHandlers(trashManager) {
  const handlers = new Map();
  register({ handle: (ch, fn) => handlers.set(ch, fn) }, {
    dialog: {}, getMainWindow: () => null, app: { getVersion: () => '0' },
    fs: { readFile: async () => { throw new Error('ENOENT'); }, writeFile: async () => {} },
    path, IPC, ok, err, recentProjectsPath: '/tmp/recent.json', trashManager,
  });
  return (channel, ...args) => handlers.get(channel)({}, ...args);
}

beforeEach(() => setWorkFolder(null));

test('setWorkFolder flushes pending trash then commits leftovers, and flushes when cleared', async () => {
  const calls = [];
  const invoke = registerHandlers({
    flushPending: async () => { calls.push('flushPending'); },
    commitLeftoversOnDisk: async (p) => { calls.push(`leftovers:${p}`); return { success: true }; },
  });

  const next = '/work/next-project';
  assert.equal((await invoke(IPC.setWorkFolder, next)).success, true);
  assert.deepEqual(calls, ['flushPending', `leftovers:${next}`]);
  assert.equal(getWorkFolder(), path.resolve(next));

  calls.length = 0;
  assert.equal((await invoke(IPC.setWorkFolder, null)).success, true);
  assert.deepEqual(calls, ['flushPending']);
  assert.equal(getWorkFolder(), null);
});

test('setWorkFolder returns ok after flush timeouts on hung shell.trashItem and leaves entries staged', async (t) => {
  const root = await realFs.mkdtemp(path.join(os.tmpdir(), 'ensemble-flush-timeout-'));
  t.after(() => realFs.rm(root, { recursive: true, force: true }));

  const projectA = path.join(root, 'a');
  const projectB = path.join(root, 'b');
  await realFs.mkdir(path.join(projectA, 'locations'), { recursive: true });
  await realFs.writeFile(path.join(projectA, 'locations', '_harbour.md'), 'harbour');
  const leftoverDir = path.join(projectB, TRASH_DIR_NAME, '20240101-120000-location-old-1');
  await realFs.mkdir(leftoverDir, { recursive: true });
  await realFs.writeFile(path.join(leftoverDir, '_old.md'), 'old');
  await realFs.writeFile(
    path.join(leftoverDir, 'manifest.json'),
    JSON.stringify({ kind: 'location', recordId: 'old', name: 'Old', originalPath: path.join(projectB, 'locations', '_old.md') })
  );

  const scheduled = [];
  const trashCalls = [];
  const rmCalls = [];
  const trashManager = createTrashManager({
    fs: Object.assign(Object.create(realFs), { rm: async (...a) => { rmCalls.push(a[0]); return realFs.rm(...a); } }),
    path,
    shell: { trashItem: (p) => { trashCalls.push(p); return new Promise(() => {}); } },
    timers: {
      setTimeout(fn, ms) { const h = { fn, ms, cleared: false }; scheduled.push(h); return h; },
      clearTimeout(h) { if (h) h.cleared = true; },
    },
    assertPath: (p) => path.resolve(p),
    warn: () => {},
  });
  const staged = await trashManager.stage(projectA, path.join(projectA, 'locations', '_harbour.md'), {
    kind: 'location', recordId: 'harbour', name: 'Harbour',
  });

  const invoke = registerHandlers(trashManager);
  let settled = false;
  const pending = invoke(IPC.setWorkFolder, projectB).then((r) => { settled = true; return r; });

  let fired = 0;
  for (let round = 0; round < 500 && !settled; round++) {
    await new Promise((r) => setTimeout(r, 1));
    const armed = scheduled.filter((h) => !h.cleared && h.ms === FLUSH_TIMEOUT_MS);
    if (armed.length && trashCalls.length > fired) {
      fired += 1;
      armed[0].cleared = true;
      armed[0].fn();
    }
  }

  const result = await Promise.race([pending, new Promise((r) => setTimeout(() => r('hung'), 500))]);
  assert.notEqual(result, 'hung');
  assert.equal(result.success, true);
  assert.equal(getWorkFolder(), path.resolve(projectB));
  assert.deepEqual(trashCalls, [staged.stagedPath, path.join(leftoverDir, '_old.md')]);
  for (const file of [staged.stagedPath, path.join(path.dirname(staged.stagedPath), 'manifest.json'), path.join(leftoverDir, '_old.md'), path.join(leftoverDir, 'manifest.json')]) {
    await realFs.access(file);
  }
  assert.deepEqual(rmCalls, []);
});
