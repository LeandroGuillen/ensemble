#!/usr/bin/env node

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const iconsDir = path.join(__dirname, '..', 'build', 'icons');
const svgPath = path.join(iconsDir, 'icon.svg');
const hashPath = path.join(iconsDir, '.icon-svg.sha256');
const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = '256,128,64,48,32,24,16';

const expectedOutputs = [
  ...PNG_SIZES.map((size) => path.join(iconsDir, `${size}x${size}.png`)),
  path.join(iconsDir, 'icon-1024.png'),
  path.join(iconsDir, 'icon.ico'),
];

function computeSvgHash() {
  return crypto.createHash('sha256').update(fs.readFileSync(svgPath)).digest('hex');
}

function iconsAreUpToDate() {
  if (process.argv.includes('--force')) {
    return false;
  }
  if (!fs.existsSync(svgPath) || !fs.existsSync(hashPath)) {
    return false;
  }
  const recordedHash = fs.readFileSync(hashPath, 'utf8').trim();
  if (recordedHash !== computeSvgHash()) {
    return false;
  }
  return expectedOutputs.every((filePath) => {
    if (!fs.existsSync(filePath)) return false;
    return fs.statSync(filePath).size > 0;
  });
}

function findImageMagick() {
  for (const bin of ['magick', 'convert']) {
    try {
      execFileSync(bin, ['-version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function main() {
  if (!fs.existsSync(iconsDir)) {
    fs.mkdirSync(iconsDir, { recursive: true });
  }

  if (!fs.existsSync(svgPath)) {
    console.error('Error: icon.svg not found in build/icons/');
    process.exit(1);
  }

  if (iconsAreUpToDate()) {
    console.log('✓ Icons in build/icons/ are up to date (use --force to regenerate)');
    return;
  }

  const magick = findImageMagick();
  if (!magick) {
    console.error('Error: ImageMagick (magick or convert) is required to regenerate icons from icon.svg');
    process.exit(1);
  }

  console.log('Regenerating icons from build/icons/icon.svg...');
  for (const size of PNG_SIZES) {
    const outPath = path.join(iconsDir, `${size}x${size}.png`);
    execFileSync(magick, ['-background', 'none', '-resize', `${size}x${size}`, svgPath, outPath], {
      stdio: 'inherit',
    });
  }

  fs.copyFileSync(path.join(iconsDir, '1024x1024.png'), path.join(iconsDir, 'icon-1024.png'));

  execFileSync(
    magick,
    ['-background', 'none', svgPath, '-define', `icon:auto-resize=${ICO_SIZES}`, path.join(iconsDir, 'icon.ico')],
    { stdio: 'inherit' },
  );

  fs.writeFileSync(hashPath, `${computeSvgHash()}\n`, 'utf8');
  console.log('✓ Icon generation complete!');
}

if (require.main === module) {
  main();
}
