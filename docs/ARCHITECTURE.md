# Nexcode Architecture

Nexcode is a pnpm + Turborepo monorepo. All agent logic lives in UI-free packages; the CLI and
desktop app are thin front-ends over the same engine.

```mermaid
flowchart TD
  subgraph packages
    shared["@nexcode/shared<br/>zod schemas, types, utils"]
    providers["@nexcode/providers<br/>LLM adapters (Anthropic, OpenAI, Gemini,<br/>Ollama, OpenAI-compatible, coming-soon)"]
    core["@nexcode/core<br/>agent loop, tools, permissions,<br/>context, sessions, MCP, settings"]
  end
  subgraph apps
    cli["apps/cli (nexcode)<br/>Ink TUI + -p mode"]
    desktop["apps/desktop<br/>Electron main + React renderer"]
    web["apps/web<br/>Next.js marketing, download, docs"]
  end
  providers --> shared
  core --> providers
  core --> shared
  cli --> core
  desktop --> core
  web -. provider list .-> providers
  web -. releases .-> gh[(GitHub Releases API)]
  providers --> apis[(Provider APIs / local Ollama)]
```

## Packages

| Package              | Responsibility                                                                                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared`    | Wire-level types and zod schemas shared by every package: `Message`, `ContentPart` (text, image, tool_call, tool_result), `ToolDefinition`, `ToolCall`, `ToolResult`, `ProviderId`, `ModelInfo`, `Usage`, `Session`, `PermissionDecision`, plus small utilities. |
| `packages/providers` | One `LLMProvider` interface implemented per vendor; normalizes streaming, tool calls, usage and errors.                                                                                                                                                          |
| `packages/core`      | Agent engine — no UI code.                                                                                                                                                                                                                                       |
| `apps/cli`           | `nexcode` terminal app.                                                                                                                                                                                                                                          |
| `apps/desktop`       | Electron desktop app.                                                                                                                                                                                                                                            |
| `apps/web`           | Marketing / download / docs website.                                                                                                                                                                                                                             |

## Build conventions

- Every package exports `src/index.ts` under the custom `nexcode-source` export condition (used by
  TypeScript via `customConditions`, by Vitest, and by dev tooling) and `dist/index.js` as the
  default runtime entry built with tsup.
- `turbo run typecheck|lint|test|build` fans out across the workspace; `test:live` runs the live
  provider integration suites (`*.live.test.ts`) which skip cleanly when no key / Ollama is present.

## Provider layer (`packages/providers`)

```mermaid
sequenceDiagram
  participant Core as core agent loop
  participant P as LLMProvider.stream()
  participant R as retryingStream
  participant API as Provider API
  Core->>P: ChatRequest (config, model, system, messages, tools)
  P->>R: start()
  R->>API: HTTP / SDK streaming call
  API-->>R: 429 / 5xx before any output
  R->>R: backoff (Retry-After or exp. jitter)
  R->>API: retry
  API-->>P: SSE / NDJSON chunks
  P-->>Core: text_delta · reasoning · tool_call_start/delta/end · usage · done | error
```

- Every adapter converts the shared `Message[]` into the vendor format and normalizes the stream
  back into `StreamEvent`s and `Usage` (input tokens exclude cached tokens; cached reads reported
  separately).
- Errors are normalized into `ProviderError` subclasses (`InvalidApiKeyError`, `ModelNotFoundError`,
  `ContextTooLongError`, `RateLimitedError`, `OfflineError`, `ProviderNotAvailableError`,
  `AbortedError`). `stream()` never throws; the last event is `error` on failure.
- Anthropic: prompt caching breakpoints on the system prompt and the last tool; `eager_input_streaming`
  on tools; thinking blocks preserved as `reasoning` parts and echoed back unchanged.
- Gemini: `thoughtSignature` is kept in `ToolCall.providerMetadata` and echoed back.
- Ollama: capabilities from `/api/show`; native tool calling when the model reports `tools`, otherwise
  the text `<tool_call>{json}</tool_call>` protocol (`text-tools.ts`) with a streaming parser.
- Coming-soon providers are registered for display only; every method throws.

## Agent engine (`packages/core`)

```mermaid
flowchart LR
  U[user input] --> L{Agent.run loop}
  L -->|ChatRequest| P[LLMProvider.stream]
  P -->|text / tool calls / usage| L
  L -->|tool calls| V[zod validate]
  V --> PP[PermissionPolicy.check]
  PP -->|deny| R[tool_result error]
  PP -->|ask| A[requestPermission → UI]
  PP -->|allow| X[execute: edits sequential, others parallel]
  A -->|allow once/always| X
  X -->|beforeFileChange| C[CheckpointManager snapshot]
  X --> R2[tool results]
  R2 --> L
  L -->|messages| S[(SessionStore JSONL)]
  L -->|near context limit| K[compaction summary]
