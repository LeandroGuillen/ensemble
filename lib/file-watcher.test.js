const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { register, closeWatcher } = require('./file-watcher');
const { ok, err } = require('./ipc-result');
const IPC = require('../ipc-channels.json');

test('startFileWatcher configures dot-path ignore for .ensemble-trash and wires file events', async () => {
  const handlers = new Map();
  const events = [];
  let watchOptions = null;
  const fakeWatcher = {
    on(event, fn) { events.push({ event, fn }); return fakeWatcher; },
    async close() {},
  };

  register({ handle: (ch, fn) => handlers.set(ch, fn) }, {
    chokidar: { watch(_paths, options) { watchOptions = options; return fakeWatcher; } },
    path, IPC, ok, err,
    getMainWindow: () => null,
    normalizeRelativeFolder: (folder, fallback) => folder || fallback,
    assertPath: (p) => p,
  });

  const result = await handlers.get(IPC.startFileWatcher)({}, '/work/project', ['characters']);
  assert.equal(result.success, true);
  for (const ignored of ['.ensemble-trash', '.ensemble-trash/tok/hero.md', '/work/project/.ensemble-trash/x']) {
    assert.equal(watchOptions.ignored.test(ignored), true, ignored);
  }
  assert.equal(watchOptions.ignored.test('characters/hero.md'), false);
  assert.deepEqual(events.map((e) => e.event), ['add', 'change', 'unlink']);

  await closeWatcher();
});
