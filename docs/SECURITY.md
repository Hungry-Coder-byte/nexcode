# Nexcode security model

Nexcode runs an LLM that can read files, edit code and execute commands on your machine. This
document describes the boundaries that keep that safe, how each was verified, and what remains your
responsibility.

## Reporting a vulnerability

Please report security issues privately through GitHub Security Advisories on the project repository
(**Security → Report a vulnerability**) rather than in public issues.

## Threat model

| Asset                     | Threat                                                                              | Mitigation                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Files outside the project | Model reads/writes `../../.ssh/id_rsa`, absolute paths, symlinks pointing out       | Workspace confinement (below)                                                |
| Your machine              | Model runs destructive or exfiltrating commands                                     | Permission system, dangerous-command detector, deny rules                    |
| API keys                  | Leaked to disk, logs, the renderer, or another server                               | OS keychain only, log redaction, project-trust gating of `providers.baseUrl` |
| Your code                 | Sent to unintended services                                                         | Only the provider you select is contacted; no telemetry                      |
| Desktop app               | Renderer compromise (e.g. malicious Markdown in a model reply) escalates to Node.js | Sandboxed renderer, context isolation, strict CSP, validated IPC             |
| A cloned repository       | Its `.nexcode/settings.json` grants itself permissions or starts MCP commands       | Project trust (below)                                                        |

## Controls

### Workspace confinement — `packages/core/src/workspace.ts`

Every file tool path is resolved against the project root, then the **real path of the longest
existing prefix** is computed (following symlinks) and must lie inside the root or a directory listed
in `permissions.additionalDirectories`. `..` traversal, absolute paths, symlinked directories pointing
outside and NUL bytes are rejected (`PathOutsideWorkspaceError`). The shell tool's `cwd` goes through
the same check. Tests: `packages/core/src/tools.test.ts` (“workspace confinement”, “refuses paths
outside the workspace”, “refuses a cwd outside the workspace”). The desktop `files:*` IPC handlers
use the same resolver.

### Permissions — `packages/core/src/permissions.ts`

Order of evaluation for every tool call: deny rule → read-only/meta tools allowed → **dangerous
command asks (in every mode, even with allow rules)** → allow rule → mode (`full-auto` allows all,
`auto-edit` allows edits) → ask. For shell commands, an allow rule must match **every segment** of a
compound command (`&&`, `||`, `;`, `|`, `&`, newlines), and commands containing command or process
substitution (`$(…)`, backticks, `<(…)`) are never auto-approved by a pattern. Deny rules match any
segment. MCP tools are treated like commands. The dangerous-command detector covers recursive/forced
deletes, `sudo`, disk formatting, raw device writes, fork bombs, `curl | sh`, world-writable system
paths, force pushes, `git reset --hard`, `git clean -f`, shutdown/reboot, `npm publish` and the
PowerShell / `cmd` equivalents. Tests: `packages/core/src/policy.test.ts`.

Shell execution is, by design, arbitrary command execution in the project folder; the permission
prompt is the boundary. All other subprocesses (`git status`, ripgrep) use argument arrays, never a
shell, so model-supplied patterns cannot inject commands (ripgrep receives patterns via `--regexp`).

### Project trust — `packages/core/src/settings.ts`

Project-level settings that would _grant_ capabilities — `permissions.allow`, `permissions.mode`
other than `ask`, `permissions.additionalDirectories`, `mcpServers`, `providers` — are ignored unless
the folder is in the global `trustedProjects` list. Without this, opening a malicious repository could
auto-approve `shell(*)`, start an attacker's MCP command, or point `providers.anthropic.baseUrl` at a
server that receives your API key. Deny rules always apply. A project file cannot trust itself. Users
are told what was ignored (CLI warning, desktop notification) and can run `nexcode trust`. Tests:
“ignores capability-granting project settings until the project is trusted”, “a project cannot trust
itself”.

### API keys — `packages/core/src/credentials.ts`

Keys are stored only in the OS credential store via `@napi-rs/keyring` (macOS Keychain, Windows
Credential Manager, Linux Secret Service), service `nexcode`, account `<provider>-api-key`. The
settings schema has no key fields (unknown keys are stripped) and `nexcode config set` refuses
key-like names. Keys never cross into the desktop renderer: the renderer can only _submit_ a key for
validation/storage and learn whether one is stored. Log lines and “Copy diagnostics” output pass
through `redact()` (`apps/desktop/src/main/redact.ts`, tested). Keys are sent only to the configured
provider endpoint.

**Containers and CI.** No OS keychain exists in a container, so the CLI also reads keys from
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`/`GOOGLE_API_KEY` and `OPENAI_COMPAT_API_KEY`
(environment first, then keychain). Nexcode never writes these anywhere. Base-URL overrides from the
environment exist only for local servers (`OLLAMA_BASE_URL`, `OPENAI_COMPAT_BASE_URL`); there is
deliberately none for cloud providers, so an inherited variable cannot silently redirect a key. The
CLI image runs as an unprivileged user, and the agent's shell can only reach the mounted project folder
and `/data`.

### Desktop app — `apps/desktop/src/main`

- `BrowserWindow`: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`,
  `webSecurity: true`. The e2e suite asserts `window.require`/`window.process` are undefined and the
  bridge exposes only the typed `window.nexcode` API.
- CSP: `default-src 'self'`; `script-src 'self'` (no inline/eval in production); `object-src 'none'`;
  `base-uri 'none'`; `form-action 'none'`; images only `self`/`data:`/`blob:`; connections only
  `self`. Injected as a `<meta>` tag at build time (file:// loads) and as a response header in dev.
- Navigation and `window.open` are blocked; `http(s)` links open in the system browser. Device
  permission requests are denied.
- IPC: every `ipcMain.handle` validates arguments with zod and rejects senders that are not our own
  frame (`file://` or the dev server). `app:open-path` only opens app data, session data or registered
  project folders; `app:open-external` only accepts `http(s)` URLs; terminals can only be started in
  registered project folders; file reads go through workspace confinement.
- Markdown from models is rendered with `react-markdown` (no raw HTML) and links open externally.
- Native binaries are unpacked from the asar; node-pty's `spawn-helper` permission is fixed at install
  and pack time.

### Network

Nexcode contacts only the provider you configure (and, for `web_fetch`, URLs the model requests after
approval in `ask`/`auto-edit` modes). `web_fetch` accepts only `http(s)`, follows redirects, enforces a
30 s timeout and a 5 MB size cap, and only returns text content. It can reach private network
addresses — it is gated by the same approval as other network access. There is **no telemetry** and
no update check unless the build was configured with an update feed (GitHub Releases).

### Supply chain

`pnpm audit` (production dependencies): no known vulnerabilities. Three transitive build-time
advisories (postcss-selector-parser, minimatch, esbuild) are pinned to patched versions via
`overrides` in `pnpm-workspace.yaml`; full `pnpm audit` reports none. pnpm only runs install scripts
for the packages allow-listed in `allowBuilds`. Releases publish the npm package with provenance.

## Your responsibilities

- Read permission prompts. `full-auto` lets the model run any non-dangerous command without asking.
- Keep secrets out of project files the agent can read, or add deny rules such as
  `read_file(.env*)`.
- Review a cloned repository's `.nexcode/settings.json` and `NEXCODE.md` before trusting it — the
  latter is sent to the model as instructions.
- MCP servers you configure run with your user's privileges.
