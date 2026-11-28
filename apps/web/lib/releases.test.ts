import { describe, expect, it } from 'vitest';
import {
  archFromName,
  classifyAsset,
  classifyAssets,
  formatBytes,
  formatDate,
  groupByOS,
  pickFeaturedRelease,
  versionFromTag,
  type Release,
  type ReleaseAsset,
} from './releases';

// Asset names and sizes from a real electron-builder release (laurent22/joplin v3.8.4).
const JOPLIN_ASSETS: [string, number][] = [
  ['Joplin-3.8.4-arm64.DMG', 224701478],
  ['Joplin-3.8.4-arm64.dmg.blockmap', 235397],
  ['Joplin-3.8.4-arm64.pkg', 224381997],
  ['Joplin-3.8.4-arm64.zip', 215810808],
  ['Joplin-3.8.4-mac.zip', 202048730],
  ['Joplin-3.8.4.AppImage', 209760628],
  ['Joplin-3.8.4.AppImage.sha512', 128],
  ['Joplin-3.8.4.deb', 170752916],
  ['Joplin-3.8.4.dmg', 210404792],
  ['Joplin-3.8.4.dmg.blockmap', 220064],
  ['Joplin-Setup-3.8.4-arm64.exe', 195621256],
  ['Joplin-Setup-3.8.4-arm64.exe.blockmap', 206139],
  ['Joplin-Setup-3.8.4.exe', 371352224],
  ['JoplinPortable-arm64.exe', 195391688],
  ['JoplinPortable.exe', 371122456],
  ['latest-linux.yml', 511],
  ['latest-mac-arm64.yml', 494],
  ['latest-mac.yml', 494],
  ['latest.yml', 341],
];

const asAssets = (list: [string, number][]): ReleaseAsset[] =>
  list.map(([name, size]) => ({ name, size, url: `https://example.invalid/${name}` }));

describe('archFromName', () => {
  it.each([
    ['Nexcode-1.0.0-arm64.dmg', 'arm64'],
    ['Nexcode-1.0.0-aarch64.AppImage', 'arm64'],
    ['nexcode_1.0.0_amd64.deb', 'x64'],
    ['Nexcode-1.0.0-x86_64.AppImage', 'x64'],
    ['Nexcode Setup 1.0.0-x64.exe', 'x64'],
    ['Nexcode-1.0.0-ia32.exe', 'ia32'],
    ['nexcode_1.0.0_armv7l.deb', 'armv7l'],
    ['Nexcode-1.0.0-universal.dmg', 'universal'],
    ['Nexcode-1.0.0.dmg', undefined],
  ])('%s → %s', (name, arch) => {
    expect(archFromName(name)).toBe(arch);
  });
});

describe('classifyAsset', () => {
  it('ignores update metadata, blockmaps, archives and other package formats', () => {
    for (const name of [
      'latest.yml',
      'latest-mac.yml',
      'Nexcode-1.0.0.dmg.blockmap',
      'Nexcode-1.0.0-mac.zip',
      'Nexcode-1.0.0.pkg',
      'nexcode-1.0.0.x86_64.rpm',
      'nexcode_1.0.0_amd64.snap',
      'Nexcode-1.0.0.AppImage.sha512',
      'RELEASES',
    ]) {
      expect(classifyAsset({ name, size: 1, url: 'u' }), name).toBeUndefined();
    }
  });

  it('recognises the four installer kinds case-insensitively', () => {
    expect(classifyAsset({ name: 'A-1-arm64.DMG', size: 1, url: 'u' })).toMatchObject({
      os: 'mac',
      kind: 'dmg',
      arch: 'arm64',
    });
    expect(classifyAsset({ name: 'A Setup 1.exe', size: 1, url: 'u' })).toMatchObject({
      os: 'windows',
      kind: 'exe',
      portable: false,
    });
    expect(classifyAsset({ name: 'A-1.AppImage', size: 1, url: 'u' })).toMatchObject({
      os: 'linux',
      kind: 'appimage',
    });
    expect(classifyAsset({ name: 'a_1_amd64.deb', size: 1, url: 'u' })).toMatchObject({
      os: 'linux',
      kind: 'deb',
      arch: 'x64',
    });
  });
});

describe('classifyAssets', () => {
  it('classifies a real electron-builder release', () => {
    const installers = classifyAssets(asAssets(JOPLIN_ASSETS));
    expect(installers.map((i) => [i.name, i.os, i.arch, i.portable])).toEqual([
      ['Joplin-3.8.4-arm64.DMG', 'mac', 'arm64', false],
      ['Joplin-3.8.4.dmg', 'mac', 'x64', false],
      ['Joplin-Setup-3.8.4-arm64.exe', 'windows', 'arm64', false],
      ['Joplin-Setup-3.8.4.exe', 'windows', 'x64', false],
      ['JoplinPortable-arm64.exe', 'windows', 'arm64', true],
      ['JoplinPortable.exe', 'windows', 'x64', true],
      ['Joplin-3.8.4.AppImage', 'linux', 'x64', false],
      ['Joplin-3.8.4.deb', 'linux', 'x64', false],
    ]);
  });

  it('treats a lone arch-less dmg as universal', () => {
    const [dmg] = classifyAssets(asAssets([['Nexcode-1.0.0.dmg', 10]]));
    expect(dmg?.arch).toBe('universal');
  });

  it('groups by OS in mac, windows, linux order', () => {
    const groups = groupByOS(classifyAssets(asAssets(JOPLIN_ASSETS)));
    expect(groups.map((g) => [g.os, g.installers.length])).toEqual([
      ['mac', 2],
      ['windows', 4],
      ['linux', 2],
    ]);
  });
});

describe('pickFeaturedRelease', () => {
  const rel = (id: number, prerelease: boolean, withInstallers = true): Release => ({
    id,
    tag: `v1.0.${String(id)}`,
    name: `v1.0.${String(id)}`,
    version: `1.0.${String(id)}`,
    publishedAt: '2026-01-01T00:00:00Z',
    prerelease,
    body: '',
    htmlUrl: 'https://github.com/o/r/releases',
    installers: withInstallers ? classifyAssets(asAssets([['A-1.dmg', 1]])) : [],
  });

  it('prefers the newest stable release over a newer pre-release', () => {
    expect(pickFeaturedRelease([rel(3, true), rel(2, false), rel(1, false)])?.id).toBe(2);
  });
  it('falls back to a pre-release when nothing stable exists', () => {
    expect(pickFeaturedRelease([rel(3, true)])?.id).toBe(3);
  });
  it('skips releases without installers when others have them', () => {
    expect(pickFeaturedRelease([rel(3, false, false), rel(2, false)])?.id).toBe(2);
  });
  it('returns undefined for no releases', () => {
    expect(pickFeaturedRelease([])).toBeUndefined();
  });
});

describe('formatting', () => {
  it('formats byte sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(210404792)).toBe('201 MB');
    expect(formatBytes(-1)).toBe('—');
  });
  it('formats dates in UTC', () => {
    expect(formatDate('2026-11-26T08:37:47Z')).toBe('November 26, 2026');
    expect(formatDate('not a date')).toBe('');
  });
  it('extracts versions from tags', () => {
    expect(versionFromTag('v3.8.4')).toBe('3.8.4');
    expect(versionFromTag('core@13.5.0')).toBe('13.5.0');
    expect(versionFromTag('1.2.3-beta.1')).toBe('1.2.3-beta.1');
    expect(versionFromTag('nightly')).toBe('nightly');
  });
});
