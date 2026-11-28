// electron-builder afterPack hook: ensure node-pty's spawn-helper is executable in the app.
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === 'win32') return;
  const { fixSpawnHelpers } = await import(path.join(__dirname, 'fix-node-pty.mjs'));
  const fixed = fixSpawnHelpers(context.appOutDir);
  if (fixed.length) console.log(`  • made spawn-helper executable (${fixed.length})`);
};
