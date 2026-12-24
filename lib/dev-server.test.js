const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  DEFAULT_DEV_PORT,
  ELECTRON_EXTRA_ARGS_ENV,
  ELECTRON_BIN_ENV,
  devServerPort,
  devServerUrl,
  localhostUrl,
  posixQuote,
  cmdQuote,
  resolveElectronBinary,
  buildElectronSpawn,
  buildNgServeArgv,
  buildNgServeCommand,
  buildElectronDevCommands,
  buildElectronDevArgv,
  buildElectronDevCommand,
  encodeElectronExtraArgs,
  decodeElectronExtraArgs,
} = require('./dev-server');

test('devServerPort, devServerUrl, and quoting helpers handle valid and invalid inputs', () => {
  assert.equal(devServerPort({}), DEFAULT_DEV_PORT);
  assert.equal(devServerPort({ ENSEMBLE_DEV_PORT: '  4301  ' }), 4301);
  assert.equal(devServerUrl({}), 'http://localhost:4200');
  assert.equal(devServerUrl({ ENSEMBLE_DEV_PORT: '4301' }), 'http://localhost:4301');
  assert.equal(localhostUrl(4301), 'http://localhost:4301');

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    for (const raw of [undefined, '', '   ', 'abc', '12ab', '0', '70000', '-1', '4200.5']) {
      assert.equal(devServerPort({ ENSEMBLE_DEV_PORT: raw }), 4200);
    }
    warnings.length = 0;
    buildElectronDevCommands({ ENSEMBLE_DEV_PORT: 'nope' }, [], { platform: 'linux', runnerPath: '/r/run-electron.js' });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /Invalid ENSEMBLE_DEV_PORT/);
  } finally {
    console.warn = origWarn;
  }

  assert.equal(posixQuote('--user-data-dir=/tmp/$HOME x'), `'--user-data-dir=/tmp/$HOME x'`);
  assert.equal(posixQuote("it's"), `'it'\\''s'`);
  assert.equal(cmdQuote('C:\\Users\\foo bar'), '"C:\\Users\\foo bar"');
  assert.equal(cmdQuote('C:\\Users\\%USERNAME%\\App Data'), '"C:\\Users\\%%USERNAME%%\\App Data"');
});

test('resolveElectronBinary, buildElectronSpawn, and dev command builders', () => {
  const extras = ['--user-data-dir=/tmp/$HOME x', '--a=`id`', '--b=$(id)'];
  const envSpawn = buildElectronSpawn(extras, { env: { [ELECTRON_BIN_ENV]: '/tmp/fake-electron' }, platform: 'linux' });
  assert.deepEqual(resolveElectronBinary({ env: { [ELECTRON_BIN_ENV]: '/tmp/fake-electron' } }), { bin: '/tmp/fake-electron', source: 'env' });
  assert.deepEqual({ command: envSpawn.command, args: envSpawn.args, shell: envSpawn.shell }, { command: '/tmp/fake-electron', args: ['.', ...extras], shell: false });

  const winExe = 'C:\\Program Files\\electron\\electron.exe';
  assert.deepEqual(resolveElectronBinary({ env: {}, platform: 'win32', requireElectron: () => winExe }), { bin: winExe, source: 'require' });
  const winReq = buildElectronSpawn(['--pct=%VAR%'], { env: {}, platform: 'win32', requireElectron: () => winExe });
  assert.equal(winReq.shell, false);
  assert.deepEqual(winReq.args, ['.', '--pct=%VAR%']);

  const winPath = buildElectronSpawn(['--user-data-dir=C:\\a b', '%VAR%'], {
    env: {}, platform: 'win32', requireElectron: () => { throw new Error('missing'); },
  });
  assert.equal(winPath.shell, true);
  assert.equal(winPath.command, 'electron.cmd');
  assert.deepEqual(winPath.args, ['.', cmdQuote('--user-data-dir=C:\\a b'), cmdQuote('%VAR%')]);

  const env = { ENSEMBLE_DEV_PORT: '4301' };
  const runner = '/repo/scripts/run-electron.js';
  const { serveCmd, electronCmd, port, url } = buildElectronDevCommands(env, extras, { platform: 'linux', runnerPath: runner });
  assert.equal(port, 4301);
  assert.equal(url, 'http://localhost:4301');
  assert.equal(serveCmd, 'ng serve --port 4301');
  assert.ok(electronCmd.startsWith('wait-on http://localhost:4301 && ') && electronCmd.includes(posixQuote(runner)));
  assert.ok(!electronCmd.includes('$HOME'));
  assert.deepEqual(buildElectronDevArgv(env, extras, { platform: 'linux', runnerPath: runner }), ['concurrently', serveCmd, electronCmd]);
  assert.deepEqual(decodeElectronExtraArgs({ [ELECTRON_EXTRA_ARGS_ENV]: encodeElectronExtraArgs(extras) }), extras);

  const winRunner = 'C:\\repo\\scripts\\run-electron.js';
  const winShell = buildElectronDevCommand(env, ['--user-data-dir=C:\\Users\\%USERNAME%\\App Data'], {
    platform: 'win32', runnerPath: winRunner, nodePath: 'node',
  });
  assert.match(winShell, /"ng serve --port 4301"/);
  assert.ok(winShell.includes(winRunner) && !winShell.includes('\\\\repo') && !winShell.includes('%USERNAME%'));
  assert.deepEqual(buildNgServeArgv(env, ['--verbose']), ['ng', 'serve', '--port', '4301', '--verbose']);
  assert.match(buildNgServeCommand(env), /"4301"/);
});

