const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  cloneDirHardlink,
  mergeLatestLinuxYml,
  parseCliArgs,
} = require('../scripts/build-linux-packages');

test('mergeLatestLinuxYml combines targets in order and preserves primary AppImage metadata', () => {
  const merged = mergeLatestLinuxYml([
    {
      version: '2.1.0',
      files: [
        { url: 'Ensemble-2.1.0.AppImage', sha512: 'aaa', size: 100, blockMapSize: 10 },
      ],
      path: 'Ensemble-2.1.0.AppImage',
      sha512: 'aaa',
      releaseDate: '2026-12-26T00:00:00.000Z',
    },
    {
      version: '2.1.0',
      files: [
        { url: 'ensemble_2.1.0_amd64.deb', sha512: 'bbb', size: 200 },
      ],
      path: 'ensemble_2.1.0_amd64.deb',
      sha512: 'bbb',
      releaseDate: '2026-12-26T00:00:01.000Z',
    },
    {
      version: '2.1.0',
      files: [
        { url: 'ensemble-2.1.0.x86_64.rpm', sha512: 'ccc', size: 300 },
      ],
      path: 'ensemble-2.1.0.x86_64.rpm',
      sha512: 'ccc',
      releaseDate: '2026-12-26T00:00:02.000Z',
    },
  ]);

  assert.equal(merged.version, '2.1.0');
  assert.equal(merged.path, 'Ensemble-2.1.0.AppImage');
  assert.equal(merged.sha512, 'aaa');
  assert.equal(merged.releaseDate, '2026-12-26T00:00:00.000Z');
  assert.deepEqual(merged.files.map((f) => f.url), [
    'Ensemble-2.1.0.AppImage',
    'ensemble_2.1.0_amd64.deb',
    'ensemble-2.1.0.x86_64.rpm',
  ]);
  assert.equal(merged.files[0].blockMapSize, 10);
});

test('cloneDirHardlink isolates directory mutations while hardlinking files', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ensemble-clone-'));
  try {
    const src = path.join(tmp, 'src');
    const dst = path.join(tmp, 'dst');
    fs.mkdirSync(path.join(src, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(src, 'resources', 'app.asar'), 'payload');

    cloneDirHardlink(src, dst);

    // Same inode (hardlinked)
    assert.equal(
      fs.statSync(path.join(src, 'resources', 'app.asar')).ino,
      fs.statSync(path.join(dst, 'resources', 'app.asar')).ino,
    );

    // New files added in clone do not leak into source
    fs.writeFileSync(path.join(dst, 'resources', 'package-type'), 'deb');
    assert.equal(fs.existsSync(path.join(src, 'resources', 'package-type')), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseCliArgs defaults to AppImage, deb, rpm and supports --output', () => {
  const def = parseCliArgs([]);
  assert.deepEqual(def.targets, ['AppImage', 'deb', 'rpm']);

  const custom = parseCliArgs(['--output', '/tmp/custom-out', 'AppImage', 'deb']);
  assert.equal(custom.outputDir, path.resolve('/tmp/custom-out'));
  assert.deepEqual(custom.targets, ['AppImage', 'deb']);
});
