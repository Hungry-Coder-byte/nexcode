import { describe, expect, it } from 'vitest';
import { detectPlatform, pickInstaller } from './platform';
import { classifyAssets } from './releases';

const UA = {
  macChrome:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  winChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
  linuxArm: 'Mozilla/5.0 (X11; Linux aarch64; rv:145.0) Gecko/20100101 Firefox/145.0',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
  chromeOS:
    'Mozilla/5.0 (X11; CrOS x86_64 16181.61.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
};

describe('detectPlatform', () => {
  it('uses the high-entropy architecture hint on Chromium (Apple silicon)', () => {
    expect(
      detectPlatform({
        userAgent: UA.macChrome,
        uaDataPlatform: 'macOS',
        architecture: 'arm',
        bitness: '64',
      }),
    ).toEqual({ os: 'mac', arch: 'arm64' });
  });

  it('detects Intel Macs from the hint', () => {
    expect(
      detectPlatform({ userAgent: UA.macChrome, uaDataPlatform: 'macOS', architecture: 'x86' }),
    ).toEqual({ os: 'mac', arch: 'x64' });
  });

  it('leaves Mac arch unknown in Safari unless the GPU reveals Apple silicon', () => {
    expect(detectPlatform({ userAgent: UA.macSafari, platform: 'MacIntel' })).toEqual({
      os: 'mac',
      arch: 'unknown',
    });
    expect(
      detectPlatform({ userAgent: UA.macSafari, platform: 'MacIntel', gpuRenderer: 'Apple M3' }),
    ).toEqual({ os: 'mac', arch: 'arm64' });
  });

  it('detects Windows x64 and Windows on ARM', () => {
    expect(detectPlatform({ userAgent: UA.winFirefox, platform: 'Win32' })).toEqual({
      os: 'windows',
      arch: 'x64',
    });
    expect(
      detectPlatform({ userAgent: UA.winChrome, uaDataPlatform: 'Windows', architecture: 'arm' }),
    ).toEqual({ os: 'windows', arch: 'arm64' });
  });

  it('detects Linux x64 and arm64', () => {
    expect(detectPlatform({ userAgent: UA.linuxFirefox, platform: 'Linux x86_64' })).toEqual({
      os: 'linux',
      arch: 'x64',
    });
    expect(detectPlatform({ userAgent: UA.linuxArm, platform: 'Linux aarch64' })).toEqual({
      os: 'linux',
      arch: 'arm64',
    });
  });

  it('returns unknown for phones, tablets and ChromeOS', () => {
    expect(detectPlatform({ userAgent: UA.iphone, platform: 'iPhone' }).os).toBe('unknown');
    expect(detectPlatform({ userAgent: UA.android, platform: 'Linux armv8l' }).os).toBe('unknown');
    expect(detectPlatform({ userAgent: UA.chromeOS }).os).toBe('unknown');
  });
});

describe('pickInstaller', () => {
  const installers = classifyAssets(
    [
      'Nexcode-1.0.0-arm64.dmg',
      'Nexcode-1.0.0.dmg',
      'Nexcode-Setup-1.0.0.exe',
      'Nexcode-Setup-1.0.0-arm64.exe',
      'NexcodePortable.exe',
      'Nexcode-1.0.0.AppImage',
      'Nexcode-1.0.0-arm64.AppImage',
      'nexcode_1.0.0_amd64.deb',
    ].map((name) => ({ name, size: 1, url: name })),
  );

  it('matches OS and arch', () => {
    expect(pickInstaller(installers, { os: 'mac', arch: 'arm64' })?.name).toBe(
      'Nexcode-1.0.0-arm64.dmg',
    );
    expect(pickInstaller(installers, { os: 'mac', arch: 'x64' })?.name).toBe('Nexcode-1.0.0.dmg');
    expect(pickInstaller(installers, { os: 'windows', arch: 'x64' })?.name).toBe(
      'Nexcode-Setup-1.0.0.exe',
    );
    expect(pickInstaller(installers, { os: 'windows', arch: 'arm64' })?.name).toBe(
      'Nexcode-Setup-1.0.0-arm64.exe',
    );
    expect(pickInstaller(installers, { os: 'linux', arch: 'x64' })?.name).toBe(
      'Nexcode-1.0.0.AppImage',
    );
    expect(pickInstaller(installers, { os: 'linux', arch: 'arm64' })?.name).toBe(
      'Nexcode-1.0.0-arm64.AppImage',
    );
  });

  it('prefers Apple silicon when a Mac arch is unknown', () => {
    expect(pickInstaller(installers, { os: 'mac', arch: 'unknown' })?.name).toBe(
      'Nexcode-1.0.0-arm64.dmg',
    );
  });

  it('never recommends a portable build or a mismatched arch', () => {
    const onlyPortable = installers.filter((i) => i.portable);
    expect(pickInstaller(onlyPortable, { os: 'windows', arch: 'x64' })).toBeUndefined();
    const onlyX64Deb = installers.filter((i) => i.kind === 'deb');
    expect(pickInstaller(onlyX64Deb, { os: 'linux', arch: 'arm64' })).toBeUndefined();
  });

  it('returns undefined for unknown platforms', () => {
    expect(pickInstaller(installers, { os: 'unknown', arch: 'unknown' })).toBeUndefined();
  });
});
