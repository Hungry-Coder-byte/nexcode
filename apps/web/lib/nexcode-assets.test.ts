import { describe, expect, it } from 'vitest';
import { classifyAssets } from './releases';

// The exact artifact names produced by apps/desktop/electron-builder.config.cjs.
const NAMES = [
  'Nexcode-0.1.0-mac-arm64.dmg',
  'Nexcode-0.1.0-mac-x64.dmg',
  'Nexcode-0.1.0-mac-arm64.zip',
  'Nexcode-0.1.0-win-x64.exe',
  'Nexcode-0.1.0-linux-x86_64.AppImage',
  'Nexcode-0.1.0-linux-arm64.AppImage',
  'Nexcode-0.1.0-linux-amd64.deb',
  'Nexcode-0.1.0-linux-arm64.deb',
  'latest-mac.yml',
  'Nexcode-0.1.0-mac-arm64.dmg.blockmap',
];

describe("Nexcode's own release assets", () => {
  it('classifies every installer with the right OS and arch', () => {
    const assets = NAMES.map((name, i) => ({
      name,
      size: 1000 + i,
      browser_download_url: `https://example.invalid/${name}`,
      download_count: 0,
    }));
    const got = classifyAssets(assets as never)
      .map((a) => `${a.os}/${a.arch ?? '?'}/${a.kind}`)
      .sort();
    expect(got).toEqual(
      [
        'mac/arm64/dmg',
        'mac/x64/dmg',
        'windows/x64/exe',
        'linux/x64/appimage',
        'linux/arm64/appimage',
        'linux/x64/deb',
        'linux/arm64/deb',
      ].sort(),
    );
  });
});
