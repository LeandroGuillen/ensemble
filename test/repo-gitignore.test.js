'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs').promises;
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createBackupManager } = require('../lib/backup-manager');
const { register } = require('../lib/dialog-handlers');
const { setWorkFolder } = require('../lib/path-guard');
const { ok, err } = require('../lib/ipc-result');
const IPC = require('../ipc-channels.json');

const repo = path.resolve(__dirname, '..');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' });
let inCheckout = false;
try { inCheckout = git(repo, 'rev-parse', '--is-inside-work-tree').trim() === 'true'; } catch {}
const skip = inCheckout ? false : 'not a git checkout';

async function initDemoCheckout(checkout) {
  await fsp.mkdir(checkout, { recursive: true });
  await fsp.copyFile(path.join(repo, '.gitignore'), path.join(checkout, '.gitignore'));
  for (const file of git(repo, 'ls-files', '-z', 'examples/demo-project').split('\0').filter(Boolean)) {
    await fsp.mkdir(path.dirname(path.join(checkout, file)), { recursive: true });
    await fsp.copyFile(path.join(repo, file), path.join(checkout, file));
  }
  git(checkout, 'init', '-q');
  git(checkout, 'add', '-A');
  git(checkout, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'init');
  return path.join(checkout, 'examples', 'demo-project');
}

test('backup folders are gitignored, untracked, and demo carries .ensemble-demo marker', { skip }, () => {
  const paths = [
    'examples/demo-project/.ensemble-backup/state.json',
    'examples/demo-project/.ensemble-backup/snapshots/ensemble-auto-backup-20261108-120000.zip',
    'examples/ensemble-backups/ensemble-backup-20261108-120000.zip',
    '.ensemble-backup/state.json',
    'some/nested/project/.ensemble-backup/identity',
  ];
  const ignored = git(repo, 'check-ignore', '--no-index', ...paths).split('\n').filter(Boolean);
  assert.deepEqual(ignored, paths);

  const trackedBackups = git(repo, 'ls-files').split('\n')
    .filter((f) => f.split('/').some((s) => s === '.ensemble-backup' || s === 'ensemble-backups'));
  assert.deepEqual(trackedBackups, []);
  assert.ok(git(repo, 'ls-files', 'examples/demo-project/.ensemble-demo').trim());
});

test('demo snapshots and opening the committed demo through dialog-handlers leave checkout clean', { skip }, async (t) => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'ensemble-gitignore-'));
  t.after(async () => {
    setWorkFolder(null);
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  // 1. Opening via dialog-handlers copies to userData, persists edits & update snapshot outside checkout.
  const checkout = path.join(tmp, 'checkout');
  const demo = await initDemoCheckout(checkout);
  let version = '1.0.0';
  const userData = path.join(tmp, 'userData');
  const handlers = new Map();
  register({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    dialog: {}, getMainWindow: () => null, fs: fsp, path, IPC, ok, err,
    recentProjectsPath: path.join(userData, 'recent-projects.json'),
    app: { getVersion: () => version, getPath: () => userData },
    backupManager: createBackupManager({ fs, path }),
  });
  const invoke = (channel, ...args) => handlers.get(channel)({}, ...args);

  const opened = await invoke(IPC.resolveProjectFolder, demo);
  assert.equal(opened.success, true, opened.error);
  assert.equal(opened.demoCopy, true);
  const project = opened.path;
  assert.ok(path.relative(checkout, project).startsWith('..'));
  assert.equal((await invoke(IPC.setWorkFolder, project)).success, true);

  const metadata = JSON.parse(await fsp.readFile(path.join(project, 'ensemble.json'), 'utf8'));
  metadata.lastSession = { ...metadata.lastSession, lastRoute: '/locations' };
  await fsp.writeFile(path.join(project, 'ensemble.json'), JSON.stringify(metadata, null, 2));

  version = '1.0.1';
  assert.equal((await invoke(IPC.resolveProjectFolder, demo)).path, project);
  assert.equal((await invoke(IPC.setWorkFolder, project)).success, true);
  assert.equal((await fsp.readdir(path.join(project, '.ensemble-backup', 'snapshots'))).filter((n) => n.endsWith('.zip')).length, 1);
  assert.equal(git(checkout, 'status', '--porcelain', '--untracked-files=all', '--ignored'), '');
  assert.equal(JSON.parse(await fsp.readFile(path.join(project, 'ensemble.json'), 'utf8')).lastSession.lastRoute, '/locations');

  // 2. Even an in-place auto snapshot inside the checkout is fully gitignored.
  const manager = createBackupManager({ fs, path });
  assert.equal((await manager.maybeAutoSnapshotBeforeMigration(demo, { currentAppVersion: '1.0.0' })).reason, 'first-open');
  const update = await manager.maybeAutoSnapshotBeforeMigration(demo, { currentAppVersion: '1.0.1' });
  assert.equal(update.reason, 'migrated');
  assert.ok(fs.existsSync(update.snapshot.path));
  assert.equal(git(checkout, 'status', '--porcelain', '--untracked-files=all'), '');
});
