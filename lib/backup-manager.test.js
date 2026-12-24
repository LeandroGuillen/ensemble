const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs').promises;
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const {
  createBackupManager,
  isExcluded,
  isMigrationDataFile,
  SNAPSHOT_PREFIX,
} = require('./backup-manager');

const manager = createBackupManager({ fs, path });
const fresh = () => createBackupManager({ fs, path });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function makeProject(root, projectName) {
  await fsp.mkdir(path.join(root, 'characters'), { recursive: true });
  await fsp.mkdir(path.join(root, 'locations', '_nested'), { recursive: true });
  await fsp.mkdir(path.join(root, 'img'), { recursive: true });
  const meta = projectName ? { projectName, settings: {} } : { settings: {} };
  await fsp.writeFile(path.join(root, 'ensemble.json'), JSON.stringify(meta), 'utf8');
  await fsp.writeFile(path.join(root, 'characters', 'mara.md'), '# Mara', 'utf8');
  await fsp.writeFile(path.join(root, 'locations', '_port.md'), '# Port', 'utf8');
  await fsp.writeFile(path.join(root, 'locations', '_nested', 'deep.md'), '# Deep', 'utf8');
  await fsp.writeFile(path.join(root, 'img', 'portrait.webp'), 'binary', 'utf8');
  return root;
}

async function writeTestZip(zipPath, entries) {
  const yazl = require('yazl');
  const zip = new yazl.ZipFile();
  for (const [name, text] of Object.entries(entries)) zip.addBuffer(Buffer.from(text), name);
  zip.end();
  await require('node:stream/promises').pipeline(zip.outputStream, fs.createWriteStream(zipPath));
}

async function everyFile(root) {
  const found = [];
  for (const entry of await fsp.readdir(root, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) found.push(path.join(entry.parentPath ?? entry.path, entry.name));
  }
  return found;
}

async function threeAutoSnapshots(project, dest, minute = 0) {
  const made = [];
  for (let i = 0; i < 3; i += 1) {
    const date = new Date(2026, 0, 1, 0, minute, i);
    const snapshot = await createBackupManager({ fs, path, now: () => date })
      .createSnapshot(project, dest, { automatic: true });
    await fsp.utimes(snapshot.path, date, date);
    made.push(snapshot);
  }
  return made;
}

async function copyKeepingTimes(from, to) {
  await fsp.cp(from, to, { recursive: true, preserveTimestamps: true });
  const folders = (await fsp.readdir(from, { withFileTypes: true, recursive: true }))
    .filter((e) => e.isDirectory())
    .map((e) => path.relative(from, path.join(e.parentPath ?? e.path, e.name)))
    .sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  for (const rel of [...folders, '']) {
    const stats = await fsp.stat(path.join(from, rel));
    await fsp.utimes(path.join(to, rel), stats.atime, stats.mtime);
  }
}

