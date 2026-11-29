// electron-builder configuration. Everything identity- or repo-specific comes from env vars:
//   NEXCODE_GITHUB_REPO          owner/name — enables the GitHub Releases publish target and the
//                                auto-update feed (app-update.yml)
//   CSC_LINK / CSC_KEY_PASSWORD  macOS Developer ID certificate (code signing)
//   APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID   notarization
//   WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD                      Windows Authenticode certificate
// Without them, unsigned builds are produced (fine for local testing).

const repo = process.env.NEXCODE_GITHUB_REPO;
const [owner, name] = repo ? repo.split('/') : [];
// Linux .deb metadata needs a homepage; it comes from configuration, never hardcoded.
const homepage =
  process.env.NEXT_PUBLIC_SITE_URL || (repo ? `https://github.com/${repo}` : undefined);
if (!homepage)
  console.warn('NEXT_PUBLIC_SITE_URL / NEXCODE_GITHUB_REPO not set: skipping the .deb target.');
const notarize = Boolean(
  process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID,
);

/** Excludes native binaries of other operating systems from an installer. */
const onlyOs = (keep) =>
  ['darwin', 'win32', 'linux']
    .filter((os) => os !== keep)
    .flatMap((os) => [
      `!**/node_modules/@napi-rs/keyring-${os}-*/**`,
      `!**/node_modules/@vscode/ripgrep-${os}-*/**`,
      `!**/node_modules/node-pty/prebuilds/${os}-*/**`,
    ]);

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.nexcode.desktop',
  productName: 'Nexcode',
  executableName: 'Nexcode',
  copyright: 'Copyright © Nexcode contributors',
  ...(homepage ? { extraMetadata: { homepage } } : {}),
  directories: { output: 'release', buildResources: 'build' },
  files: ['out/**/*', 'package.json'],
  asar: true,
  // Native modules and binaries must live outside the asar archive.
  asarUnpack: [
    '**/*.node',
    '**/node_modules/@vscode/ripgrep*/**',
    '**/node_modules/node-pty/**',
    '**/node_modules/@napi-rs/**',
  ],
  npmRebuild: false,
  afterPack: 'scripts/after-pack.cjs',
  afterSign: 'scripts/after-sign.cjs',
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
  publish:
    owner && name ? [{ provider: 'github', owner, repo: name, releaseType: 'release' }] : null,
  mac: {
    files: onlyOs('darwin'),
    category: 'public.app-category.developer-tools',
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] },
    ],
    icon: 'build/icon.icns',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize,
  },
  dmg: { sign: false },
  win: {
    files: onlyOs('win32'),
    // Arch comes from the CLI (--x64 / --arm64); building them in separate runs avoids an extra
    // combined-arch installer.
    target: ['nsis'],
    icon: 'build/icon.ico',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
  },
  linux: {
    files: onlyOs('linux'),
    executableName: 'nexcode',
    target: [
      { target: 'AppImage', arch: ['x64', 'arm64'] },
      { target: 'deb', arch: ['x64', 'arm64'] },
    ],
    icon: 'build/icons',
    category: 'Development',
    maintainer: 'Nexcode',
    synopsis: 'Multi-provider AI coding agent',
  },
  deb: { depends: ['libsecret-1-0'] },
};