```

- **Events**: `turn_start`, `request_start`, `text_delta`, `reasoning_delta`, `tool_call_start/delta`,
  `tool_call`, `permission_request`, `permission_decision`, `tool_output` (live shell output),
  `tool_result` (with UI `display`: diff / todos / shell), `todos`, `usage`, `message`, `compaction`,
  `error`, `done`.
- **Tools**: read_file, write_file, edit_file, list_dir, glob, grep (ripgrep), shell, shell_output,
  shell_kill, web_fetch, todo_write, plus `mcp__<server>__<tool>` from MCP servers.
- **Permission order**: deny rule → read/meta allowed → dangerous command asks (even in full-auto) →
  allow rule (every shell segment must match) → mode (`full-auto` all, `auto-edit` edits) → ask.
- **Storage**: `<dataDir>/sessions/index.json`, `<id>.jsonl`, `<id>.checkpoints/{turn}.json` and
  `blobs/<sha256>`. API keys only in the OS keychain (service `nexcode`, account `<provider>-api-key`).
- **Settings**: `~/.nexcode/settings.json` merged with `<project>/.nexcode/settings.json`.

## CLI (`apps/cli`)

- `src/cli.ts` — commander commands; `-p` runs `oneshot.ts` (stdout = answer, stderr = progress,
  `--json` = event stream, exit code 0 only when the run completes).
- `src/tui/App.tsx` — Ink app: `<Static>` transcript + live region (streaming Markdown, running
  tools with output tail, todos, permission prompt, pickers, input, status bar).
- `src/tui/Wizard.tsx` — first-run / `/login` setup writing `defaultProvider`/`defaultModel` to
  `~/.nexcode/settings.json` and keys to the OS keychain.
- Built with tsup into a single `dist/cli.js` with `@nexcode/*` inlined; `NEXCODE_HOME` overrides
  the home directory (used by tests).

## Desktop app (`apps/desktop`)

```mermaid
flowchart LR
  subgraph Renderer [Renderer — sandboxed, contextIsolated, CSP]
    UI[React UI: sidebar, chat, composer, Diff/Files/Terminal/Todos/Usage, settings]
    Store[(store.ts)]
  end
  subgraph Preload
    Bridge[window.nexcode — typed API only]
  end
  subgraph Main [Main process]
    IPC[ipc.ts — zod-validated handlers, sender check]
    Engine[Engine — Map of AgentSession]
    PTY[Terminals — node-pty]
    Upd[Updater — electron-updater]
    Log[electron-log + redaction]
  end
  UI <--> Store
  Store <--> Bridge
  Bridge <-->|invoke / events| IPC
  IPC --> Engine
  IPC --> PTY
  IPC --> Upd
  Engine -->|@nexcode/core| Core[(agent engine)]
  Engine --> KC[(OS keychain)]
```

- Events from every running session are pushed as `agent:event (sessionId, AgentEvent)`; permission
  requests are queued in the renderer and answered with `agent:respond-permission`.
- Sessions/settings live in `~/.nexcode` (shared with the CLI); window/app state and logs in
  Electron `userData`. `NEXCODE_HOME` / `NEXCODE_USER_DATA` override both (used by e2e tests).
- The Diff panel computes per-file before/after from checkpoint baselines; "Revert" restores one file,
  "Accept" marks it reviewed.

## Website (`apps/web`)

Next.js App Router (webpack build; workspace packages resolved from source). Home page providers come
from `@nexcode/providers`' `providerSummaries()`; download and changelog pages read the GitHub
Releases API of `NEXCODE_GITHUB_REPO` with ISR (600 s) and `/api/revalidate` for the release
pipeline; MDX docs indexed by Pagefind; screenshots are captured from the real desktop app.

## Release pipeline

Changesets (CLI + desktop versioned together) → `v*` tag → `.github/workflows/release.yml`: draft
release, electron-builder on macOS/Windows/Linux runners uploading installers + `latest*.yml`, npm
publish with provenance, publish release, website revalidation. See `docs/RELEASING.md`.

## Security boundaries

Workspace confinement (realpath), permission policy, project trust for capability-granting project
settings, OS-keychain-only keys, sandboxed renderer with CSP and validated IPC. See
`docs/SECURITY.md`.

## Container images

- `apps/cli/Dockerfile`: installs only `nexcode` and the workspace packages it bundles,
  `pnpm deploy --prod` into a slim runtime with git; runs as `node`, project at `/workspace`,
  `NEXCODE_HOME=/data`. Keys from env vars (`EnvThenKeychainSecretStore`).
- `apps/web/Dockerfile`: Next.js `output: 'standalone'` (enabled by `NEXCODE_STANDALONE=1`) plus static
  assets and the Pagefind index; healthcheck on `/`.
- `compose.yaml`: `web`, and `cli` + `ollama` under the `cli` profile. CI builds and smoke-tests both
  images; the release workflow pushes multi-arch images to GHCR.