describe('backup-manager', () => {
  let tmp;
  beforeEach(async () => { tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ensemble-backup-')); });
  afterEach(async () => { await fsp.rm(tmp, { recursive: true, force: true }); });

  test('helpers, snapshot/restore round-trip, exclusions, naming, and missing path errors', async () => {
    for (const p of ['.ensemble-trash/e/manifest.json', '.ensemble-backup/state.json', 'node_modules/pkg/index.js', 'characters/mara.md.tmp.171']) {
      assert.equal(isExcluded(p), true, p);
    }
    assert.equal(isExcluded('characters/mara.md'), false);
    assert.equal(isMigrationDataFile('characters/mara.md'), true);
    assert.equal(isMigrationDataFile('names/list.TXT'), true);
    assert.equal(isMigrationDataFile('img/portrait.webp'), false);

    const project = await makeProject(path.join(tmp, 'Novel A'), 'Novel A');
    await fsp.mkdir(path.join(project, '.ensemble-trash', 'entry'), { recursive: true });
    await fsp.writeFile(path.join(project, '.ensemble-trash', 'entry', 'manifest.json'), '{}');
    await fsp.writeFile(path.join(project, 'characters', 'draft.md.tmp.999'), 'tmp');
    const image = Buffer.from(Array.from({ length: 70000 }, (_, i) => (i * 7919) % 256));
    await fsp.writeFile(path.join(project, 'img', 'big.png'), image);

    const dest = path.join(tmp, 'backups');
    const snap = await manager.createSnapshot(project, dest);
    assert.equal(snap.automatic, false);
    assert.ok(snap.name.startsWith(SNAPSHOT_PREFIX) && snap.name.endsWith('.zip') && snap.size > 0);
    assert.equal(snap.fileCount, 6);

    const restored = await manager.restoreSnapshot(snap.path, path.join(tmp, 'restored'), { restoredName: 'Ignored' });
    assert.ok(restored.name.startsWith('Novel A-ensemble-restored-'));
    assert.equal(restored.entryCount, 6);
    assert.deepEqual(fs.readFileSync(path.join(restored.folderPath, 'img', 'big.png')), image);
    assert.equal(fs.readFileSync(path.join(restored.folderPath, 'characters', 'mara.md'), 'utf8'), '# Mara');
    assert.equal(fs.existsSync(path.join(restored.folderPath, '.ensemble-trash')), false);
    assert.equal(fs.existsSync(path.join(restored.folderPath, 'characters', 'draft.md.tmp.999')), false);

    // Second restore gets a distinct folder; live project untouched.
    const again = await manager.restoreSnapshot(snap.path, path.join(tmp, 'restored'));
    assert.notEqual(again.folderPath, restored.folderPath);

    // Legacy zip restore names folder from archived ensemble.json.
    const legacy = path.join(tmp, 'ensemble-backup-legacy.zip');
    await fsp.rename(snap.path, legacy);
    const legacyRestored = await manager.restoreSnapshot(legacy, path.join(tmp, 'restored'), { restoredName: 'Other' });
    assert.ok(legacyRestored.name.startsWith('Novel A-ensemble-restored-'));

    await assert.rejects(() => manager.createSnapshot(path.join(tmp, 'nope'), dest), /does not exist/);
    await assert.rejects(() => manager.restoreSnapshot(path.join(tmp, 'nope.zip'), path.join(tmp, 'restored')), /does not exist/);
  });

  test('symlinks follow valid targets, skip loops/broken/excluded/snapshot archives, and keep local zips', async () => {
    const writing = path.join(tmp, 'Writing');
    const project = await makeProject(path.join(writing, 'Proj'));
    const other = await makeProject(path.join(tmp, 'other'));
    const realSnap = await manager.createSnapshot(other, path.join(tmp, 'elsewhere'));

    // Snapshot zip directly inside project (not via link) is kept.
    await fsp.copyFile(realSnap.path, path.join(project, 'img', 'kept.zip'));

    // Shared folder reached through a link: valid files kept, snapshot zips/folders & loop back skipped.
    const shared = path.join(tmp, 'shared');
    await fsp.mkdir(path.join(shared, 'ensemble-backups'), { recursive: true });
    await fsp.writeFile(path.join(shared, 'ilse.md'), '# Ilse');
    await fsp.writeFile(path.join(shared, 'ensemble-backup-20240101-000000.zip'), 'zip');
    await fsp.writeFile(path.join(shared, 'ensemble-auto-backup-20240101-000000.zip'), 'zip');
    await fsp.copyFile(realSnap.path, path.join(shared, 'my renamed backup.zip'));
    await fsp.copyFile(realSnap.path, path.join(shared, 'no extension'));
    await writeTestZip(path.join(shared, 'old copy.zip'), { 'ensemble.json': '{}', 'a.md': '# A' });
    await writeTestZip(path.join(shared, 'maps.zip'), { 'map.txt': 'map', 'nested/ensemble.json': '{}' });
    await fsp.writeFile(path.join(shared, 'broken.zip'), Buffer.from('504b0304deadbeef', 'hex'));
    await fsp.symlink(shared, path.join(shared, 'back'));

    await fsp.mkdir(path.join(project, '.ensemble-trash'));
    await fsp.symlink(shared, path.join(project, 'characters', 'shared'));
    await fsp.symlink(path.join(project, 'ensemble.json'), path.join(project, 'alias.json'));
    await fsp.symlink(path.join(shared, 'my renamed backup.zip'), path.join(project, 'direct.zip'));
    await fsp.symlink(path.join(tmp, 'missing'), path.join(project, 'broken'));
    await fsp.symlink(project, path.join(project, 'loop'));
    await fsp.symlink('self-loop', path.join(project, 'self-loop'));
    await fsp.symlink('..', path.join(project, 'parent-link'));
    await fsp.symlink(path.join(project, '.ensemble-trash'), path.join(project, 'trash-alias'));

    const snap = await manager.createSnapshot(project, path.join(tmp, 'backups'));
    const skipped = Object.fromEntries(snap.skipped.map((s) => [s.path, s.reason]));
    assert.deepEqual(skipped, {
      'broken': 'Broken link',
      'loop': 'Link loop',
      'self-loop': 'Link loop',
      'parent-link': 'Link loop',
      'characters/shared/back': 'Link loop',
      'trash-alias': 'Target is excluded from backups',
      'direct.zip': 'Snapshot archives are not added to snapshots',
      'characters/shared/ensemble-backup-20240101-000000.zip': 'Snapshot archives are not added to snapshots',
      'characters/shared/ensemble-auto-backup-20240101-000000.zip': 'Snapshot archives are not added to snapshots',
      'characters/shared/ensemble-backups': 'Snapshot archives are not added to snapshots',
      'characters/shared/my renamed backup.zip': 'Snapshot archives are not added to snapshots',
      'characters/shared/no extension': 'Snapshot archives are not added to snapshots',
      'characters/shared/old copy.zip': 'Snapshot archives are not added to snapshots',
    });

    const restored = await manager.restoreSnapshot(snap.path, path.join(tmp, 'restored'));
    assert.equal(await fsp.readFile(path.join(restored.folderPath, 'alias.json'), 'utf8'), '{"settings":{}}');
    assert.deepEqual((await fsp.readdir(path.join(restored.folderPath, 'characters/shared'))).sort(), ['broken.zip', 'ilse.md', 'maps.zip']);
    assert.equal(fs.existsSync(path.join(restored.folderPath, 'img/kept.zip')), true);
  });

  test('unreadable files, directories, and fs errors are reported with plain skip reasons', async () => {
    const project = await makeProject(path.join(tmp, 'proj'));
    const target = path.join(project, 'characters', 'mara.md');

    const dirErrFs = {
      ...fsp,
      readdir: async (dir, opts) => {
        if (dir === path.join(project, 'characters')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
        return fsp.readdir(dir, opts);
      },
    };
    const dirSnap = await createBackupManager({ fs: dirErrFs, path }).createSnapshot(project, path.join(tmp, 'b-dir'));
    assert.deepEqual(dirSnap.skipped, [{ path: 'characters', reason: "Can't read (permission denied)" }]);

    for (const [op, code, reason] of [
      ['realpath', 'EACCES', "Can't read (permission denied)"],
      ['stat', 'EPERM', "Can't read (permission denied)"],
      ['access', 'EACCES', "Can't read (permission denied)"],
      ['realpath', 'ENOENT', "Couldn't read"],
      ['access', 'EIO', "Couldn't read"],
    ]) {
      const injected = {
        ...fsp,
        [op]: async (file, ...args) => {
          if (file === target) throw Object.assign(new Error(`${code}: ${op}`), { code });
          return fsp[op](file, ...args);
        },
      };
      const snap = await createBackupManager({ fs: injected, path }).createSnapshot(project, path.join(tmp, `b-${op}-${code}`));
      assert.deepEqual(snap.skipped, [{ path: 'characters/mara.md', reason }]);
      assert.equal(snap.fileCount, 4);
    }

    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = path.join(project, 'characters', 'locked.md');
      await fsp.writeFile(locked, 'secret');
      await fsp.chmod(locked, 0o000);
      try {
        const snap = await manager.createSnapshot(project, path.join(tmp, 'b-chmod'));
        assert.deepEqual(snap.skipped, [{ path: 'characters/locked.md', reason: "Can't read (permission denied)" }]);
      } finally {
        await fsp.chmod(locked, 0o644);
      }
    }
  });

  test('listSnapshots, pruneSnapshots, shared folder isolation, legacy ensemble-backups, and read-only fallback', async () => {
    const a = await makeProject(path.join(tmp, 'Novel A'), 'Old Novel');
    const b = await makeProject(path.join(tmp, 'Novel B'));
    const dest = path.join(tmp, 'shared');

    const manualB = await manager.createSnapshot(b, dest);
    const otherA = await manager.createSnapshot(a, dest, { automatic: true });
    await threeAutoSnapshots(b, dest);
    const unattributed = path.join(dest, 'ensemble-auto-backup-legacy.zip');
    await fsp.writeFile(unattributed, 'unknown');

    // Unscoped list sees everything; scoped list sees only own + legacy.
    assert.equal((await manager.listSnapshots(dest)).length, 6);
    const listedB = await manager.listSnapshots(dest, b);
    assert.equal(listedB.filter((s) => !s.legacy).length, 4);
    assert.equal(listedB.filter((s) => s.legacy).length, 1);

    // Prune keeps newest N automatic of b, preserving manual, other project, and unattributed.
    const pruned = await manager.pruneSnapshots(dest, 1, b);
    assert.equal(pruned.kept.length, 1);
    assert.equal(pruned.removed.length, 2);
    assert.ok(fs.existsSync(manualB.path) && fs.existsSync(otherA.path) && fs.existsSync(unattributed));
    assert.deepEqual(await manager.pruneSnapshots(dest, 0), { removed: [], kept: [] });

    // Old default `../ensemble-backups/` remains visible restore-only and never pruned.
    const oldDir = path.join(tmp, 'ensemble-backups');
    const createdOld = await manager.createSnapshot(a, oldDir, { automatic: true });
    const legacyOld = path.join(oldDir, 'ensemble-auto-backup-20260101-000000.zip');
    await fsp.rename(createdOld.path, legacyOld);
    const fromDefault = await manager.listSnapshots(path.join(a, '.ensemble-backup', 'snapshots'), a);
    assert.equal(fromDefault.length, 1);
    assert.equal(fromDefault[0].legacy, true);
    assert.equal(fromDefault[0].legacyProjectName, 'Old Novel');
    assert.deepEqual((await manager.pruneSnapshots(oldDir, 0, a)).removed, []);

    // Read-only project (denied .ensemble-backup mkdir) still creates, lists, and restores into writable folder.
    const ro = await makeProject(path.join(tmp, 'ro-parent', 'Readonly'));
    const roManager = createBackupManager({
      fs: {
        ...fsp,
        mkdir: async (dir, opts) => {
          if (dir === path.join(ro, '.ensemble-backup')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
          return fsp.mkdir(dir, opts);
        },
      },
      path,
    });
    const writable = path.join(tmp, 'writable');
    const roSnap = await roManager.createSnapshot(ro, writable);
    assert.equal(roSnap.fileCount, 5);
    assert.equal((await roManager.listSnapshots(writable, ro)).length, 1);
    const restored = await roManager.restoreSnapshot(roSnap.path, path.join(tmp, 'ro-restored'));
    assert.equal(await fsp.readFile(path.join(restored.folderPath, 'characters', 'mara.md'), 'utf8'), '# Mara');
  });

  test('maybeAutoSnapshotBeforeMigration handles first-open, same-version, disabled, and dataOnly migration', async () => {
    const a = await makeProject(path.join(tmp, 'Novel A'));
    const b = await makeProject(path.join(tmp, 'Novel B'));
    await fsp.writeFile(path.join(a, 'ensemble.json'), JSON.stringify({ settings: { backup: { autoBeforeMigration: true, keepAutomatic: 1 } } }));
    await fsp.writeFile(path.join(b, 'ensemble.json'), JSON.stringify({ settings: { backup: { autoBeforeMigration: false } } }));

    assert.equal((await manager.maybeAutoSnapshotBeforeMigration(a, { currentAppVersion: '1.0' })).reason, 'first-open');
    assert.equal((await manager.maybeAutoSnapshotBeforeMigration(a, { currentAppVersion: '1.0' })).reason, 'no-migration');

    const migrated = await manager.maybeAutoSnapshotBeforeMigration(a, { currentAppVersion: '1.1' });
    assert.equal(migrated.reason, 'migrated');
    assert.equal(migrated.snapshot.automatic, true);
    assert.equal(migrated.snapshot.dataOnly, true);
    assert.equal(migrated.snapshot.fileCount, 4, 'text files only, no portrait.webp');
    assert.equal(migrated.backupDir, path.join(a, '.ensemble-backup', 'snapshots'));
    assert.equal((await fresh().listSnapshots(migrated.backupDir, a)).length, 1);
    assert.equal((await fresh().createSnapshot(a, migrated.backupDir)).fileCount, 5, 'backup state excluded');

    await manager.maybeAutoSnapshotBeforeMigration(b, { currentAppVersion: '1.0' });
    assert.equal((await manager.maybeAutoSnapshotBeforeMigration(b, { currentAppVersion: '2.0' })).reason, 'disabled');
  });

  describe('copied, moved, and legacy-identity projects', () => {
    async function makeLegacy(project) {
      const file = path.join(project, '.ensemble-backup', 'identity');
      const id = (await fsp.readFile(file, 'utf8')).split('\n')[0];
      await fsp.writeFile(file, id);
      return id;
    }

    test('cp -r copy gets a fresh identity under concurrent calls; rename, move, and replacement preserve original', async () => {
      const a = await makeProject(path.join(tmp, 'Novel A'), 'Novel A');
      const shared = path.join(tmp, 'shared');
      const originals = await threeAutoSnapshots(a, shared);

      // Copy pruned before listing + concurrent calls never touch original snapshots.
      const copy = path.join(tmp, 'Novel A cp');
      await fsp.cp(a, copy, { recursive: true });
      const [copySnap] = await Promise.all([
        manager.createSnapshot(copy, shared, { automatic: true }),
        manager.listSnapshots(shared, copy),
        manager.pruneSnapshots(shared, 0, copy),
      ]);
      assert.deepEqual((await fresh().listSnapshots(shared, copy)).map((s) => s.name), [copySnap.name]);
      for (const s of originals) assert.ok(fs.existsSync(s.path));
      assert.equal((await manager.listSnapshots(shared, a)).length, 3);

      // Rename, move, and replacing original path with another project keeps identity & retention.
      const renamed = path.join(tmp, 'Novel A renamed');
      await fsp.rename(a, renamed);
      assert.equal((await manager.listSnapshots(shared, renamed)).length, 3);

      await fsp.mkdir(path.join(tmp, 'elsewhere'));
      const moved = path.join(tmp, 'elsewhere', 'Novel A');
      await fsp.rename(renamed, moved);
      const replacement = await makeProject(a);
      await manager.createSnapshot(replacement, shared);
      const pruned = await manager.pruneSnapshots(shared, 2, moved);
      assert.equal(pruned.kept.length, 2);
      assert.deepEqual(pruned.removed, [originals[0].name]);
    });

    test('old UUID-only identity upgrades, moves (same & cross-disk), and missing inherited-since fallback', async () => {
      const a = await makeProject(path.join(tmp, 'Novel A'));
      const shared = path.join(tmp, 'shared');
      const originals = (await threeAutoSnapshots(a, shared)).map((s) => s.name).sort();
      const oldId = await makeLegacy(a);

      // Upgrade in place records path and mints fresh id (inheriting old id, never pruning it).
      assert.deepEqual((await manager.listSnapshots(shared, a)).map((s) => s.name).sort(), originals);
      const [upgradedId, recorded] = (await fsp.readFile(path.join(a, '.ensemble-backup', 'identity'), 'utf8')).split('\n');
      assert.equal(recorded, await fsp.realpath(a));
      assert.notEqual(upgradedId, oldId);
      assert.deepEqual((await manager.pruneSnapshots(shared, 0, a)).removed, []);

      // v1.26.16-v1.26.27 missing identity-inherited-since + cross-disk move (renamed).
      await fsp.rm(path.join(a, '.ensemble-backup', 'identity-inherited-since'), { force: true });
      await sleep(30);
      await fsp.mkdir(path.join(tmp, 'other-disk'));
      const moved = path.join(tmp, 'other-disk', 'Novel A (final)');
      await fsp.cp(a, moved, { recursive: true, preserveTimestamps: true });
      await fsp.rm(a, { recursive: true, force: true });
      const listed = await fresh().listSnapshots(shared, moved);
      assert.deepEqual(listed.map((s) => s.name).sort(), originals);
      assert.ok(listed.every((s) => !s.legacy));
      assert.deepEqual((await manager.pruneSnapshots(shared, 0, moved)).removed, []);
    });

    test('copies of old UUID-only and upgraded projects (including v1.26.2-v1.26.30 states) never list or prune original', async () => {
      const a = await makeProject(path.join(tmp, 'Novel A'));
      const shared = path.join(tmp, 'shared');
      const originals = (await threeAutoSnapshots(a, shared)).map((s) => s.name).sort();
      const oldId = await makeLegacy(a);
      await sleep(30);

      // 1. Sibling copy opened first + v1.26.2-v1.26.15 copy that bound oldId to itself.
      const copyFirst = path.join(tmp, 'Novel A cp');
      await fsp.cp(a, copyFirst, { recursive: true });
      assert.deepEqual(await manager.listSnapshots(shared, copyFirst), []);
      assert.deepEqual((await manager.pruneSnapshots(shared, 0, copyFirst)).removed, []);

      const boundCopy = path.join(tmp, 'Novel A bound');
      await fsp.cp(a, boundCopy, { recursive: true });
      await fsp.writeFile(path.join(boundCopy, '.ensemble-backup', 'identity'), `${oldId}\n${await fsp.realpath(boundCopy)}\n`);
      assert.deepEqual(await manager.listSnapshots(shared, boundCopy), []);
      assert.deepEqual((await manager.pruneSnapshots(shared, 0, boundCopy)).removed, []);

      // 2. Same-name copy in another folder (with missing inherited-since fallback too).
      await fsp.mkdir(path.join(tmp, 'elsewhere'));
      const sameNameCopy = path.join(tmp, 'elsewhere', 'Novel A');
      await fsp.cp(a, sameNameCopy, { recursive: true });
      assert.deepEqual(await manager.listSnapshots(shared, sameNameCopy), []);
      await fsp.rm(path.join(sameNameCopy, '.ensemble-backup', 'identity-inherited-since'), { force: true });
      assert.deepEqual(await fresh().listSnapshots(shared, sameNameCopy), []);

      // 3. Original upgrades, then a same-name copy loses identity-foreign (v1.26.2-v1.26.30) and is copied again.
      assert.deepEqual((await fresh().listSnapshots(shared, a)).map((s) => s.name).sort(), originals);
      await fsp.mkdir(path.join(tmp, 'third'));
      const upgradedCopy = path.join(tmp, 'third', 'Novel A');
      await fsp.cp(a, upgradedCopy, { recursive: true });
      assert.deepEqual(await manager.listSnapshots(shared, upgradedCopy), []);
      await fsp.rm(path.join(upgradedCopy, '.ensemble-backup', 'identity-foreign'));
      assert.deepEqual(await fresh().listSnapshots(shared, upgradedCopy), []);
      await fsp.mkdir(path.join(tmp, 'fourth'));
      const copyOfCopy = path.join(tmp, 'fourth', 'Novel A');
      await fsp.cp(upgradedCopy, copyOfCopy, { recursive: true });
      assert.deepEqual(await manager.listSnapshots(shared, copyOfCopy), []);

      for (const name of originals) assert.ok(fs.existsSync(path.join(shared, name)));
      assert.deepEqual((await manager.listSnapshots(shared, a)).map((s) => s.name).sort(), originals);
    });
  });

  describe('snapshots taken while read-only', () => {
    const posixOnly = process.platform === 'win32' || process.getuid?.() === 0;
    const locked = [];
    const lock = async (dir) => { await fsp.chmod(dir, 0o555); locked.push(dir); };
    const unlock = async (dir) => { await fsp.chmod(dir, 0o755); };
    const moveLocked = async (from, to) => { await unlock(from); await fsp.rename(from, to); await lock(to); };
    afterEach(async () => { for (const d of locked.splice(0)) await fsp.chmod(d, 0o755).catch(() => {}); });

    const pathIdOf = (realParent, name) => {
      const hex = createHash('sha256').update(path.join(realParent, name)).digest('hex');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    };
    const snapshotId = (name) => name.match(/--([0-9a-f-]{36})--/)[1];
    const mintedShape = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
    const names = async (shared, proj) => (await fresh().listSnapshots(shared, proj)).map((s) => s.name).sort();
    const forgetOrigins = (shared) => fsp.rm(path.join(shared, '.ensemble-snapshot-origins.json'), { force: true });
    const target = (suffix = 'Renamed') => path.join(tmp, 'new-unrelated', 'u', 'v', 'w', 'x', 'y', 'z', suffix);
    const LATER = 120;

    async function findParent(baseDir, name, wantMinted) {
      for (let i = 0; ; i += 1) {
        const parent = path.join(baseDir, `p${i}`);
        await fsp.mkdir(parent, { recursive: true });
        if (mintedShape(pathIdOf(await fsp.realpath(parent), name)) === wantMinted) return parent;
      }
    }

    async function readOnlySnapshots(project, shared, count = 2) {
      await sleep(20);
      await lock(project);
      const made = [];
      for (let i = 0; i < count; i += 1) {
        made.push(await createBackupManager({ fs, path, now: () => new Date(2026, 0, 1, 0, 0, i) })
          .createSnapshot(project, shared, { automatic: i === count - 1 }));
      }
      assert.equal(fs.existsSync(path.join(project, '.ensemble-backup')), false);
      return made;
    }

    async function distantOlderSnapshots(projectName = 'Novel A', { beforeSnapshots, keepImages = true } = {}) {
      const deep = path.join(tmp, 'old-unrelated', 'a', 'b', 'c', 'd', 'e', 'f');
      const base = await findParent(deep, 'Novel A', true);
      const project = await makeProject(path.join(base, 'Novel A'), projectName);
      if (!keepImages) await fsp.rm(path.join(project, 'img'), { recursive: true });
      const shared = path.join(tmp, 'shared');
      const rawId = pathIdOf(await fsp.realpath(base), 'Novel A');
      if (beforeSnapshots) await beforeSnapshots(project);
      const made = await readOnlySnapshots(project, shared, 2);
      const earlier = [];
      for (const snap of made) {
        const old = path.join(shared, snap.name.replace(snapshotId(snap.name), rawId));
        await fsp.rename(snap.path, old);
        earlier.push(path.basename(old));
      }
      assert.equal((await manager.listSnapshots(shared, project)).length, 2);
      return { project, shared, earlier: earlier.sort() };
    }

    async function changeEveryFile(root, change) {
      const later = new Date(Date.now() + 5000);
      for (const file of await everyFile(root)) {
        if (change === 'edit') await fsp.appendFile(file, '\n');
        if (change === 'replace') {
          const buf = await fsp.readFile(file);
          await fsp.writeFile(`${file}.tmp.1`, Buffer.concat([buf, Buffer.from('\n')]));
          await fsp.rename(`${file}.tmp.1`, file);
        }
        await fsp.utimes(file, later, later);
      }
    }

    async function useInApp(root) {
      for (const file of await everyFile(root)) {
        if (file.includes(`${path.sep}.ensemble-backup${path.sep}`)) continue;
        const content = await fsp.readFile(file, 'utf8');
        const mod = new Date().toISOString();
        const next = file.endsWith('.json') ? JSON.stringify({ ...JSON.parse(content), modified: mod }) : `${content}\n${mod}\n`;
        await fsp.writeFile(`${file}.tmp.1`, next);
        await fsp.rename(`${file}.tmp.1`, file);
      }
      await fsp.writeFile(path.join(root, 'characters', 'newbie.md'), '# Newbie');
    }

    async function moveAcrossDisks(from, to, { locked: keepLocked = false, copyFn = copyKeepingTimes } = {}) {
      await unlock(from);
      await copyFn(from, to);
      await sleep(20);
      await fsp.rm(from, { recursive: true });
      if (keepLocked) await lock(to);
    }

    async function assertStillListed(shared, dir, earlier, { locked: isLocked = true } = {}) {
      if (isLocked) {
        assert.deepEqual(await names(shared, dir), earlier);
        assert.deepEqual((await fresh().pruneSnapshots(shared, 0, dir)).removed, []);
        await unlock(dir);
      }
      const own = await fresh().createSnapshot(dir, shared, { automatic: true });
      const listed = await fresh().listSnapshots(shared, dir);
      assert.equal(listed.length, 3);
      assert.deepEqual(listed.filter((s) => s.legacy).map((s) => s.name).sort(), earlier);
      assert.deepEqual((await fresh().pruneSnapshots(shared, 10, dir)).removed, []);
      for (const n of earlier) assert.ok(fs.existsSync(path.join(shared, n)));
      return own;
    }

    test('making writable records aliases, non-minted & minted path hashes move/rename cleanly, copies & others get none', { skip: posixOnly }, async () => {
      // 1. Minted-shaped parent: new snapshots adjust version nibble; older rawPathId snapshots stay own & alias on unlock.
      const mParent = await findParent(tmp, 'Novel A', true);
      const mProj = await makeProject(path.join(mParent, 'Novel A'), 'Novel A');
      const shared1 = path.join(tmp, 'shared1');
      const rawId = pathIdOf(await fsp.realpath(mParent), 'Novel A');
      const made = await readOnlySnapshots(mProj, shared1, 2);
      assert.ok(made.every((s) => !mintedShape(snapshotId(s.name))));
      // Rename one snapshot to the v1.22.11-v1.26.16 raw hash.
      const rawSnap = path.join(shared1, made[0].name.replace(snapshotId(made[0].name), rawId));
      await fsp.rename(made[0].path, rawSnap);
      const expected1 = [path.basename(rawSnap), made[1].name].sort();
      assert.deepEqual(await names(shared1, mProj), expected1);

      await unlock(mProj);
      const own = await fresh().createSnapshot(mProj, shared1, { automatic: true });
      const listed = await fresh().listSnapshots(shared1, mProj);
      assert.deepEqual(listed.map((s) => s.name).sort(), [...expected1, own.name].sort());
      assert.ok(listed.every((s) => !s.legacy));
      assert.deepEqual((await manager.pruneSnapshots(shared1, 0, mProj)).removed, [own.name]);

      // Copy & another project never claim or prune them.
      const copy = path.join(tmp, 'Novel A cp');
      await fsp.cp(mProj, copy, { recursive: true });
      const other = await makeProject(path.join(tmp, 'Novel B'), 'Novel B');
      assert.deepEqual(await names(shared1, other), []);
      const copyOwn = await manager.createSnapshot(copy, shared1, { automatic: true });
      assert.deepEqual(await names(shared1, copy), [copyOwn.name]);
      assert.deepEqual((await manager.pruneSnapshots(shared1, 0, copy)).removed, [copyOwn.name]);

      // 2. Nearby move & rename while read-only (unrecorded upgrade path covers pathOrigin/nearbyFolders + !MINTED_ID_PATTERN).
      const nParent = await findParent(tmp, 'Novel C', false);
      const nProj = await makeProject(path.join(nParent, 'Novel C'), 'Novel C');
      const shared2 = path.join(tmp, 'shared2');
      const nSnaps = (await readOnlySnapshots(nProj, shared2, 2)).map((s) => s.name).sort();
      // Copy while original exists (recorded) gets none.
      const copy2 = path.join(nParent, 'Novel C cp');
      await unlock(nProj); await fsp.cp(nProj, copy2, { recursive: true }); await lock(nProj);
      assert.deepEqual(await names(shared2, copy2), []);
      await forgetOrigins(shared2);

      const moved2 = path.join(tmp, 'elsewhere', 'Novel C (final)');
      await fsp.mkdir(path.dirname(moved2), { recursive: true });
      await moveLocked(nProj, moved2);
      const listed2 = await fresh().listSnapshots(shared2, moved2);
      assert.deepEqual(listed2.map((s) => s.name).sort(), nSnaps);
      assert.ok(listed2.every((s) => s.legacy && s.legacyProjectName === 'Novel C'));
      // Different projectName in same area gets none.
      const diff = await makeProject(path.join(tmp, 'elsewhere', 'Novel D'), 'Novel D');
      assert.deepEqual(await names(shared2, diff), []);

      // 3. Nearby older rawPathId rename without projectName (covers renamedFromHere without projectName).
      const mParent2 = await findParent(path.join(tmp, 'sub'), 'Novel E', true);
      const eProj = await makeProject(path.join(mParent2, 'Novel E'));
      const shared3 = path.join(tmp, 'shared3');
      const eRaw = pathIdOf(await fsp.realpath(mParent2), 'Novel E');
      const eMade = await readOnlySnapshots(eProj, shared3, 1);
      const eOld = path.join(shared3, eMade[0].name.replace(snapshotId(eMade[0].name), eRaw));
      await fsp.rename(eMade[0].path, eOld);
      await forgetOrigins(shared3);
      const eMoved = path.join(mParent2, 'Novel E renamed');
      // Copy while original exists (unrecorded minted-looking raw hash) hits pathOrigin === 'exists'.
      const eCopy = path.join(mParent2, 'Novel E cp');
      await unlock(eProj); await fsp.cp(eProj, eCopy, { recursive: true }); await lock(eProj);
      assert.deepEqual(await names(shared3, eCopy), []);
      await moveLocked(eProj, eMoved);
      assert.deepEqual(await names(shared3, eMoved), [path.basename(eOld)]);
    });

    test('distant move (same-disk, cross-disk mv, cp -r + rm, mv + app use) keeps snapshots through touch/edit/replace', { skip: posixOnly }, async () => {
      // 1. Same-disk move + replace files + delete old parent -> claimed persists across edits; copy of moved gets none.
      const s1 = await distantOlderSnapshots('Novel A');
      const dest1 = target('SameDisk');
      await fsp.mkdir(path.dirname(dest1), { recursive: true });
      await unlock(s1.project);
      await fsp.rename(s1.project, dest1);
      await fsp.rm(path.join(tmp, 'old-unrelated'), { recursive: true });
      await changeEveryFile(dest1, 'replace');
      assert.deepEqual(await names(s1.shared, dest1), s1.earlier);
      const own1 = await assertStillListed(s1.shared, dest1, s1.earlier, { locked: false });
      await changeEveryFile(dest1, 'edit');
      assert.equal((await fresh().listSnapshots(s1.shared, dest1)).filter((s) => s.legacy).length, 2);
      assert.deepEqual((await fresh().pruneSnapshots(s1.shared, 0, dest1)).removed, [own1.name]);

      const copyOfMoved = path.join(tmp, 'elsewhere', 'SameDisk');
      await fsp.mkdir(path.dirname(copyOfMoved), { recursive: true });
      await fsp.cp(dest1, copyOfMoved, { recursive: true, preserveTimestamps: true });
      assert.ok((await names(s1.shared, copyOfMoved)).every((n) => !s1.earlier.includes(n)));

      // 2. Cross-disk mv (unrecorded, read-only, touched & edited) -> sharesLineage + claimed.
      await fsp.rm(s1.shared, { recursive: true });
      const s2 = await distantOlderSnapshots('Novel A');
      await forgetOrigins(s2.shared);
      await sleep(LATER);
      const dest2 = target('CrossDisk');
      await moveAcrossDisks(s2.project, dest2, { locked: true });
      await fsp.rm(path.join(tmp, 'old-unrelated'), { recursive: true });
      await changeEveryFile(dest2, 'edit');
      await assertStillListed(s2.shared, dest2, s2.earlier, { locked: true });

      // 3. Cross-disk cp -r + rm (recorded) and mv + app use (unrecorded) -> sameLayoutLater.
      await fsp.rm(s2.shared, { recursive: true });
      const s3 = await distantOlderSnapshots('Novel A', { keepImages: false });
      await sleep(LATER);
      const dest3 = target('CpRm');
      await moveAcrossDisks(s3.project, dest3, { locked: true, copyFn: (f, t) => fsp.cp(f, t, { recursive: true }) });
      await assertStillListed(s3.shared, dest3, s3.earlier, { locked: true });

      await fsp.rm(s3.shared, { recursive: true });
      const s4 = await distantOlderSnapshots('Novel A', { keepImages: false });
      await forgetOrigins(s4.shared);
      await sleep(LATER);
      const dest4 = target('AppUse');
      await moveAcrossDisks(s4.project, dest4);
      await sleep(LATER);
      await useInApp(dest4);
      assert.deepEqual(await names(s4.shared, dest4), s4.earlier);
      await assertStillListed(s4.shared, dest4, s4.earlier, { locked: false });
    });

    test('old-path occupant (including reused inode) and different projectName never claim moved snapshots (M1)', { skip: posixOnly }, async () => {
      const { project, shared, earlier } = await distantOlderSnapshots('Novel A');
      await sleep(LATER);
      const dest = target();
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await moveAcrossDisks(project, dest, { locked: true });

      // New unrelated project at old path, simulating ext4 inode reuse (different creation time).
      await makeProject(project, 'Novel A');
      await fsp.writeFile(path.join(project, 'characters', 'other.md'), '# Other');
      const originsFile = path.join(shared, '.ensemble-snapshot-origins.json');
      const recorded = JSON.parse(await fsp.readFile(originsFile, 'utf8'));
      const key = await fsp.stat(project, { bigint: true });
      const oldId = snapshotId(earlier[0]);
      recorded[oldId] = { ...recorded[oldId], dev: String(key.dev), ino: String(key.ino) };
      await fsp.writeFile(originsFile, JSON.stringify(recorded));

      // Different projectName with identical files also gets none.
      const diffName = path.join(tmp, 'far', 'Other');
      await fsp.cp(dest, diffName, { recursive: true });
      await unlock(diffName);
      await fsp.writeFile(path.join(diffName, 'ensemble.json'), JSON.stringify({ projectName: 'Other', settings: {} }));
      assert.deepEqual(await names(shared, diffName), []);

      await assertStillListed(shared, dest, earlier, { locked: true });
      assert.deepEqual(await names(shared, project), []);
      assert.deepEqual((await fresh().pruneSnapshots(shared, 0, project)).removed, []);
    });

    test('earlier copies, twins, and same-folder-name projects never keep original snapshots (M4)', { skip: posixOnly }, async () => {
      // Backdate original files/folders by 5s so earlier copies have clearly newer times without a 3s sleep.
      const past = new Date(Date.now() - 5000);
      const others = {};
      const { project, shared, earlier } = await distantOlderSnapshots('Novel A', {
        beforeSnapshots: async (original) => {
          for (const f of await everyFile(original)) await fsp.utimes(f, past, past);
          for (const rel of ['locations/_nested', 'locations', 'characters', 'img', '']) {
            await fsp.utimes(path.join(original, rel), past, past);
          }
          const far = path.join(tmp, 'far-away', 'p', 'q', 'r', 's');
          await fsp.mkdir(far, { recursive: true });
          others.copy = path.join(far, 'Novel A cp');
          await fsp.cp(original, others.copy, { recursive: true });
          others.twin = await makeProject(path.join(far, 'other', 'Novel A twin'), 'Novel A');
          others.sameName = await makeProject(path.join(far, 'same', 'Novel A'), 'Novel A');
          await sleep(LATER);
        },
      });

      // Recorded: coexisted rejects earlier copy/twin; original never lists their snapshots.
      const copySnap = (await fresh().createSnapshot(others.copy, shared)).name;
      assert.deepEqual(await names(shared, others.copy), [copySnap]);
      assert.deepEqual(await names(shared, others.twin), []);
      assert.deepEqual(await names(shared, project), earlier);

      // Unrecorded (upgrade): earlier copy & twin opened first get none; same-name twin gives up once original lists.
      await fsp.rm(path.join(shared, copySnap));
      await forgetOrigins(shared);
      assert.deepEqual(await names(shared, others.copy), []);
      assert.deepEqual(await names(shared, others.twin), []);
      await fresh().listSnapshots(shared, others.sameName);
      assert.deepEqual((await fresh().pruneSnapshots(shared, 0, others.sameName)).removed, []);
      assert.deepEqual(await names(shared, project), earlier);
      assert.deepEqual(await names(shared, others.sameName), []);
    });

    test('close earlier copy, later copies, and v1.26.34 claims give way to the moved project (M2 & Case 1)', { skip: posixOnly }, async () => {
      // 1. Close copy made just before snapshots; original moved same-disk + app use -> archivedFoldersSince (birthtime) wins.
      let closeCopy;
      const c1 = await distantOlderSnapshots('Novel A', {
        keepImages: false,
        beforeSnapshots: async (original) => {
          await sleep(30);
          closeCopy = path.join(tmp, 'far', 'q', 'r', 'Copy');
          await fsp.mkdir(path.dirname(closeCopy), { recursive: true });
          await fsp.cp(original, closeCopy, { recursive: true });
        },
      });
      await forgetOrigins(c1.shared);
      await sleep(LATER);
      const dest1 = target('MovedSameDisk');
      await fsp.mkdir(path.dirname(dest1), { recursive: true });
      await moveLocked(c1.project, dest1);
      await unlock(dest1);
      await sleep(LATER);
      await useInApp(dest1);
      assert.ok((await fresh().listSnapshots(c1.shared, closeCopy)).every((s) => s.legacy));
      assert.deepEqual(await names(c1.shared, dest1), c1.earlier);
      assert.deepEqual(await names(c1.shared, closeCopy), []);

      // 2. cp -a copy made AFTER move (bothAfterMove) gives them up once the moved project is listed.
      await fsp.rm(c1.shared, { recursive: true });
      const c2 = await distantOlderSnapshots('Novel A');
      await sleep(LATER);
      const moved = target('MovedCross');
      await fsp.mkdir(path.dirname(moved), { recursive: true });
      await moveAcrossDisks(c2.project, moved, { locked: true });
      await sleep(LATER);
      const laterCpA = path.join(tmp, 'far-copies', 'LaterCpA');
      await fsp.mkdir(path.dirname(laterCpA), { recursive: true });
      await copyKeepingTimes(moved, laterCpA);
      await unlock(laterCpA);
      await fresh().listSnapshots(c2.shared, laterCpA);
      await assertStillListed(c2.shared, moved, c2.earlier, { locked: true });
      assert.ok((await names(c2.shared, laterCpA)).every((n) => !c2.earlier.includes(n)));

      // 3. Later cp -r copy with v1.26.34 claim (no kind/born) gives them back to the moved project.
      await fsp.rm(c2.shared, { recursive: true });
      const c3 = await distantOlderSnapshots('Novel A');
      await sleep(LATER);
      const moved3 = target('MovedV26');
      await moveAcrossDisks(c3.project, moved3, { locked: true });
      const v26Copy = path.join(tmp, 'far-copies', 'V26');
      await fsp.cp(moved3, v26Copy, { recursive: true });
      await unlock(v26Copy);
      await changeEveryFile(v26Copy, 'touch');
      await fresh().createSnapshot(v26Copy, c3.shared);
      const copyId = (await fsp.readFile(path.join(v26Copy, '.ensemble-backup', 'identity'), 'utf8')).split('\n')[0];
      const oldId = snapshotId(c3.earlier[0]);
      await fsp.writeFile(path.join(v26Copy, '.ensemble-backup', 'identity-claimed'), `${copyId}\n${oldId}\n`);
      const key = await fsp.stat(v26Copy, { bigint: true });
      const originsFile = path.join(c3.shared, '.ensemble-snapshot-origins.json');
      const recorded = JSON.parse(await fsp.readFile(originsFile, 'utf8'));
      recorded[oldId] = { path: await fsp.realpath(v26Copy), dev: String(key.dev), ino: String(key.ino) };
      await fsp.writeFile(originsFile, JSON.stringify(recorded));

      await assertStillListed(c3.shared, moved3, c3.earlier, { locked: true });
      assert.ok((await names(c3.shared, v26Copy)).every((n) => !c3.earlier.includes(n)));
    });

    test('backups made after snapshots give way to project moved cross-disk (Cases 3 & 4, recorded & unrecorded)', { skip: posixOnly }, async () => {
      for (const [method, moveKind, recorded, openBefore] of [
        ['cp -a', 'mv', true, false],
        ['cp -a', 'mv', false, true],
        ['cp -r', 'cp -r + rm', true, false],
        ['cp -a', 'mv + app use', true, false],
      ]) {
        const sub = path.join(tmp, `case-${method}-${moveKind}-${recorded}`.replace(/\s+/g, '_'));
        await fsp.mkdir(sub, { recursive: true });
        const { project, shared, earlier } = await distantOlderSnapshots('Novel A', { keepImages: false });
        if (!recorded) await forgetOrigins(shared);
        await sleep(LATER);

        const backup = path.join(sub, 'backup', 'Novel A');
        await fsp.mkdir(path.dirname(backup), { recursive: true });
        if (method === 'cp -a') await copyKeepingTimes(project, backup);
        else await fsp.cp(project, backup, { recursive: true });
        await unlock(backup);

        if (openBefore) assert.ok((await fresh().listSnapshots(shared, backup)).every((s) => s.legacy));
        await sleep(LATER);

        const dest = path.join(sub, 'moved', 'Renamed');
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await moveAcrossDisks(project, dest, {
          copyFn: moveKind === 'cp -r + rm' ? (f, t) => fsp.cp(f, t, { recursive: true }) : copyKeepingTimes,
        });
        if (moveKind === 'mv + app use') { await sleep(LATER); await useInApp(dest); }

        if (!openBefore) assert.ok((await fresh().listSnapshots(shared, backup)).every((s) => s.legacy));
        assert.deepEqual(await names(shared, dest), earlier);
        assert.deepEqual((await names(shared, backup)).filter((n) => earlier.includes(n)), []);
        await assertStillListed(shared, dest, earlier, { locked: false });
        assert.deepEqual((await names(shared, backup)).filter((n) => earlier.includes(n)), []);

        await fsp.rm(shared, { recursive: true, force: true });
        await fsp.rm(path.join(tmp, 'old-unrelated'), { recursive: true, force: true });
      }
    });
  });
});
