const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const nodeFs = require('node:fs').promises;
const nodeSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  UNDO_WINDOW_MS,
  FLUSH_TIMEOUT_MS,
  TRASH_DIR_NAME,
  createTrashManager,
  createQuitFlushGuard,
} = require('./trash-manager');

const settleOrHung = (promise, ms = 500) =>
  Promise.race([promise, new Promise((r) => setTimeout(() => r('hung'), ms))]);

function createFakeTimers() {
  const scheduled = [];
  let nextId = 1;
  return {
    scheduled,
    setTimeout(fn, ms) {
      const h = { id: nextId++, fn, ms, cleared: false };
      scheduled.push(h);
      return h;
    },
    clearTimeout(h) { if (h) h.cleared = true; },
    async tick(ms) {
      for (const h of scheduled.filter((x) => !x.cleared && x.ms <= ms)) {
        h.cleared = true;
        await h.fn();
      }
    },
  };
}

describe('trash-manager', () => {
  let root, projectPath, fs, shell, timers, failures, trashCalls, rmCalls, unlinkCalls, manager, clock;

  beforeEach(async () => {
    clock = 1_700_000_000_000;
    root = await nodeFs.mkdtemp(path.join(os.tmpdir(), 'ensemble-trash-'));
    projectPath = path.join(root, 'project');
    await nodeFs.mkdir(path.join(projectPath, 'characters', 'hero'), { recursive: true });
    await nodeFs.mkdir(path.join(projectPath, 'locations'), { recursive: true });
    await nodeFs.writeFile(path.join(projectPath, 'characters', 'hero', 'hero.md'), 'hero body');
    await nodeFs.writeFile(path.join(projectPath, 'locations', '_harbour.md'), 'harbour body');

    trashCalls = [];
    rmCalls = [];
    unlinkCalls = [];
    failures = [];
    fs = {
      mkdir: (...a) => nodeFs.mkdir(...a),
      rename: (...a) => nodeFs.rename(...a),
      writeFile: (...a) => nodeFs.writeFile(...a),
      readFile: (...a) => nodeFs.readFile(...a),
      access: (...a) => nodeFs.access(...a),
      unlink: async (p) => { unlinkCalls.push(path.resolve(p)); return nodeFs.unlink(p); },
      rmdir: (...a) => nodeFs.rmdir(...a),
      rm: async (p, opts) => { rmCalls.push({ path: path.resolve(p), opts }); return nodeFs.rm(p, opts); },
      readdir: (...a) => nodeFs.readdir(...a),
    };
    shell = {
      trashItem: async (itemPath) => {
        trashCalls.push(itemPath);
        await nodeFs.access(itemPath);
        await nodeFs.rm(itemPath, { recursive: true, force: true });
      },
    };
    timers = createFakeTimers();
    manager = createTrashManager({
      fs, path, shell, timers,
      assertPath: (p) => {
        const resolved = path.resolve(p);
        if (!resolved.startsWith(path.resolve(projectPath))) throw new Error('Path is outside the work folder');
        return resolved;
      },
      emitCommitFailed: (payload) => failures.push(payload),
      now: () => clock,
      warn: () => {},
    });
  });

  afterEach(async () => {
    await nodeFs.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  const harbour = () => path.join(projectPath, 'locations', '_harbour.md');
  const stageHarbour = async ({ keepTimer = true } = {}) => {
    const staged = await manager.stage(projectPath, harbour(), { kind: 'location', recordId: 'loc1', name: 'Harbour' });
    assert.equal(staged.success, true);
    if (!keepTimer) {
      const entry = manager._getPendingEntry(staged.token);
      if (entry?.timer) { timers.clearTimeout(entry.timer); entry.timer = null; }
    }
    return staged;
  };

  it('stages folders and files with unique tokens, validates inputs, and cleans up failed stages', async () => {
    assert.equal(UNDO_WINDOW_MS, 15000);
    assert.equal(manager.UNDO_WINDOW_MS, 15000);

    // Rejects outside paths and bad/path-like metadata without creating .ensemble-trash.
    const outside = path.join(root, 'evil.md');
    await nodeFs.writeFile(outside, 'evil');
    assert.match((await manager.stage(projectPath, outside, { kind: 'file', recordId: 'x', name: 'Evil' })).error, /outside/i);
    assert.equal(await nodeFs.readFile(outside, 'utf8'), 'evil');
    for (const bad of [
      null,
      { kind: 'location', recordId: 'ok' },
      { kind: 'location', recordId: '../../../escaped', name: 'X' },
      { kind: 'loc/evil', recordId: 'ok', name: 'X' },
      { kind: '', recordId: 'ok', name: 'X' },
      { kind: 'location', recordId: '', name: 'X' },
      { kind: 'location', recordId: '..\\escaped', name: 'X' },
    ]) {
      assert.equal((await manager.stage(projectPath, harbour(), bad)).success, false);
    }
    assert.equal(nodeSync.existsSync(path.join(projectPath, TRASH_DIR_NAME)), false);

    // Manifest write failure and rename failure leave target intact and drop wrapper without fs.rm.
    const origWrite = fs.writeFile;
    fs.writeFile = async (p, c) => { if (String(p).endsWith('manifest.json')) throw new Error('manifest write failed'); return origWrite(p, c); };
    assert.match((await manager.stage(projectPath, harbour(), { kind: 'location', recordId: 'loc1', name: 'Harbour' })).error, /manifest write failed/);
    fs.writeFile = origWrite;
    assert.equal(await nodeFs.readFile(harbour(), 'utf8'), 'harbour body');
    assert.equal(rmCalls.length, 0);
    assert.deepEqual(await nodeFs.readdir(path.join(projectPath, TRASH_DIR_NAME)), []);

    const origRename = fs.rename;
    fs.rename = async () => { throw new Error('rename exploded'); };
    assert.match((await manager.stage(projectPath, harbour(), { kind: 'location', recordId: 'loc1', name: 'Harbour' })).error, /rename exploded/);
    fs.rename = origRename;
    assert.equal(await nodeFs.readFile(harbour(), 'utf8'), 'harbour body');

    // Stage folder + two same-second files with same kind+recordId.
    const heroDir = path.join(projectPath, 'characters', 'hero');
    const folderRes = await manager.stage(projectPath, heroDir, { kind: 'character', recordId: 'char1', name: 'Hero' });
    assert.equal(folderRes.success, true);
    assert.match(folderRes.token, /^\d{8}-\d{6}-character-char1-\d+$/);
    assert.equal(folderRes.expiresAt, clock + UNDO_WINDOW_MS);
    assert.equal(nodeSync.existsSync(heroDir), false);
    assert.equal(await nodeFs.readFile(path.join(folderRes.stagedPath, 'hero.md'), 'utf8'), 'hero body');
    const manifest = JSON.parse(await nodeFs.readFile(path.join(projectPath, TRASH_DIR_NAME, folderRes.token, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest, { kind: 'character', recordId: 'char1', name: 'Hero', originalPath: path.resolve(heroDir), stagedAt: clock });

    const fileA = path.join(projectPath, 'locations', '_a.md');
    const fileB = path.join(projectPath, 'locations', '_b.md');
    await nodeFs.writeFile(fileA, 'content-a');
    await nodeFs.writeFile(fileB, 'content-b');
    const a = await manager.stage(projectPath, fileA, { kind: 'location', recordId: 'same', name: 'A' });
    const b = await manager.stage(projectPath, fileB, { kind: 'location', recordId: 'same', name: 'B' });
    assert.notEqual(a.token, b.token);
    assert.equal((await manager.restore(a.token)).success, true);
    assert.equal(await nodeFs.readFile(fileA, 'utf8'), 'content-a');
    assert.equal((await manager.commit(b.token)).success, true);
    assert.deepEqual(trashCalls, [b.stagedPath]);
  });

  it('handles restore errors, timer re-arm, timer commit, immediate commit, and trashItem failures', async () => {
    assert.match((await manager.restore('no-such-token')).error, /unknown/i);

    // Restore cancels timer.
    const s1 = await stageHarbour();
    assert.equal((await manager.restore(s1.token)).success, true);
    assert.equal(await nodeFs.readFile(harbour(), 'utf8'), 'harbour body');
    await timers.tick(UNDO_WINDOW_MS);
    assert.equal(trashCalls.length, 0);

    // Original path exists refuses restore; rename failure re-arms timer and tick commits.
    const s2 = await stageHarbour();
    await nodeFs.writeFile(harbour(), 'recreated');
    assert.match((await manager.restore(s2.token)).error, /already exists/i);
    await nodeFs.unlink(harbour());

    const origRename = fs.rename;
    fs.rename = async (from, to) => { if (String(from).includes(TRASH_DIR_NAME)) throw new Error('parent gone'); return origRename(from, to); };
    assert.match((await manager.restore(s2.token)).error, /parent gone/);
    fs.rename = origRename;
    assert.ok(timers.scheduled.some((h) => !h.cleared));

    await timers.tick(UNDO_WINDOW_MS);
    assert.deepEqual(trashCalls, [s2.stagedPath]);
    assert.equal(nodeSync.existsSync(path.dirname(s2.stagedPath)), false);
    assert.match((await manager.restore(s2.token)).error, /already committed/i);
    assert.match((await manager.commit(s2.token)).error, /already committed/i);

    // trashItem rejection keeps entry/manifest, emits failure, never rm/unlinks staged content.
    await nodeFs.writeFile(harbour(), 'harbour body');
    shell.trashItem = async () => { trashCalls.push('attempt'); throw new Error('os trash unavailable'); };
    const s3 = await stageHarbour();
    rmCalls.length = 0;
    unlinkCalls.length = 0;
    await timers.tick(UNDO_WINDOW_MS);
    assert.equal(nodeSync.existsSync(s3.stagedPath), true);
    assert.equal(nodeSync.existsSync(path.join(path.dirname(s3.stagedPath), 'manifest.json')), true);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].token, s3.token);
    assert.match(failures[0].error, /os trash unavailable/);
    assert.equal(rmCalls.some((c) => c.path === path.resolve(s3.stagedPath)), false);
    assert.equal(unlinkCalls.includes(path.resolve(s3.stagedPath)), false);
  });

  it('flushPending handles partial failures, normal timer cleanup, and hung trashItem timeouts with quit guard', async () => {
    // Partial failure keeps failed entry staged while removing succeeded one.
    const a = await stageHarbour();
    const b = await manager.stage(projectPath, path.join(projectPath, 'characters', 'hero', 'hero.md'), {
      kind: 'character', recordId: 'char1', name: 'HeroMd',
    });
    let failFirst = true;
    const origTrash = shell.trashItem;
    shell.trashItem = async (p) => {
      trashCalls.push(p);
      if (failFirst) { failFirst = false; throw new Error('first failed'); }
      await nodeFs.rm(p, { recursive: true, force: true });
    };
    const res = await manager.flushPending();
    assert.equal(res.success, true);
    assert.equal(res.timedOut, undefined);
    assert.equal(timers.scheduled.find((h) => h.ms === FLUSH_TIMEOUT_MS).cleared, true);
    assert.equal(nodeSync.existsSync(a.stagedPath), true);
    assert.equal(nodeSync.existsSync(b.stagedPath), false);
    assert.equal(failures.length, 1);

    // Hung trashItem: committed entries clean up, hung entry stays, quit proceeds once on timeout.
    await nodeFs.writeFile(path.join(projectPath, 'locations', '_second.md'), 'second');
    const c = await manager.stage(projectPath, path.join(projectPath, 'locations', '_second.md'), {
      kind: 'location', recordId: 'loc2', name: 'Second',
    });
    trashCalls.length = 0;
    rmCalls.length = 0;
    shell.trashItem = async (p) => {
      trashCalls.push(p);
      if (p === c.stagedPath) return new Promise(() => {});
      await nodeFs.rm(p, { recursive: true, force: true });
    };
    let quitCount = 0;
    const guard = createQuitFlushGuard({ flush: () => manager.flushPending(), quit: () => { quitCount += 1; } });
    const ev1 = { prevented: false, preventDefault() { this.prevented = true; } };
    const ev2 = { prevented: false, preventDefault() { this.prevented = true; } };
    const p1 = guard.run(ev1);
    // Entries commit in order, so the hung one is reached once the others are cleaned up.
    for (let i = 0; i < 2000 && !trashCalls.includes(c.stagedPath); i++) await new Promise((r) => setTimeout(r, 1));
    assert.deepEqual(trashCalls, [a.stagedPath, c.stagedPath]);
    const p2 = guard.run(ev2); // Concurrent run shares the same flush & quit.
    assert.equal(quitCount, 0);

    await timers.tick(FLUSH_TIMEOUT_MS);
    assert.deepEqual(await settleOrHung(Promise.all([p1, p2])), [false, false]);
    assert.equal(ev1.prevented && ev2.prevented, true);
    assert.equal(quitCount, 1);
    assert.equal(guard.done, true);
    assert.equal(nodeSync.existsSync(path.dirname(a.stagedPath)), false);
    assert.equal(nodeSync.existsSync(c.stagedPath), true);
    assert.equal(nodeSync.existsSync(path.join(path.dirname(c.stagedPath), 'manifest.json')), true);
    assert.equal(rmCalls.length, 0);

    // Subsequent guard.run after done returns true without preventDefault or re-flushing.
    const ev3 = { prevented: false, preventDefault() { this.prevented = true; } };
    assert.equal(await guard.run(ev3), true);
    assert.equal(ev3.prevented, false);
    assert.equal(quitCount, 1);
    shell.trashItem = origTrash;
  });

  it('deduplicates concurrent commit/timer/flush and serializes restore/commit races', async () => {
    // 1. Timer + commit + flush share one trashItem call.
    let releaseTrash;
    let gate = new Promise((r) => { releaseTrash = r; });
    let entered = 0;
    shell.trashItem = async (p) => {
      entered += 1; trashCalls.push(p); await gate;
      await nodeFs.rm(p, { recursive: true, force: true });
    };
    const s1 = await stageHarbour();
    const timerHandle = timers.scheduled.find((h) => !h.cleared);
    timerHandle.cleared = true;
    const pRace = Promise.all([timerHandle.fn(), manager.commit(s1.token), manager.flushPending()]);
    for (let i = 0; i < 50 && entered === 0; i++) await Promise.resolve();
    assert.equal(entered, 1);
    releaseTrash();
    const raceResults = await pRace;
    assert.equal(raceResults[0].success && raceResults[1].success, true);
    assert.equal(trashCalls.length, 1);

    // 2. Commit then restore same tick: trashItem once, restore refused.
    await nodeFs.writeFile(harbour(), 'harbour body');
    gate = new Promise((r) => { releaseTrash = r; });
    entered = 0; trashCalls.length = 0;
    const s2 = await stageHarbour({ keepTimer: false });
    const pCommit = manager.commit(s2.token);
    for (let i = 0; i < 50 && entered === 0; i++) await Promise.resolve();
    assert.deepEqual(await manager.restore(s2.token), { success: false, error: 'Trash entry commit already in progress' });
    releaseTrash();
    assert.equal((await pCommit).success, true);
    assert.equal(trashCalls.length, 1);

    // 3. Restore + double restore + commit + flush same tick: joined restore succeeds, no live timer, no trashItem.
    await nodeFs.writeFile(harbour(), 'harbour body');
    trashCalls.length = 0;
    shell.trashItem = async (p) => { trashCalls.push(p); await nodeFs.access(p); await nodeFs.rm(p, { recursive: true, force: true }); };
    const s3 = await stageHarbour({ keepTimer: true });
    const origAccess = fs.access;
    let releaseAccess;
    const accessGate = new Promise((r) => { releaseAccess = r; });
    fs.access = async (...a) => { await accessGate; return origAccess(...a); };
    const r1 = manager.restore(s3.token);
    const r2 = manager.restore(s3.token);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const c3 = manager.commit(s3.token);
    const f3 = manager.flushPending();
    releaseAccess();
    const [res1, res2, resC] = await Promise.all([r1, r2, c3, f3]);
    fs.access = origAccess;
    assert.equal(res1.success && res2.success && resC.success, true);
    assert.equal(await nodeFs.readFile(harbour(), 'utf8'), 'harbour body');
    assert.equal(trashCalls.length, 0);
    assert.equal(failures.length, 0);
    assert.equal(timers.scheduled.filter((h) => !h.cleared).length, 0);

    // 4. Double restore fails rename while commit waits -> both get same error, commit runs once after.
    const s4 = await stageHarbour({ keepTimer: false });
    const origRename = fs.rename;
    let renameAttempts = 0;
    let releaseRename;
    const renameGate = new Promise((r) => { releaseRename = r; });
    fs.rename = async (from, to) => {
      if (String(from).includes(TRASH_DIR_NAME)) { renameAttempts += 1; await renameGate; throw new Error('restore rename fail'); }
      return origRename(from, to);
    };
    const dr1 = manager.restore(s4.token);
    while (renameAttempts === 0) await new Promise((r) => setImmediate(r));
    const dr2 = manager.restore(s4.token);
    const dc = manager.commit(s4.token);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(renameAttempts, 1);
    assert.equal(trashCalls.length, 0);
    releaseRename();
    const [dRes1, dRes2, dCommit] = await Promise.all([dr1, dr2, dc]);
    fs.rename = origRename;
    assert.equal(dRes1.success, false);
    assert.equal(dRes2.success, false);
    assert.match(dRes1.error, /restore rename fail/);
    assert.match(dRes2.error, /restore rename fail/);
    assert.equal(dCommit.success, true);
    assert.equal(trashCalls.length, 1);
  });

  it('commitLeftoversOnDisk recovers valid, manifest-only, corrupt, invalid, outside, and bare entries', async () => {
    const trashRoot = path.join(projectPath, TRASH_DIR_NAME);
    const seed = async (token, file, manifest) => {
      const dir = path.join(trashRoot, token);
      await nodeFs.mkdir(dir, { recursive: true });
      const child = file ? path.join(dir, file) : null;
      if (child) await nodeFs.writeFile(child, 'staged body');
      if (manifest !== null) await nodeFs.writeFile(path.join(dir, 'manifest.json'), manifest);
      return { dir, child };
    };

    const valid = await seed('20240101-120000-location-ok', '_ok.md', JSON.stringify({
      kind: 'location', recordId: 'ok', name: 'Ok',
      originalPath: path.join(projectPath, 'locations', '_ok.md'), stagedAt: clock,
    }));
    await seed('20240101-120100-character-manifestonly', null, JSON.stringify({
      kind: 'character', recordId: 'mo', name: 'MO',
      originalPath: path.join(projectPath, 'characters', 'mo'), stagedAt: clock,
    }));
    const corrupt = await seed('20240101-120200-character-ada', 'ada', '{ "kind": ');
    const emptyJson = await seed('20240101-120300-character-cy', 'cy', '{}');
    const outsideManifest = await seed('20240101-120400-character-out', 'out',
      JSON.stringify({ originalPath: path.join(root, 'outside', 'out') }));
    const bareDir = path.join(trashRoot, '20240101-120500-character-bob');
    await nodeFs.mkdir(path.join(bareDir, 'bob'), { recursive: true });
    await nodeFs.writeFile(path.join(bareDir, 'bob', 'bob.md'), 'bob body');
    await nodeFs.mkdir(path.join(trashRoot, '20240101-120600-empty'), { recursive: true });

    const orderProbe = [];
    shell.trashItem = async (p) => {
      trashCalls.push(path.resolve(p));
      orderProbe.push(nodeSync.existsSync(path.dirname(p)));
      await nodeFs.rm(p, { recursive: true, force: true });
    };

    assert.equal((await manager.commitLeftoversOnDisk(projectPath)).success, true);
    const expected = [valid.child, corrupt.child, emptyJson.child, outsideManifest.child, path.join(bareDir, 'bob')]
      .map((p) => path.resolve(p)).sort();
    assert.deepEqual(trashCalls.sort(), expected);
    assert.equal(orderProbe.every(Boolean), true, 'wrappers exist until trashItem succeeds');
    assert.equal(nodeSync.existsSync(trashRoot), false, 'empty trash root removed');
    assert.equal(nodeSync.existsSync(path.join(root, 'outside')), false);
    assert.equal(await nodeFs.readFile(harbour(), 'utf8'), 'harbour body');
    assert.equal(failures.length, 0);
    assert.equal(rmCalls.some((c) => expected.includes(c.path)), false);
    assert.equal(unlinkCalls.some((p) => expected.includes(p)), false);

    // Failed trashItem on a corrupt leftover preserves content and emits trash-commit-failed.
    const failEntry = await seed('20240101-130000-character-fail', 'fail', '{ bad');
    shell.trashItem = async () => { throw new Error('os trash unavailable'); };
    assert.equal((await manager.commitLeftoversOnDisk(projectPath)).success, true);
    assert.equal(await nodeFs.readFile(failEntry.child, 'utf8'), 'staged body');
    assert.equal(nodeSync.existsSync(path.join(failEntry.dir, 'manifest.json')), true);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].name, '20240101-130000-character-fail');
    assert.equal(path.resolve(failures[0].entryPath), path.resolve(failEntry.dir));
    assert.match(failures[0].error, /os trash unavailable/);
  });
});
