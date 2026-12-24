const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { register } = require('./fs-handlers');
const { ok, err } = require('./ipc-result');
const IPC = require('../ipc-channels.json');

function setupIpc(overrides = {}) {
  const handlers = new Map();
  register({ handle: (ch, fn) => handlers.set(ch, fn) }, {
    fs, path, IPC, ok, err,
    assertPath: (p) => p,
    shell: {},
    ...overrides,
  });
  return (channel, ...args) => handlers.get(channel)({}, ...args);
}

describe('fs-handlers', () => {
  let tmpDir;
  let invoke;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ensemble-fs-'));
    invoke = setupIpc();
  });

  afterEach(async () => {
    await fs.chmod(tmpDir, 0o755).catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('moveFile / moveDirectory refuse overwrite, allow missing dest, and no-op same path', async () => {
    const source = path.join(tmpDir, 'source.md');
    const dest = path.join(tmpDir, 'dest.md');
    await fs.writeFile(source, 'source-content');
    await fs.writeFile(dest, 'dest-content');

    for (const ch of [IPC.moveFile, IPC.moveDirectory]) {
      const res = await invoke(ch, source, dest);
      assert.equal(res.success, false);
      assert.match(res.error, /already exists/i);
    }
    assert.equal(await fs.readFile(source, 'utf8'), 'source-content');
    assert.equal(await fs.readFile(dest, 'utf8'), 'dest-content');

    assert.equal((await invoke(IPC.moveDirectory, source, source)).success, true);

    const moved = path.join(tmpDir, 'renamed.md');
    assert.equal((await invoke(IPC.moveDirectory, source, moved)).success, true);
    await assert.rejects(() => fs.access(source));
    assert.equal(await fs.readFile(moved, 'utf8'), 'source-content');
  });

  it('copyDirectoryRecursive guards nesting/non-empty dest, skips trash & backup state, keeps dotfiles', async () => {
    const { createBackupManager } = require('./backup-manager');
    const manager = createBackupManager({ fs, path });
    const source = path.join(tmpDir, 'mybook');
    await fs.mkdir(path.join(source, 'characters', 'ada'), { recursive: true });
    await fs.writeFile(path.join(source, 'ensemble.json'), '{"name":"mybook"}');
    await fs.writeFile(path.join(source, 'characters', 'ada', 'ada.md'), 'Ada');
    await fs.mkdir(path.join(source, '.git'));
    await fs.writeFile(path.join(source, '.git', 'config'), 'ok');
    await fs.writeFile(path.join(source, '.hidden-note'), 'keep');
    await fs.mkdir(path.join(source, '.ensemble-trash', 'tok-1'), { recursive: true });
    await fs.writeFile(path.join(source, '.ensemble-trash', 'tok-1', 'ada.md'), 'staged');

    const shared = path.join(tmpDir, 'shared');
    const originalSnap = await manager.createSnapshot(source, shared, { automatic: true });
    await manager.createSnapshot(source, path.join(source, '.ensemble-backup', 'snapshots'));

    // Self, nested, and symlink-to-source destinations are refused.
    const alias = path.join(tmpDir, 'alias-to-project');
    await fs.symlink(source, alias);
    for (const badDest of [source, path.join(source, 'nested'), path.join(alias, 'nested')]) {
      const res = await invoke(IPC.copyDirectoryRecursive, source, badDest);
      assert.equal(res.success, false);
      assert.match(res.error, /into itself|equal to or inside/i);
    }

    // Non-empty existing destination refused without merging.
    const nonEmpty = path.join(tmpDir, 'non-empty');
    await fs.mkdir(nonEmpty);
    await fs.writeFile(path.join(nonEmpty, 'keep.txt'), 'pre');
    assert.match((await invoke(IPC.copyDirectoryRecursive, source, nonEmpty)).error, /not empty/i);
    await assert.rejects(() => fs.access(path.join(nonEmpty, 'ensemble.json')));

    // Sibling prefix + pre-existing empty dir succeed; trash & backup state excluded.
    const copy = path.join(tmpDir, 'mybook-copy');
    await fs.mkdir(copy);
    assert.equal((await invoke(IPC.copyDirectoryRecursive, source, copy)).success, true);
    assert.equal(await fs.readFile(path.join(copy, 'characters', 'ada', 'ada.md'), 'utf8'), 'Ada');
    assert.equal(await fs.readFile(path.join(copy, '.git', 'config'), 'utf8'), 'ok');
    assert.equal(await fs.readFile(path.join(copy, '.hidden-note'), 'utf8'), 'keep');
    await assert.rejects(() => fs.access(path.join(copy, '.ensemble-trash')));
    await assert.rejects(() => fs.access(path.join(copy, '.ensemble-backup')));

    // Pruning the duplicate never removes the original's snapshots.
    await manager.createSnapshot(copy, shared, { automatic: true });
    await manager.pruneSnapshots(shared, 0, copy);
    assert.equal((await manager.listSnapshots(shared, source)).length, 1);
    assert.equal((await manager.listSnapshots(shared, copy)).length, 0);
    await fs.access(originalSnap.path);
  });

  it('copyDirectoryRecursive re-points internal symlinks, preserves external/dangling/loop symlinks', { timeout: 2000 }, async () => {
    const shared = path.join(tmpDir, 'outside', 'refs');
    await fs.mkdir(shared, { recursive: true });
    await fs.writeFile(path.join(shared, 'ref.md'), 'shared');

    const source = path.join(tmpDir, 'books', 'mybook');
    const dest = path.join(tmpDir, 'deeper', 'copies', 'mybook-copy');
    await fs.mkdir(path.join(source, 'characters'), { recursive: true });
    await fs.mkdir(path.join(source, 'refs'), { recursive: true });
    await fs.writeFile(path.join(source, 'characters', 'a.md'), 'original a');

    await fs.symlink('characters', path.join(source, 'rel-dir'), 'dir');
    await fs.symlink(path.join(source, 'characters', 'a.md'), path.join(source, 'refs', 'abs-file.md'), 'file');
    await fs.symlink(path.join(source, 'characters'), path.join(source, 'refs', 'abs-dir'), 'dir');
    await fs.symlink(path.relative(path.join(source, 'refs'), shared), path.join(source, 'refs', 'rel-out'), 'dir');
    await fs.symlink(shared, path.join(source, 'abs-out'), 'dir');
    await fs.symlink(path.join(source, 'missing.md'), path.join(source, 'dangling-in'), 'file');
    await fs.symlink(path.join(tmpDir, 'nowhere', 'x.md'), path.join(source, 'dangling-out'), 'file');
    await fs.symlink('..', path.join(source, 'refs', 'ancestor'), 'dir');

    assert.equal((await invoke(IPC.copyDirectoryRecursive, source, dest)).success, true);

    // Internal links re-pointed into copy; writing through copy leaves source intact.
    assert.equal(await fs.readlink(path.join(dest, 'rel-dir')), 'characters');
    assert.equal(await fs.readlink(path.join(dest, 'refs', 'abs-file.md')), path.join('..', 'characters', 'a.md'));
    assert.equal(await fs.readlink(path.join(dest, 'refs', 'abs-dir')), path.join('..', 'characters'));
    await fs.writeFile(path.join(dest, 'refs', 'abs-file.md'), 'edited');
    assert.equal(await fs.readFile(path.join(source, 'characters', 'a.md'), 'utf8'), 'original a');
    assert.equal(await fs.readFile(path.join(dest, 'characters', 'a.md'), 'utf8'), 'edited');

    // External links keep resolving from different depth; dangling & ancestor loop preserved.
    const realShared = await fs.realpath(shared);
    assert.equal(await fs.readlink(path.join(dest, 'refs', 'rel-out')), shared);
    assert.equal(await fs.realpath(path.join(dest, 'refs', 'rel-out')), realShared);
    assert.equal(await fs.realpath(path.join(dest, 'abs-out')), realShared);
    assert.equal(await fs.readlink(path.join(dest, 'dangling-in')), 'missing.md');
    assert.equal(await fs.readlink(path.join(dest, 'dangling-out')), path.join(tmpDir, 'nowhere', 'x.md'));
    assert.equal(await fs.readlink(path.join(dest, 'refs', 'ancestor')), '..');
  });

  it('copyDirectoryRecursive cleans up only created paths on partial failure', async () => {
    const source = path.join(tmpDir, 'project');
    await fs.mkdir(source);
    await fs.writeFile(path.join(source, 'a-ok.txt'), 'ok');
    await fs.writeFile(path.join(source, 'z-fail.txt'), 'fail');

    const failInvoke = setupIpc({
      fs: {
        ...fs,
        copyFile: async (src, d) => {
          if (String(d).endsWith(`${path.sep}z-fail.txt`) || String(d).endsWith('/z-fail.txt')) {
            throw new Error('simulated copy failure');
          }
          return fs.copyFile(src, d);
        },
      },
    });

    // Pre-existing empty dest survives, emptied of partial files.
    const existingDest = path.join(tmpDir, 'empty-dest');
    await fs.mkdir(existingDest);
    assert.match((await failInvoke(IPC.copyDirectoryRecursive, source, existingDest)).error, /simulated copy failure/);
    assert.deepEqual(await fs.readdir(existingDest), []);

    // Newly created dest is removed completely.
    const newDest = path.join(tmpDir, 'new-dest');
    assert.match((await failInvoke(IPC.copyDirectoryRecursive, source, newDest)).error, /simulated copy failure/);
    await assert.rejects(() => fs.access(newDest));
  });

  it('hides .ensemble-trash in listings, delegates trash IPC, and restricts openFileInEditor extensions', async () => {
    await fs.mkdir(path.join(tmpDir, '.ensemble-trash', 'entry'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, '.ensemble-trash', 'entry', 'secret.md'), 'nope');
    await fs.writeFile(path.join(tmpDir, 'visible.md'), 'ok');
    await fs.mkdir(path.join(tmpDir, 'characters'));

    const listing = await invoke(IPC.readDirectoryFiles, tmpDir);
    assert.equal(listing.success, true);
    assert.deepEqual(listing.directories, ['characters']);
    assert.deepEqual(listing.files, ['visible.md']);

    const recursive = await invoke(IPC.readDirectoryRecursive, tmpDir, '*.md');
    assert.deepEqual(recursive.files.map((f) => f.relativePath), ['visible.md']);

    const calls = [];
    const opened = [];
    const wired = setupIpc({
      shell: { openPath: async (p) => { opened.push(p); return ''; } },
      trashManager: {
        stage: async (...args) => { calls.push(['stage', ...args]); return { success: true, token: 't1' }; },
        restore: async (tok) => { calls.push(['restore', tok]); return { success: true }; },
      },
    });
    assert.equal((await wired(IPC.trashStage, '/p', '/p/a.md', { kind: 'location', recordId: '1', name: 'A' })).token, 't1');
    assert.equal((await wired(IPC.trashRestore, 't1')).success, true);
    assert.deepEqual(calls, [
      ['stage', '/p', '/p/a.md', { kind: 'location', recordId: '1', name: 'A' }],
      ['restore', 't1'],
    ]);

    assert.deepEqual(await wired(IPC.openFileInEditor, '/p/chronicle.MD'), ok());
    for (const file of ['/p/drafts/2010-x.exe', '/p/run.desktop', '/p/script.sh', '/p/noext']) {
      assert.equal((await wired(IPC.openFileInEditor, file)).success, false, file);
    }
    assert.deepEqual(opened, ['/p/chronicle.MD']);
  });

  it('isWritable, readFile, and writeFileAtomic respect writable and chmod 555 read-only folders', async () => {
    const file = path.join(tmpDir, 'ensemble.json');
    assert.equal(await invoke(IPC.isWritable, file), true);
    await fs.writeFile(file, '{"ok":true}');
    assert.equal(await invoke(IPC.isWritable, file), true);

    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    await fs.chmod(file, 0o444);
    await fs.chmod(tmpDir, 0o555);
    try {
      assert.equal(await invoke(IPC.isWritable, file), false);
      assert.equal(await invoke(IPC.isWritable, path.join(tmpDir, 'new.md')), false);
      assert.deepEqual(await invoke(IPC.readFile, file), ok({ content: '{"ok":true}' }));
      const writeRes = await invoke(IPC.writeFileAtomic, file, 'nope');
      assert.equal(writeRes.success, false);
      assert.match(writeRes.error, /EACCES|EROFS/);
      assert.equal((await fs.readdir(tmpDir)).some((n) => n.includes('.tmp.')), false);
    } finally {
      await fs.chmod(tmpDir, 0o755);
      await fs.chmod(file, 0o644);
    }
  });

  it('getImageBytes returns raw Uint8Array through path guard and reports errors', async () => {
    const guarded = setupIpc({
      assertPath: (target) => {
        const resolved = path.resolve(target);
        if (!resolved.startsWith(tmpDir + path.sep)) throw new Error('Path is outside the work folder');
        return resolved;
      },
    });
    const file = path.join(tmpDir, 'portrait.png');
    const expected = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 2, 4]);
    await fs.writeFile(file, expected);

    const res = await guarded(IPC.getImageBytes, file);
    assert.equal(res.success, true);
    assert.equal(res.bytes instanceof Uint8Array, true);
    assert.equal(Buffer.isBuffer(res.bytes), false);
    assert.deepEqual(Array.from(res.bytes), Array.from(expected));

    const outside = await guarded(IPC.getImageBytes, path.join(os.tmpdir(), 'outside.png'));
    assert.equal(outside.success, false);
    assert.match(outside.error, /outside/i);

    const missing = await guarded(IPC.getImageBytes, path.join(tmpDir, 'missing.png'));
    assert.equal(missing.success, false);
    assert.match(missing.error, /ENOENT/);
  });

  it('rewriteWikiLinks commits atomically and rolls back on conflict or write failure', async () => {
    for (const scenario of ['success', 'conflict', 'write failure']) {
      const dir = path.join(tmpDir, scenario.replace(/\s+/g, '-'));
      await fs.mkdir(dir);
      const a = path.join(dir, 'a.md');
      const b = path.join(dir, 'b.md');
      await fs.writeFile(a, '[[Old|label]]');
      await fs.writeFile(b, scenario === 'conflict' ? 'external edit' : '[[Old]]');
      const run = setupIpc({
        fs: {
          ...fs,
          rename: async (from, to) => {
            if (scenario === 'write failure' && to === b) throw new Error('disk failure');
            return fs.rename(from, to);
          },
        },
      });
      const result = await run(IPC.rewriteWikiLinks, [
        { path: a, expected: '[[Old|label]]', content: '[[New|label]]' },
        { path: b, expected: '[[Old]]', content: '[[New]]' },
      ]);
      assert.equal(result.success, scenario === 'success');
      assert.equal(await fs.readFile(a, 'utf8'), scenario === 'success' ? '[[New|label]]' : '[[Old|label]]');
      assert.equal(await fs.readFile(b, 'utf8'), scenario === 'success' ? '[[New]]' : scenario === 'conflict' ? 'external edit' : '[[Old]]');
      assert.deepEqual((await fs.readdir(dir)).sort(), ['a.md', 'b.md']);
    }
  });
});
