// electron-builder afterSign hook: ad-hoc sign the macOS app when it has no valid signature.
//
// Without a Developer ID certificate electron-builder skips signing, leaving only the Electron
// binary's linker signature. That seal does not cover the bundle's resources, so on Apple silicon
// a downloaded copy is reported as "damaged and can't be opened". An ad-hoc signature over the
// whole bundle turns that into the regular "unidentified developer" prompt, which users can
// approve in System Settings. A real signature (CSC_LINK) passes the check and is left untouched.
// The designated requirement is pinned to the bundle identifier so updates keep keychain access.
// Runs before the dmg/zip targets are built, so the signed app is what gets packaged.
const path = require('node:path');
const { execFileSync } = require('node:child_process');

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  try {
    execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'ignore' });
    return;
  } catch {
    // Not validly signed: fall through to ad-hoc signing.
  }
  const entitlements = path.join(__dirname, '..', 'build', 'entitlements.mac.plist');
  execFileSync(
    'codesign',
    ['--force', '--deep', '--sign', '-', '--entitlements', entitlements, appPath],
    { stdio: 'inherit' },
  );
  // An ad-hoc signature's default designated requirement is the exact code hash of this build, so
  // macOS treats every update as a different app: keychain "Always Allow" grants (where API keys
  // live) and privacy permissions are lost and the user is asked for their password again. Re-sign
  // the outer bundle (not --deep: helpers have their own identifiers) with a requirement on the
  // bundle identifier, which stays the same across versions.
  const requirement = `=designated => identifier "${context.packager.appInfo.id}"`;
  execFileSync(
    'codesign',
    [
      '--force',
      '--sign',
      '-',
      '--entitlements',
      entitlements,
      '--requirements',
      requirement,
      appPath,
    ],
    { stdio: 'inherit' },
  );
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  console.log(`  • ad-hoc signed ${path.basename(appPath)} (no Developer ID certificate)`);
};
