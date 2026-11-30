# Nexcode — Build Progress

See [PLAN.md](./PLAN.md) for the full specification.

## Checklist

- [x] Phase 1 — Monorepo foundation
- [x] Phase 2 — Provider layer (packages/providers)
- [x] Phase 3 — Agent engine (packages/core)
- [x] Phase 4 — CLI (apps/cli)
- [x] Phase 5 — Desktop app (apps/desktop)
- [x] Phase 6 — Website (apps/web)
- [x] Phase 7 — Release pipeline
- [x] Phase 8 — Hardening & final verification

## Phase 1 — Monorepo foundation ✅

Plan: pnpm workspace (`packages/*`, `apps/*`) + Turborepo; shared strict `tsconfig.base.json`
(NodeNext, `noUncheckedIndexedAccess`, custom `nexcode-source` export condition); ESLint 9 flat config with
`typescript-eslint` strictTypeChecked + Prettier; Vitest 4 per package; `packages/shared` zod 4
schemas; CI matrix on ubuntu/macos/windows.

Verification (2026-11-28): `pnpm install` ✓ · `pnpm typecheck` 5/5 tasks ✓ · `pnpm lint` 4/4 ✓ ·
`pnpm test` 8 tests passed ✓ · `pnpm format:check` ✓.

Known limits: ESLint pinned to v9 (typescript-eslint support), TypeScript pinned to 5.9 per plan
(7.x exists), tsup pinned to v8 (v9 needs Node ≥ 22.18).

## Phase 2 — Provider layer ✅

Plan: one `LLMProvider` interface (`listModels`, `validate`, `stream`, `countTokens`) with
normalized `StreamEvent`s; adapters on official SDKs (Anthropic `@anthropic-ai/sdk`, OpenAI `openai`,
Gemini `@google/genai`) and raw HTTP for Ollama; shared typed errors + retry (exponential backoff with
jitter, honors Retry-After, retries only before first emitted event); text-based `<tool_call>`
protocol for Ollama models without native tools; 7 coming-soon providers throwing
`ProviderNotAvailableError`.

Verification (2026-11-28):

- `pnpm test` — providers: 31 unit tests passed (network stubbed at `fetch`), shared: 8 passed.
- `pnpm test:live` — Ollama native tools (`mistral:7b`): validate/list, stream text, real tool
  round trip ✓. Ollama text tool protocol (`codellama:7b`, no native tools): all 3 ✓.
  OpenAI-compatible adapter against Ollama's `/v1` endpoint
  (`OPENAI_COMPAT_BASE_URL=http://localhost:11434/v1 OPENAI_COMPAT_MODEL=mistral:7b`): all 3 ✓ —
  this exercises the same code path as the OpenAI adapter.
- Anthropic / OpenAI / Gemini live suites skipped (no API keys) — see Blockers.

Known limits: OpenAI's models endpoint has no context-window data, so a curated prefix table
is used (documented in `openai.ts`). Ollama token counts are estimates (no tokenizer endpoint).
Anthropic requests omit `thinking`/`temperature` (current models think adaptively and reject sampling
params); thinking blocks are preserved as `reasoning` parts and echoed back.

## Phase 3 — Agent engine ✅

Plan: `Agent` class streaming typed `AgentEvent`s through an async channel; tools as zod-typed
objects with a permission `kind`; `PermissionPolicy` (modes + allow/deny rules + dangerous-command
detector, compound shell commands must match per segment); workspace confinement with realpath
(symlink-escape safe); JSONL `SessionStore` with index + `CheckpointManager` (content-addressed
blobs) for undo; context builder (OS, shell, cwd, git status, date, NEXCODE.md), token budget and
automatic compaction; MCP client (stdio + streamable HTTP) whose tools go through the same
permission path; global + project settings merged and validated with zod; keychain `SecretStore`
via `@napi-rs/keyring`; `createAgentSession()` wires everything for the CLI and desktop app.

Verification (2026-11-28):

- `pnpm test` — core: 50 tests passed (tools on temp dirs incl. traversal/symlink escape, ripgrep
  glob/grep honoring .gitignore, shell timeout/abort/background/kill, web_fetch against a local HTTP
  server; permission matrix; settings merge/validation; sessions + checkpoint restore; agent loop:
  multi-step tool use, parallel calls, permission deny, auto-edit, invalid args, max turns,
  cancellation mid-stream and mid-tool, provider errors, persistence + undo with real file restore,
  compaction; MCP via a real stdio MCP server fixture).
- `pnpm test:live` — Ollama (`mistral-small3.1`, auto-picked as largest tool-capable model):
  agent created `hello.txt` = "hi" on disk and read it back ✓. OpenAI-compatible adapter via
  Ollama `/v1` (`mistral-small3.1`): same e2e ✓. Cloud providers skipped (no keys).

