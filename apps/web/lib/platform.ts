import type { Arch, Installer, OS } from './releases';

export interface PlatformSignals {
  userAgent: string;
  /** `navigator.platform` (deprecated but still widely populated). */
  platform?: string | undefined;
  /** `navigator.userAgentData.platform` (Chromium). */
  uaDataPlatform?: string | undefined;
  /** High-entropy `architecture` hint: "arm" | "x86" | "" (Chromium). */
  architecture?: string | undefined;
  /** High-entropy `bitness` hint: "64" | "32". */
  bitness?: string | undefined;
  /** WebGL unmasked renderer string, used to spot Apple silicon GPUs in Safari/Firefox. */
  gpuRenderer?: string | undefined;
}

export interface DetectedPlatform {
  os: OS | 'unknown';
  arch: 'arm64' | 'x64' | 'ia32' | 'unknown';
}

/** Mobile and tablet operating systems have no desktop installer. */
function isMobile(ua: string): boolean {
  return /iphone|ipad|ipod|android|mobile/i.test(ua);
}

export function detectOS(s: PlatformSignals): DetectedPlatform['os'] {
  const ua = s.userAgent;
  if (isMobile(ua)) return 'unknown';
  const hint = `${s.uaDataPlatform ?? ''} ${s.platform ?? ''}`.toLowerCase();
  if (/mac/.test(hint) || /macintosh|mac os x/i.test(ua)) return 'mac';
  if (/win/.test(hint) || /windows/i.test(ua)) return 'windows';
  if (/linux|x11|cros|chrome os/i.test(hint) || /linux|x11|cros/i.test(ua)) {
    return /cros/i.test(ua) || /chrome os/.test(hint) ? 'unknown' : 'linux';
  }
  return 'unknown';
}

export function detectArch(
  s: PlatformSignals,
  os: DetectedPlatform['os'],
): DetectedPlatform['arch'] {
  const arch = s.architecture?.toLowerCase();
  if (arch === 'arm') return s.bitness === '32' ? 'unknown' : 'arm64';
  if (arch === 'x86') return s.bitness === '32' ? 'ia32' : 'x64';
  const ua = s.userAgent;
  if (/aarch64|arm64/i.test(ua) || /aarch64|arm64/i.test(s.platform ?? '')) return 'arm64';
  if (os === 'mac') {
    // Safari and Firefox always report "Intel Mac OS X"; the GPU name gives Apple silicon away.
    if (s.gpuRenderer && /apple (m\d|gpu)/i.test(s.gpuRenderer)) return 'arm64';
    return 'unknown';
  }
  if (/x86_64|x64|win64|wow64|amd64/i.test(ua) || /x86_64/i.test(s.platform ?? '')) return 'x64';
  if (os === 'windows') return 'x64';
  return 'unknown';
}

export function detectPlatform(s: PlatformSignals): DetectedPlatform {
  const os = detectOS(s);
  return { os, arch: os === 'unknown' ? 'unknown' : detectArch(s, os) };
}

const KIND_PREFERENCE: Record<OS, Installer['kind'][]> = {
  mac: ['dmg'],
  windows: ['exe'],
  linux: ['appimage', 'deb'],
};

function archPreference(os: OS, arch: DetectedPlatform['arch']): Arch[] {
  if (os === 'mac') {
    // Unknown Mac arch: a universal build works everywhere; otherwise most Macs sold since 2020
    // are Apple silicon, and Intel builds are listed right next to it.
    if (arch === 'x64') return ['universal', 'x64'];
    return ['universal', 'arm64', 'x64'];
  }
  if (arch === 'arm64') return ['arm64'];
  if (arch === 'ia32') return ['ia32', 'x64'];
  return ['x64', 'ia32'];
}

/** Picks the best installer for a detected platform, or undefined when nothing matches. */
export function pickInstaller(
  installers: Installer[],
  detected: DetectedPlatform,
): Installer | undefined {
  if (detected.os === 'unknown') return undefined;
  const os = detected.os;
  const candidates = installers.filter((i) => i.os === os && !i.portable);
  for (const arch of archPreference(os, detected.arch)) {
    for (const kind of KIND_PREFERENCE[os]) {
      const hit = candidates.find((i) => i.kind === kind && i.arch === arch);
      if (hit) return hit;
    }
  }
  return undefined;
}
