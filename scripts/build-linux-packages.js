#!/usr/bin/env node

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const PROJECT_ROOT = path.join(__dirname, '..');
const DEFAULT_TARGETS = ['AppImage', 'deb', 'rpm'];
const PACKAGE_EXTENSIONS = new Set(['.AppImage', '.deb', '.rpm']);

/**
 * Recursively clone a directory tree using hardlinks for files.
 * Each target gets its own directory structure so electron-builder can write
 * per-target metadata (e.g. resources/package-type, resources/app-update.yml)
 * concurrently without racing or duplicating ~390 MB of disk blocks.
 */
function cloneDirHardlink(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      cloneDirHardlink(srcPath, destPath);
    } else if (entry.isSymbolicLink()) {
      fs.symlinkSync(fs.readlinkSync(srcPath), destPath);
    } else {
      try {
        fs.linkSync(srcPath, destPath);
      } catch {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}

/**
 * Merge per-target latest-linux.yml payloads into a single metadata document
 * matching electron-builder's combined multi-target output.
 */
function mergeLatestLinuxYml(docs) {
  const valid = docs.filter((d) => d && typeof d === 'object');
  if (valid.length === 0) {
    return null;
  }
  const primary = valid[0];
  const seenUrls = new Set();
  const files = [];
  for (const doc of valid) {
    for (const file of doc.files || []) {
      if (file && file.url && !seenUrls.has(file.url)) {
        seenUrls.add(file.url);
        files.push(file);
      }
    }
  }
  return {
    version: primary.version,
    files,
    path: primary.path,
    sha512: primary.sha512,
    releaseDate: primary.releaseDate || new Date().toISOString(),
  };
}

function runElectronBuilder(args, extraEnv = {}) {
  const bin = path.join(PROJECT_ROOT, 'node_modules', '.bin', 'electron-builder');
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: PROJECT_ROOT,
      env: { ...process.env, ZSTD_NBTHREADS: '0', ...extraEnv },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`electron-builder ${args.join(' ')} exited with code ${code}`));
    });
  });
}

function parseCliArgs(argv) {
  let outputDir = path.join(PROJECT_ROOT, 'release');
  const targets = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--output' && argv[i + 1]) {
      outputDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--output=')) {
      outputDir = path.resolve(arg.slice('--output='.length));
    } else if (!arg.startsWith('-')) {
      targets.push(arg);
    }
  }
  return {
    outputDir,
    targets: targets.length > 0 ? targets : DEFAULT_TARGETS,
  };
}

async function buildLinuxPackages({ outputDir, targets }) {
  fs.mkdirSync(outputDir, { recursive: true });

  // Clean stale staging dirs from any interrupted run.
  for (const entry of fs.readdirSync(outputDir)) {
    if (entry.startsWith('.stage-')) {
      fs.rmSync(path.join(outputDir, entry), { recursive: true, force: true });
    }
  }

  // Step 1: Unpack Electron + pack app.asar once.
  await runElectronBuilder([
    '--linux',
    'dir',
    '--publish',
    'never',
    `-c.directories.output=${outputDir}`,
  ]);

  const unpackedDir = path.join(outputDir, 'linux-unpacked');
  if (!fs.existsSync(unpackedDir)) {
    throw new Error(`Expected unpacked app at ${unpackedDir}`);
  }

  if (targets.length === 1) {
    await runElectronBuilder([
      '--linux',
      targets[0],
      '--prepackaged',
      unpackedDir,
      '--publish',
      'never',
      `-c.directories.output=${outputDir}`,
    ]);
    return;
  }

  // Pre-warm fpm binary once before parallel fpm targets to avoid cold-cache extraction races.
  const fpmTargets = targets.filter((t) => t === 'deb' || t === 'rpm' || t === 'pacman');
  if (fpmTargets.length > 1) {
    try {
      const { getFpmPath } = require('app-builder-lib/out/toolsets/linux');
      await getFpmPath();
    } catch {
      // Fallback: let electron-builder fetch fpm itself if internal path changes.
    }
  }

  // Step 2: Package all requested formats in parallel from hardlink-cloned app dirs.
  const stages = targets.map((target) => {
    const stageRoot = path.join(outputDir, `.stage-${target}`);
    const stageUnpacked = path.join(stageRoot, 'linux-unpacked');
    const stageOut = path.join(stageRoot, 'out');
    fs.mkdirSync(stageOut, { recursive: true });
    cloneDirHardlink(unpackedDir, stageUnpacked);
    return { target, stageRoot, stageUnpacked, stageOut };
  });

  try {
    await Promise.all(
      stages.map(({ target, stageUnpacked, stageOut }) =>
        runElectronBuilder([
          '--linux',
          target,
          '--prepackaged',
          stageUnpacked,
          '--publish',
          'never',
          `-c.directories.output=${stageOut}`,
        ]),
      ),
    );

    const updateDocs = [];
    for (const { stageOut } of stages) {
      for (const entry of fs.readdirSync(stageOut)) {
        const src = path.join(stageOut, entry);
        if (entry === 'latest-linux.yml') {
          updateDocs.push(yaml.load(fs.readFileSync(src, 'utf8')));
        } else if (PACKAGE_EXTENSIONS.has(path.extname(entry))) {
          const dest = path.join(outputDir, entry);
          fs.rmSync(dest, { force: true });
          fs.renameSync(src, dest);
        }
      }
    }

    const merged = mergeLatestLinuxYml(updateDocs);
    if (merged) {
      fs.writeFileSync(
        path.join(outputDir, 'latest-linux.yml'),
        yaml.dump(merged, { lineWidth: -1 }),
        'utf8',
      );
    }
  } finally {
    for (const { stageRoot } of stages) {
      fs.rmSync(stageRoot, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  buildLinuxPackages(opts).catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = {
  cloneDirHardlink,
  mergeLatestLinuxYml,
  parseCliArgs,
};