Known limits: small local models (e.g. `mistral:7b`) often describe tool calls instead of making
them — the engine works, model capability is the limit. Undo rewinds the chosen turn _and all later
turns_ (consistent history). Checkpoint blobs are removed when the session is deleted.

## Phase 4 — CLI ✅

Plan: commander entry (`nexcode`, `-p`, `config list|get|set|unset|path`, `login`, `logout`,
`providers`, `sessions`); Ink 8 TUI (Static transcript, live streaming Markdown via marked-terminal,
colorized diffs, live tool output, todo list, permission prompt y/a/n, pickers, status bar with
provider/model/mode/token usage, Esc interrupt, Shift+Tab mode cycle); first-run wizard (provider
list with Ollama auto-detection and coming-soon entries disabled, masked key input validated live
and stored in the keychain, model picker); tsup bundle inlining `@nexcode/*` for npm.

Verification (2026-11-28):

- `pnpm test` — cli: 9 tests (markdown/diff rendering, SelectList navigation/disabled/escape via
  ink-testing-library, slash command list, `config set/get/unset` + key refusal + invalid value +
  `-p` exit code via subprocess).
- `npm link` → `/Users/…/.nvm/versions/node/v22.17.1/bin/nexcode`, `nexcode --version` = 0.1.0.
- Real non-interactive task (temp project with failing `test.js`):
  `nexcode -p "...fix it with edit_file, then run 'node test.js'..." --provider ollama --model gemma4:latest --mode full-auto`
  → list_dir, read_file, edit_file (`a - b` → `a + b`), shell `node test.js` → PASS, exit 0.
- Exit codes: missing Anthropic key → 1; coming-soon provider → 1.
- TUI smoke in a real pty (`script`): banner, `/help`, `/permissions` mode picker, Esc, `/exit`;
  an `ask`-mode task showed the permission prompt, `y` approved, file written with diff shown.
- `npm pack --dry-run`: 4 files, 142 kB.

Known limits: Ollama's `prompt_eval_count` excludes its KV-cached prefix, so local input-token
counts are lower than the full prompt size.

## Phase 5 — Desktop app ✅

