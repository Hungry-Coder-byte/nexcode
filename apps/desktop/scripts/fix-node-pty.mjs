// node-pty's published prebuilds ship `spawn-helper` without the executable bit, which makes
// every pty spawn fail with "posix_spawnp failed" on macOS/Linux. Restore the bit after install
// (and, via electron-builder's afterPack, inside packaged apps).
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export function fixSpawnHelpers(root) {
  const fixed = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else if (name === 'spawn-helper' && (s.mode & 0o111) === 0) {
        chmodSync(p, s.mode | 0o755);
        fixed.push(p);
      }
    }
  };
  if (existsSync(root)) walk(root);
  return fixed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.platform === 'win32') process.exit(0);
  const require = createRequire(import.meta.url);
  const ptyDir = path.dirname(require.resolve('node-pty/package.json'));
  const fixed = fixSpawnHelpers(ptyDir);
  console.log(
    fixed.length
      ? `node-pty: made executable:\n  ${fixed.join('\n  ')}`
      : 'node-pty: spawn-helper permissions OK',
  );
}
