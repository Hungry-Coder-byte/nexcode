# Nexcode

Nexcode is an AI coding agent that works in your project: it reads and edits code, runs commands and
checks its own work. Use it from a desktop app or the `nexcode` terminal app, with the model you
choose — Anthropic, OpenAI, Google Gemini, a local Ollama (fully offline), or any OpenAI-compatible
server (LM Studio, vLLM, OpenRouter, Groq…).

![A Nexcode session fixing a failing test, with the change in the Diff panel](apps/web/public/screenshots/chat-diff.png)

<sub>Screenshots are captured from the real app by `apps/desktop/e2e/screenshots.e2e.ts` — here a
local `gemma4` model fixing a failing test and running `npm test`.</sub>

## Highlights

- **Multi-provider**: Anthropic, OpenAI, Gemini, Ollama and OpenAI-compatible endpoints behind one
  interface, with streaming, tool calls, retries and clear errors. Mistral, DeepSeek, xAI, Azure
  OpenAI, Bedrock, Vertex AI and Cohere are listed as coming soon.
- **You stay in control**: `ask`, `auto-edit` and `full-auto` modes; allow/deny rules like
  `shell(npm test)`; dangerous commands always ask.
- **Undo any turn**: files are snapshotted before every edit; undo restores them for real. Review and
  revert changes per file in the desktop Diff panel.
- **Private by default**: API keys live in your OS keychain, code goes only to the provider you pick,
  no telemetry.
- **Sessions & MCP**: resumable sessions shared by the CLI and desktop app, Markdown export, MCP
  servers (stdio and streamable HTTP), and project instructions from `NEXCODE.md` or `AGENTS.md`.

| Permission prompt                                                | Terminal panel                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------- |
| ![Permission prompt](apps/web/public/screenshots/permission.png) | ![Terminal panel](apps/web/public/screenshots/terminal.png) |

## Install

- **Desktop**: download the installer for your OS from the project's GitHub Releases (macOS `.dmg`,
  Windows `.exe`, Linux `.AppImage` / `.deb`).
- **CLI** (Node.js 22.12+):

```bash
npm i -g nexcode
```

```bash
nexcode
```

Run it inside a project folder. The first run walks you through picking a provider. One-shot mode
for scripts and CI, where the exit code reflects success:

```bash
nexcode -p "add tests for src/utils.ts and make them pass" --mode auto-edit
```

### Docker

The CLI and website ship as images (`apps/cli/Dockerfile`, `apps/web/Dockerfile`, `compose.yaml`).
Running the agent in a container sandboxes its shell commands to the mounted folder. Containers have
no OS keychain, so keys come from environment variables:

```bash
docker build -f apps/cli/Dockerfile -t nexcode .
```

```bash
docker run --rm -it -v "$PWD:/workspace" -v nexcode-data:/data -e ANTHROPIC_API_KEY nexcode
```

See the Docker docs page (`apps/web/content/docs/docker.mdx`) for Ollama on the host, Compose and
self-hosting the website.

## Develop

Requirements: Node.js 22.12+, pnpm 11. Optional: a running [Ollama](https://ollama.com) for live
tests and e2e runs.

```bash
pnpm install
```

```bash
pnpm build && pnpm typecheck && pnpm lint && pnpm test
```

| Command                                   | What it runs                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm --filter nexcode dev`               | CLI from source                                                                         |
| `pnpm --filter @nexcode/desktop dev`      | Desktop app with hot reload                                                             |
| `pnpm --filter @nexcode/web dev`          | Website at http://localhost:3000                                                        |
| `pnpm test:live`                          | Live provider + agent tests (uses keys from env vars / a local Ollama; skips otherwise) |
| `pnpm --filter @nexcode/desktop test:e2e` | Playwright Electron end-to-end tests (build first)                                      |
| `pnpm --filter @nexcode/web test:e2e`     | Website Playwright tests                                                                |
| `pnpm --filter @nexcode/core test:perf`   | 100k-file glob/grep and large-session performance checks                                |
| `pnpm --filter @nexcode/desktop dist`     | Installers for the current OS into `apps/desktop/release/`                              |

Live tests read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENAI_COMPAT_BASE_URL` +
`OPENAI_COMPAT_MODEL`, and `OLLAMA_BASE_URL` / `OLLAMA_MODEL`.

## Repository layout

```
packages/shared     types and zod schemas
packages/providers  LLM provider adapters
packages/core       agent engine: loop, tools, permissions, context, sessions, MCP, settings
apps/cli            nexcode terminal app (Ink)
apps/desktop        Electron app
apps/web            website and docs (Next.js)
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how the pieces fit together
- [docs/SECURITY.md](docs/SECURITY.md) — security model
- [docs/RELEASING.md](docs/RELEASING.md) — versioning, release workflow, signing
- [docs/PROGRESS.md](docs/PROGRESS.md) — build log with verification evidence
- User docs: `apps/web/content/docs/`, published on the website

## License

The packages declare the MIT license in their `package.json`. Add a `LICENSE` file with the
copyright holder before the first public release.
