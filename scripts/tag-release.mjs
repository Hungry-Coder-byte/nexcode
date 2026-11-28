// Creates the annotated git tag v<version> for the current desktop/CLI version (they are fixed
// together by Changesets). Push it with `git push origin v<version>` to start the release workflow.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const cli = JSON.parse(readFileSync('apps/cli/package.json', 'utf8')).version;
const desktop = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8')).version;
if (cli !== desktop) {
  console.error(`Version mismatch: cli ${cli} vs desktop ${desktop}. Run "pnpm version-packages".`);
  process.exit(1);
}
const tag = `v${cli}`;
execFileSync('git', ['tag', '-a', tag, '-m', `Nexcode ${tag}`], { stdio: 'inherit' });
console.log(`Created ${tag}. Push it with: git push origin ${tag}`);
