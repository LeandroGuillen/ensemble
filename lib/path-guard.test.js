const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { assertPathAllowed, setWorkFolder, allowPath, getWorkFolder } = require('./path-guard');

beforeEach(() => setWorkFolder(null));

test('path-guard allows work folder, dot-prefixed names, and allowPath roots', () => {
  assert.equal(getWorkFolder(), null);
  setWorkFolder('/work/project');
  assert.equal(getWorkFolder(), path.resolve('/work/project'));
  for (const p of ['/work/project', '/work/project/characters/mara.md', '/work/project/..notes.md']) {
    assert.equal(assertPathAllowed(p), path.resolve(p));
  }
  allowPath('/backup/target');
  assert.equal(assertPathAllowed('/backup/target/snapshot.zip'), path.resolve('/backup/target/snapshot.zip'));
  setWorkFolder(null);
  assert.equal(getWorkFolder(), null);
});

test('path-guard rejects unset folder, invalid values, outside paths, and traversal', () => {
  assert.throws(() => assertPathAllowed('/work/project/file.md'), /outside|not set/i);
  setWorkFolder('/work/project');
  for (const bad of ['', null, undefined, 123]) {
    assert.throws(() => assertPathAllowed(bad), /required/i);
  }
  for (const escaped of [
    '/etc/passwd',
    '/work/other/file.md',
    '/work/project/../../etc/passwd',
    '/work/project/../secrets.md',
    path.join(os.tmpdir(), 'x.md'),
  ]) {
    assert.throws(() => assertPathAllowed(escaped), /outside/i);
  }
});
