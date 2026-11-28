/**
 * Classification of GitHub Release assets produced by electron-builder, and selection of the
 * installers the website offers. Pure functions — no network access here (see github.ts).
 */

export type OS = 'mac' | 'windows' | 'linux';
export type Arch = 'arm64' | 'x64' | 'ia32' | 'armv7l' | 'universal';
export type InstallerKind = 'dmg' | 'exe' | 'appimage' | 'deb';

export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
  downloadCount?: number;
}

export interface Installer {
  os: OS;
  kind: InstallerKind;
  /** Undefined when the file name carries no architecture (resolved by `classifyAssets`). */
  arch: Arch | undefined;
  /** Windows portable builds run without installing. */
  portable: boolean;
  name: string;
  size: number;
  url: string;
}

export interface Release {
  id: number;
  tag: string;
  name: string;
  /** Version without a leading "v". */
  version: string;
  publishedAt: string;
  prerelease: boolean;
  body: string;
  htmlUrl: string;
  installers: Installer[];
}

const KIND_BY_EXT: Record<string, { os: OS; kind: InstallerKind }> = {
  dmg: { os: 'mac', kind: 'dmg' },
  exe: { os: 'windows', kind: 'exe' },
  appimage: { os: 'linux', kind: 'appimage' },
  deb: { os: 'linux', kind: 'deb' },
};

/** Detects the architecture token electron-builder puts in artifact names. */
export function archFromName(name: string): Arch | undefined {
  const n = name.toLowerCase();
  const token = (re: RegExp): boolean => re.test(n);
  if (token(/(^|[^a-z0-9])universal([^a-z0-9]|$)/)) return 'universal';
  if (token(/(^|[^a-z0-9])(arm64|aarch64)([^a-z0-9]|$)/)) return 'arm64';
  if (token(/(^|[^a-z0-9])(armv7l|armhf)([^a-z0-9]|$)/)) return 'armv7l';
  if (token(/(^|[^a-z0-9])(x64|x86_64|amd64|win64)([^a-z0-9]|$)/)) return 'x64';
  if (token(/(^|[^a-z0-9])(ia32|i386|i686|x86|win32)([^a-z0-9]|$)/)) return 'ia32';
  return undefined;
}

/**
 * Classifies one asset. Returns undefined for anything that is not a desktop installer we offer:
 * update metadata (`latest*.yml`), `.blockmap`, `.zip`, checksums, `.pkg`, `.rpm`, `.snap`, etc.
 */
export function classifyAsset(asset: ReleaseAsset): Installer | undefined {
  const m = /\.([A-Za-z0-9]+)$/.exec(asset.name);
  const ext = m?.[1]?.toLowerCase();
  if (!ext) return undefined;
  const kind = KIND_BY_EXT[ext];
  if (!kind) return undefined;
  return {
    ...kind,
    arch: archFromName(asset.name),
    portable: kind.kind === 'exe' && /portable/i.test(asset.name),
    name: asset.name,
    size: asset.size,
    url: asset.url,
  };
}

/**
 * Classifies all assets of a release. electron-builder omits the arch from x64 artifact names
 * (e.g. `App-1.0.0.dmg` next to `App-1.0.0-arm64.dmg`), so an arch-less installer is x64 when a
 * sibling of the same OS and kind names another arch. A lone arch-less macOS build is treated as
 * universal; a lone arch-less Windows/Linux build as x64 (electron-builder's default target).
 */
export function classifyAssets(assets: ReleaseAsset[]): Installer[] {
  const found = assets.map(classifyAsset).filter((i): i is Installer => i !== undefined);
  return found
    .map((i) => {
      if (i.arch) return i;
      const siblingHasArch = found.some(
        (o) => o !== i && o.os === i.os && o.kind === i.kind && o.portable === i.portable && o.arch,
      );
      const arch: Arch = siblingHasArch ? 'x64' : i.os === 'mac' ? 'universal' : 'x64';
      return { ...i, arch };
    })
    .sort(compareInstallers);
}

const OS_ORDER: OS[] = ['mac', 'windows', 'linux'];
const KIND_ORDER: InstallerKind[] = ['dmg', 'exe', 'appimage', 'deb'];
const ARCH_ORDER: Arch[] = ['universal', 'arm64', 'x64', 'ia32', 'armv7l'];

function compareInstallers(a: Installer, b: Installer): number {
  return (
    OS_ORDER.indexOf(a.os) - OS_ORDER.indexOf(b.os) ||
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    Number(a.portable) - Number(b.portable) ||
    ARCH_ORDER.indexOf(a.arch ?? 'x64') - ARCH_ORDER.indexOf(b.arch ?? 'x64') ||
    a.name.localeCompare(b.name)
  );
}

export const OS_LABEL: Record<OS, string> = {
  mac: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
};

export function archLabel(os: OS, arch: Arch | undefined): string {
  switch (arch) {
    case 'arm64':
      return os === 'mac' ? 'Apple silicon' : 'ARM64';
    case 'x64':
      return os === 'mac' ? 'Intel' : 'x64';
    case 'ia32':
      return '32-bit';
    case 'armv7l':
      return 'ARMv7';
    case 'universal':
      return 'Universal';
    case undefined:
      return '';
  }
}

export function kindLabel(i: Pick<Installer, 'kind' | 'portable'>): string {
  switch (i.kind) {
    case 'dmg':
      return 'Disk image (.dmg)';
    case 'exe':
      return i.portable ? 'Portable (.exe)' : 'Installer (.exe)';
    case 'appimage':
      return 'AppImage';
    case 'deb':
      return 'Debian / Ubuntu (.deb)';
  }
}

export function groupByOS(installers: Installer[]): { os: OS; installers: Installer[] }[] {
  return OS_ORDER.map((os) => ({ os, installers: installers.filter((i) => i.os === os) })).filter(
    (g) => g.installers.length > 0,
  );
}

/** The release the download page features: newest stable, else newest pre-release. */
export function pickFeaturedRelease(releases: Release[]): Release | undefined {
  const withInstallers = releases.filter((r) => r.installers.length > 0);
  const pool = withInstallers.length ? withInstallers : releases;
  return pool.find((r) => !r.prerelease) ?? pool[0];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit] ?? 'TB'}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function versionFromTag(tag: string): string {
  return tag.replace(/^[^0-9]*?(?=\d)/, '') || tag;
}
