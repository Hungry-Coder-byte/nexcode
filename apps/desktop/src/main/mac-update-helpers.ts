/**
 * Pure helpers for the macOS self-updater (no Electron imports, so they are unit-testable).
 *
 * Why a self-updater: electron-updater installs macOS updates through Squirrel.Mac, which only
 * accepts an update whose code signature satisfies the running app's designated requirement.
 * Nexcode's macOS builds are ad-hoc signed (no Developer ID), and an ad-hoc requirement is the
 * exact code hash of that one build, so every update fails with "code failed to satisfy specified
 * code requirement(s)". Instead we download the release zip ourselves, verify it against the
 * sha512 published in latest-mac.yml, and swap the app bundle after Nexcode quits.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import path from 'node:path';

export interface ReleaseFile {
  url: string;
  sha512: string;
  size?: number | undefined;
}

/** The release zip for this CPU (`…-mac-arm64.zip` / `…-mac-x64.zip`). */
export function pickMacZip(files: readonly ReleaseFile[], arch: string): ReleaseFile | undefined {
  return files.find((f) => f.url.endsWith(`-mac-${arch}.zip`));
}

/** Absolute download URL for a release asset; `url` in latest-mac.yml is usually a bare name. */
export function releaseAssetUrl(repo: string, version: string, fileUrl: string): string {
  if (/^https?:\/\//.test(fileUrl)) return fileUrl;
  return `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(fileUrl)}`;
}

/** sha512 of a file, base64-encoded (the format electron-builder writes to latest-mac.yml). */
export function sha512Base64(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha512');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('base64')));
  });
}

/** `/Applications/Nexcode.app` from `/Applications/Nexcode.app/Contents/MacOS/Nexcode`. */
export function bundlePathFromExe(exePath: string): string {
  // macOS-only code: POSIX rules regardless of the platform the tests run on.
  return path.posix.resolve(exePath, '..', '..', '..');
}

/** Gatekeeper runs quarantined apps from a read-only random path that cannot be updated. */
export function isTranslocated(bundlePath: string): boolean {
  return bundlePath.includes('/AppTranslocation/');
}

/** True when `codesign -dv` output describes an ad-hoc signature (no signing identity). */
export function isAdhocSignature(codesignOutput: string): boolean {
  return /^Signature=adhoc$/m.test(codesignOutput) || !/^Authority=/m.test(codesignOutput);
}

/**
 * Shell script that waits for the app to exit, swaps the bundle, and optionally relaunches.
 * Arguments: <pid> <new .app> <installed .app> <relaunch 0|1>. The old bundle is moved aside
 * first and restored if copying the new one fails, so a failed update never leaves no app.
 */
export const INSTALL_SCRIPT = `#!/bin/bash
set -u
pid="$1"; src="$2"; dst="$3"; relaunch="$4"
case "$src" in *.app) ;; *) echo "refusing: source is not an .app: $src"; exit 2 ;; esac
case "$dst" in *.app) ;; *) echo "refusing: target is not an .app: $dst"; exit 2 ;; esac
[ -d "$src" ] || { echo "missing update bundle: $src"; exit 2; }
for _ in $(seq 1 300); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
backup="$dst.nexcode-previous"
rm -rf "$backup"
if mv "$dst" "$backup"; then
  if ditto "$src" "$dst"; then
    rm -rf "$backup"
    echo "updated $dst"
  else
    echo "copy failed; restoring the previous version"
    rm -rf "$dst"
    mv "$backup" "$dst"
  fi
else
  echo "could not move $dst aside; update not installed"
fi
rm -rf "$src"
if [ "$relaunch" = "1" ]; then open "$dst"; fi
`;
