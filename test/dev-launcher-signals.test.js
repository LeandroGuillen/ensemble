const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { descendantPids, forwardSignals, supervise } = require('../lib/forward-signals');

const repo = path.join(__dirname, '..');
const posix = process.platform !== 'win32';

function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null, signalCode: null, pid: 4242, killed: [],
    kill(signal) { this.killed.push(signal); },
  });
  return child;
}

function fakeProc() {
  return Object.assign(new EventEmitter(), {
    pid: 1, calls: [],
    kill(pid, signal) { this.calls.push(['kill', pid, signal]); },
    exit(code) { this.calls.push(['exit', code]); },
  });
}

it('forwardSignals, descendantPids, and supervise forward signals, walk trees, handle win32, and mirror exits', () => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const child = fakeChild(), proc = fakeProc();
    forwardSignals(child, { proc, platform: 'linux', listDescendants: () => [] });
    proc.emit(signal);
    assert.deepEqual(child.killed, [signal]);
  }

  // Snapshot descendants before signalling child; ignore ESRCH on already-exited pid.
  const order = [];
  const child = fakeChild(), proc = fakeProc();
  child.kill = (signal) => order.push(['child', signal]);
  forwardSignals(child, {
    proc, platform: 'linux',
    listDescendants: (pid) => { order.push(['snapshot', pid]); return [11, 12, 13]; },
    killPid: (pid, signal) => { order.push([pid, signal]); if (pid === 12) throw new Error('ESRCH'); },
  });
  proc.emit('SIGTERM');
  assert.deepEqual(order, [['snapshot', 4242], ['child', 'SIGTERM'], [11, 'SIGTERM'], [12, 'SIGTERM'], [13, 'SIGTERM']]);

  // Already-exited child is not signalled.
  const doneChild = fakeChild(), doneProc = fakeProc();
  forwardSignals(doneChild, { proc: doneProc, platform: 'linux' });
  doneChild.exitCode = 0;
  doneProc.emit('SIGTERM');
  assert.deepEqual(doneChild.killed, []);

  // Windows uses taskkill /T.
  const winChild = fakeChild(), winProc = fakeProc(), taskkills = [];
  forwardSignals(winChild, { proc: winProc, platform: 'win32', spawnSync: (...a) => taskkills.push(a) });
  winProc.emit('SIGTERM');
  assert.deepEqual(winChild.killed, []);
  assert.deepEqual(taskkills[0].slice(0, 2), ['taskkill', ['/pid', '4242', '/T', '/F']]);

  // descendantPids walks ps output and falls back to [] on error.
  const ps = '  1     0\n 4242   1\n 4300 4242\n 4301 4300\n 4302 4301\n 4400 4242\n 9000   1\n';
  assert.deepEqual([...descendantPids(4242, () => ps)].sort(), [4300, 4301, 4302, 4400]);
  assert.deepEqual(descendantPids(4242, () => { throw new Error('no ps'); }), []);

  // supervise disposes handlers before re-raising signal and mirrors exit codes.
  const sChild = fakeChild(), sProc = fakeProc();
  supervise(sChild, { proc: sProc, platform: 'linux' });
  assert.equal(sProc.listenerCount('SIGTERM'), 1);
  sChild.emit('exit', null, 'SIGTERM');
  assert.equal(sProc.listenerCount('SIGTERM'), 0);
  assert.deepEqual(sProc.calls, [['kill', 1, 'SIGTERM'], ['exit', 1]]);

  const cChild = fakeChild(), cProc = fakeProc();
  supervise(cChild, { proc: cProc, platform: 'linux' });
  cChild.emit('exit', 3, null);
  assert.deepEqual(cProc.calls, [['exit', 3]]);
});

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitFor(pred, ms, label) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${label}`);
}

describe('dev launchers with fakes (real processes)', { skip: !posix && 'POSIX only' }, () => {
  let root, pidDir, fakeElectron;
  const seen = new Set();

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ensemble-launcher-'));
    pidDir = path.join(root, 'pids');
    fs.mkdirSync(pidDir);
    for (const dir of ['scripts', 'lib', 'node_modules/.bin']) fs.mkdirSync(path.join(root, dir), { recursive: true });
    for (const f of ['scripts/electron-dev.js', 'scripts/run-electron.js', 'lib/dev-server.js', 'lib/forward-signals.js']) {
      fs.copyFileSync(path.join(repo, f), path.join(root, f));
    }
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"launcher-fixture","version":"0.0.0","private":true}');
    fs.symlinkSync(path.join(repo, 'node_modules', 'concurrently'), path.join(root, 'node_modules', 'concurrently'));
    fs.symlinkSync('../concurrently/dist/bin/concurrently.js', path.join(root, 'node_modules', '.bin', 'concurrently'));
    const writeExec = (file, body) => { fs.writeFileSync(file, `#!${process.execPath}\n${body}\n`); fs.chmodSync(file, 0o755); };
    const sleeper = (name) =>
      `require('fs').writeFileSync(${JSON.stringify(pidDir)} + '/${name}.' + process.pid, '');\n` +
      `if (process.env.FAKE_EXIT_CODE) process.exit(Number(process.env.FAKE_EXIT_CODE));\nsetInterval(() => {}, 1000);`;
    writeExec(path.join(root, 'node_modules', '.bin', 'ng'), sleeper('ng'));
    writeExec(path.join(root, 'node_modules', '.bin', 'wait-on'), 'process.exit(0);');
    fakeElectron = path.join(root, 'fake-electron');
    writeExec(fakeElectron, sleeper('electron'));
  });

  after(() => {
    for (const f of fs.readdirSync(pidDir)) seen.add(Number(f.split('.')[1]));
    for (const pid of seen) if (alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  });

  const pidsOf = (name) => fs.readdirSync(pidDir).filter((f) => f.startsWith(`${name}.`)).map((f) => Number(f.split('.')[1]));
  const clearPids = () => {
    for (const f of fs.readdirSync(pidDir)) { seen.add(Number(f.split('.')[1])); fs.rmSync(path.join(pidDir, f)); }
  };
  const launch = (script, extraEnv = {}) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts', script)], {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, ENSEMBLE_ELECTRON_BIN: fakeElectron, ENSEMBLE_DEV_PORT: '4999', ...extraEnv },
    });
    return { child, exited: new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal }))) };
  };

  it('run-electron.js forwards SIGTERM and mirrors child exit code', async () => {
    clearPids();
    const { child, exited } = launch('run-electron.js');
    await waitFor(() => pidsOf('electron').length === 1, 10_000, 'fake electron');
    const [electronPid] = pidsOf('electron');
    process.kill(child.pid, 'SIGTERM');
    assert.equal((await exited).signal, 'SIGTERM');
    await waitFor(() => !alive(electronPid), 5_000, 'electron to exit');

    clearPids();
    assert.deepEqual(await launch('run-electron.js', { FAKE_EXIT_CODE: '3' }).exited, { code: 3, signal: null });
  });

  it('kill -TERM electron-dev.js leaves no concurrently, ng or electron orphans', { timeout: 60_000 }, async () => {
    clearPids();
    const { child, exited } = launch('electron-dev.js');
    await waitFor(() => pidsOf('electron').length === 1 && pidsOf('ng').length === 1, 30_000, 'fake ng + electron');
    const tree = descendantPids(child.pid);
    for (const pid of tree) seen.add(pid);
    assert.ok(tree.length >= 3, `expected launcher tree, got ${tree}`);
    for (const pid of [...pidsOf('ng'), ...pidsOf('electron')]) assert.ok(tree.includes(pid));

    process.kill(child.pid, 'SIGTERM');
    await exited;
    await waitFor(() => tree.every((pid) => !alive(pid)), 5_000, `no orphans (left: ${tree.filter(alive)})`);
  });
});