Plan: electron-vite (main ESM, sandboxed CJS preload, React renderer) with the engine in the main
process (`Engine` hosts many concurrent `AgentSession`s); typed `window.nexcode` bridge
(`src/shared/ipc.ts`), every IPC handler validates arguments with zod and checks the sender frame;
strict CSP (header in dev, `<meta>` injected at build for file://); renderer: Tailwind 4 + Radix
(shadcn-style components), react-markdown + highlight.js, Monaco diff/editor bundled locally,
xterm.js + node-pty; keys in the OS keychain via the shared `KeychainSecretStore` (same entries as
the CLI); electron-updater (feed baked from `NEXCODE_GITHUB_REPO`); electron-log with secret
redaction; electron-builder (dmg/zip arm64+x64, NSIS, AppImage+deb) with icons generated from the
SVG logo.

Verification (2026-11-28):

- `pnpm --filter @nexcode/desktop typecheck` (node + web projects) ✓, `lint` ✓, `test` 4 ✓
  (secret redaction, spawn-helper fix, shortcuts, renderer event reducer).
- `electron-vite dev` boots (log: "Nexcode 0.1.0 started (darwin arm64)").
- `electron-builder --mac dmg --arm64` → `release/Nexcode-0.1.0-mac-arm64.dmg` (130 MB, unsigned);
  verified the app bundle contains the keyring `.node`, ripgrep binary and node-pty prebuilds in
  `app.asar.unpacked`.
- Installed the DMG (mounted with hdiutil, copied `Nexcode.app` to a scratch Applications folder)
  and ran the Playwright Electron suite against the **installed** binary
  (`NEXCODE_E2E_EXECUTABLE=…/Nexcode.app/Contents/MacOS/Nexcode pnpm test:e2e`): 3/3 passed —
  (1) onboarding lists providers incl. coming-soon, renderer has no `require`/`process` and only the
  bridge; (2) configure Ollama → choose model → open temp project → send task → permission dialog →
  "Allow once" → `hello.txt` = `hi` on disk → listed in the Diff panel; (3) Files panel lists project
  files, Terminal → Shell runs a real pty command.

Bugs found and fixed while verifying: main bundle resolved `@nexcode/core` from a stale `dist/`
(SSR resolve conditions); node-pty prebuilds ship `spawn-helper` without +x (`posix_spawnp failed`)
— fixed by a postinstall script and an electron-builder `afterPack` hook; pnpm optional platform
packages (keyring/ripgrep binaries) were not collected by electron-builder — now declared as
`optionalDependencies`.

Known limits: builds are unsigned until signing secrets exist (Phase 7). A macOS x64 DMG must be
built on an Intel runner (native optional packages are per-arch); the release workflow does this.

## Phase 6 — Website ✅

Plan: built in parallel by a sub-agent on its own worktree branch (merged in `f25790a`): Next.js 16
App Router (webpack build so workspace packages resolve from source) + Tailwind 4 + MDX docs;
providers section from `providerSummaries()`; download/changelog pages from the GitHub Releases API
of `NEXCODE_GITHUB_REPO` (ISR 600 s; unconfigured / no-releases / API-error states); OS/arch
detection with UA Client Hints; `/api/revalidate` (POST, `REVALIDATE_SECRET`); 15 MDX docs pages;
Pagefind search; privacy, terms, 404; sitemap, robots, generated OG/Twitter images; dark mode.
Screenshots on the home page are real captures from the desktop app
(`apps/desktop/e2e/screenshots.e2e.ts`, opt-in via `NEXCODE_CAPTURE_SCREENSHOTS=1`): a genuine
gemma4 session that fixed a failing test and ran `npm test`.

Verification (2026-11-28, re-run by me after merge):

- `pnpm --filter @nexcode/web typecheck` ✓ · `lint` ✓ · `test` 68 passed.
- `NEXCODE_GITHUB_REPO=laurent22/joplin pnpm --filter @nexcode/web build` → 29/29 pages, Pagefind
  indexed 15 pages; built home HTML references all 4 screenshots.
- `NEXCODE_GITHUB_REPO=laurent22/joplin pnpm --filter @nexcode/web test:e2e` → 44 passed, 1 skipped
  (the unconfigured-state test, which the sub-agent ran separately without the env var: 42 passed).
  Covers every page, internal-link crawl, axe (light + dark), live releases, platform highlighting,
  Pagefind search, revalidate auth. A real public electron-builder repo is used because this
  project's own repo/releases do not exist yet.

Known limits: Lighthouse not measured; Cloudflare Pages deployment documented (OpenNext) but not
installed; Turbopack not used.

## Phase 7 — Release pipeline ✅

Plan: Changesets (`fixed` group CLI + desktop, `version.yml` opens the version PR); `release.yml` on
`v*` tags: verify tag = versions → draft release → desktop matrix (macOS arm64+x64, Windows x64,
Linux x64+arm64) with electron-builder `--publish always` (sign/notarize only when secrets exist) →
npm publish with provenance when `NPM_TOKEN` exists → publish release + website revalidation.
pnpm `supportedArchitectures` installs x64 + arm64 native binaries so one runner packages both arches;
per-OS `files` exclusions keep foreign binaries out of installers. `docs/RELEASING.md`.

Verification (2026-11-28):

- actionlint 1.7.12 (official Docker image, incl. shellcheck) over all 3 workflows: 0 errors.
- Local unsigned production builds on this Mac, all succeeded: `Nexcode-0.1.0-mac-{arm64,x64}.{dmg,zip}`,
  `Nexcode-0.1.0-win-{x64,arm64}.exe` (NSIS, built without wine),
  `Nexcode-0.1.0-linux-{x86_64,arm64}.AppImage`, `Nexcode-0.1.0-linux-{amd64,arm64}.deb`, and
  `latest-linux*.yml` / `latest.yml` (with `NEXCODE_GITHUB_REPO` set). Checked each macOS bundle has
  only darwin keyring/ripgrep binaries for its arch set.
- Website classifier test against these exact artifact names (web tests: 69 passed).

Not verifiable here (needs your GitHub repo / secrets — see Blockers): an actual tag-triggered run,
signing, notarization, npm publish, revalidation call. Windows and Linux installers were built but
not run (no Windows/Linux machine).

## Phase 8 — Hardening & final verification ✅

Plan: security review → `docs/SECURITY.md`; dependency audit; forbidden-pattern sweep; performance
checks; accessibility + keyboard pass; error states; README with real screenshots; full re-verification
from a fresh clone and on the installed app.

Changes:

- **Security fix — project trust**: a cloned repo's `.nexcode/settings.json` could previously grant
  itself `allow` rules / `full-auto` / extra directories, auto-start MCP commands, or redirect a
  provider `baseUrl` (key exfiltration). These keys now apply only to folders in the global
  `trustedProjects` (`nexcode trust`, desktop “Trust project” action); deny rules always apply.
- `pnpm audit`: production deps clean; 3 transitive build-time advisories patched via overrides →
  0 vulnerabilities.
- Accessibility: axe (WCAG 2 A/AA) found low-contrast brand/emerald text in light mode → fixed.
- Sweep for mock|dummy|fake|lorem|TODO|FIXME|placeholder|keys: only false positives (`todo_write`
  tool, an internal variable renamed, a redaction-test fixture).

Verification (2026-11-28):

- Fresh clone → `pnpm install --frozen-lockfile` ✓ → `pnpm build` 6/6 ✓ → `pnpm test` 9/9 tasks ✓
  (shared 8, providers 31, core 52, cli 9, desktop 4, web 69).
- `pnpm typecheck` 9/9 ✓, `pnpm lint` 6/6 ✓, actionlint ✓.
- `pnpm test:live` (with `OPENAI_COMPAT_*` → Ollama `/v1`): providers 9 passed / 3 skipped (no
  cloud keys); core e2e 2 passed (Ollama, OpenAI-compatible) / 3 skipped.
- `pnpm --filter @nexcode/core test:perf`: glob over 100k files 86 ms; grep over 100k files 3.0 s
  (cold cache); 1,000-message session load 6 ms.
- Desktop: DMG rebuilt, installed to a scratch Applications folder, Playwright suite against the
  installed binary: **7 passed** (onboarding, full task with approval → file on disk, terminal/files,
  axe light+dark on onboarding and main view, invalid key error, 600-message session opens in
  317 ms / scroll 4 ms / keyboard navigation, “Ollama not running” error).
- Real coding task through the globally linked CLI with every available provider
  (`--provider ollama` and `--provider openai-compatible`, model `gemma4`): read → edit_file →
  `node test.js` → PASS, run status `completed`.
- Website: build + 44 e2e passed with live releases data.

Known limits: Lighthouse not measured. Cloud providers (Anthropic, OpenAI, Gemini) are implemented and
unit-tested but not live-verified (no keys). Windows/Linux installers built but not executed here.

## Follow-up — Docker images ✅

Added `apps/cli/Dockerfile`, `apps/web/Dockerfile`, `compose.yaml`, `.dockerignore`, a CI job that
builds and smoke-tests both images, and a release job pushing linux/amd64 + linux/arm64 images to
GHCR. The CLI reads API keys from env vars in containers (no keychain there); `OLLAMA_BASE_URL` /
`OPENAI_COMPAT_BASE_URL` env fallbacks. The desktop app is not containerized (GUI).

Verification (2026-11-28):

- `docker build -f apps/cli/Dockerfile` → 535 MB image; `--version`, `providers` work; missing key
  gives "An Anthropic API key is required. Run "nexcode login anthropic" or set ANTHROPIC_API_KEY.",
  exit 1 (no keychain crash).
- Real task in the container (`-v $PWD:/workspace`, `OLLAMA_BASE_URL=http://host.docker.internal:11434`,
  gemma4): list_dir → read_file → edit_file → `node test.js` PASS, exit 0; fix visible on the host;
  session persisted in the `/data` volume. Interactive TUI in a pty: banner, `/help`, `/exit` (exit 0).
- `docker build -f apps/web/Dockerfile` → 329 MB image; container: `/`, `/download` (live Joplin
  releases), `/docs`, `/changelog`, `/privacy`, `/sitemap.xml`, Pagefind, screenshots → 200; unknown
  page → 404; `/api/revalidate` ok with the secret, 401 without; healthcheck `healthy`.
- `docker compose config` valid; actionlint clean; core tests incl. env secret store pass.

## Current phase

All phases complete.

## Blockers

- **Provider API keys missing** — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` are not
  set in this environment, so those live suites (`pnpm test:live`) are skipped. To verify, export the
  key(s) and run `pnpm test:live`. Everything else is built and unit-tested.
- **Release pipeline needs your GitHub repo + secrets** to run end to end: push the repo, set the
  secrets/variable listed in `docs/RELEASING.md` (`NPM_TOKEN`, Apple `CSC_LINK`/`APPLE_*`, Windows
  `WIN_CSC_*`, `REVALIDATE_SECRET`, `NEXT_PUBLIC_SITE_URL`), then push a `v*` tag. Apple Developer and
  Windows code-signing certificates are paid — until then builds are unsigned.

## Notes

- Environment at start: macOS (Darwin 25.6, arm64), Node v22.17.1, pnpm 11.1.3.
- A local Ollama is running at http://localhost:11434 (tool-capable models available, e.g. `mistral:7b`).

### Fix — CLI container exited after the first keystroke

Symptom (user report): in `docker run -it … nexcode`, the TUI vanished right after typing, exit 0,
no error. Diagnosis via the new `cli.log` tracing: Ink's root was torn down by its `signal-exit`
hook when the container received a stray signal from the host; as PID 1 the kernel ignored the
signal's default action, so the process lingered without keyboard input and exited silently.
Reproduced exactly with `docker kill --signal=SIGIO|SIGUSR2|SIGALRM`.
Fix: the CLI now handles signals itself (terminating ones exit cleanly with 128+n and restore the
terminal; stray ones are logged and ignored), and the image runs under `tini` as PID 1 (signal
forwarding + reaping the agent's child processes). Verified: same signals no longer interrupt the
session; `SIGTERM` exits 143; a real agent task still completes in the container.
