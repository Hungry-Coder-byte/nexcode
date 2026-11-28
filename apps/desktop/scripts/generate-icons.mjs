// Generates all desktop icons from assets/brand/logo.svg:
//   build/icon.png (1024), build/icons/<size>x<size>.png (Linux), build/icon.ico (Windows),
//   build/icon.icns (macOS, via iconutil when available).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pngToIco from 'png-to-ico';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const svg = readFileSync(path.resolve(root, '../../assets/brand/logo.svg'));
const build = path.join(root, 'build');
mkdirSync(path.join(build, 'icons'), { recursive: true });

const png = (size) => sharp(svg, { density: 1024 }).resize(size, size).png().toBuffer();

writeFileSync(path.join(build, 'icon.png'), await png(1024));
for (const size of [16, 32, 48, 64, 128, 256, 512, 1024]) {
  writeFileSync(path.join(build, 'icons', `${size}x${size}.png`), await png(size));
}
writeFileSync(
  path.join(build, 'icon.ico'),
  await pngToIco(await Promise.all([16, 24, 32, 48, 64, 128, 256].map(png))),
);

if (process.platform === 'darwin') {
  const iconset = path.join(build, 'icon.iconset');
  rmSync(iconset, { recursive: true, force: true });
  mkdirSync(iconset);
  for (const s of [16, 32, 128, 256, 512]) {
    writeFileSync(path.join(iconset, `icon_${s}x${s}.png`), await png(s));
    writeFileSync(path.join(iconset, `icon_${s}x${s}@2x.png`), await png(s * 2));
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(build, 'icon.icns')]);
  rmSync(iconset, { recursive: true, force: true });
}
console.log('Icons written to', build);