test('electron-dev launcher warns once on invalid port and npm start -- forwards literal extras', async (t) => {
  const pkg = require('../package.json');
  assert.equal(pkg.scripts.start, 'node scripts/electron-dev.js');
  assert.equal(pkg.scripts['electron-dev'], 'node scripts/electron-dev.js');
  assert.match(pkg.scripts['electron-dev:test-updates'], /node scripts\/electron-dev\.js$/);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ensemble-npm-start-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const binDir = path.join(tmpDir, 'bin');
  await fs.mkdir(binDir);
  const electronLog = path.join(tmpDir, 'electron-argv.json');

  await fs.writeFile(path.join(binDir, 'npx'), `#!/usr/bin/env node
const { spawnSync } = require('child_process');
const args = process.argv.slice(2);
if (args[0] === 'concurrently' && args.length >= 3 && !process.env.SKIP_EXEC) {
  const r = spawnSync('sh', ['-c', args[2].replace(/^wait-on\\s+\\S+\\s+&&\\s+/, '')], { stdio: 'inherit', env: process.env });
  process.exit(r.status ?? 1);
}
process.exit(0);
`, { mode: 0o755 });
  const fakeElectron = path.join(binDir, 'electron');
  await fs.writeFile(fakeElectron, `#!/usr/bin/env node
require('fs').writeFileSync(process.env.ELECTRON_ARGV_LOG, JSON.stringify(process.argv.slice(2)));
`, { mode: 0o755 });

  const run = (cmd, args, extraEnv) => new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('exit', (status) => resolve({ status, stderr }));
  });

  const warnRun = await run(process.execPath, [path.join(__dirname, '..', 'scripts', 'electron-dev.js')], {
    ENSEMBLE_DEV_PORT: 'not-a-port', SKIP_EXEC: '1',
  });
  assert.equal(warnRun.status, 0);
  assert.equal((warnRun.stderr.match(/Invalid ENSEMBLE_DEV_PORT/g) || []).length, 1);

  const which = spawnSync('sh', ['-c', 'command -v npm'], { encoding: 'utf8' });
  const npmBin = (which.stdout || '').trim();
  if (which.status !== 0 || !npmBin) return t.skip('npm not on PATH');

  const literalArgs = ['--user-data-dir=/tmp/$HOME x', '--a=`id`', '--b=$(id)', '--label=hello world'];
  const npmRun = await run(npmBin, ['start', '--', ...literalArgs], {
    ELECTRON_ARGV_LOG: electronLog,
    [ELECTRON_BIN_ENV]: fakeElectron,
    ENSEMBLE_DEV_PORT: '4301',
    HOME: '/would-expand-home',
  });
  assert.equal(npmRun.status, 0, npmRun.stderr);
  assert.doesNotMatch(npmRun.stderr, /Unknown cli config/i);

  const argv = JSON.parse(await fs.readFile(electronLog, 'utf8'));
  assert.equal(argv[0], '.');
  for (const arg of literalArgs) assert.ok(argv.includes(arg), JSON.stringify(argv));
  assert.ok(!argv.some((a) => String(a).includes('/would-expand-home') || String(a).includes('uid=')));
});
