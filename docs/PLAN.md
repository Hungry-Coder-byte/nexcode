You are building Nexcode: a production-grade, multi-provider AI coding agent with a desktop app, a CLI,
and a marketing/download website. This is a real product, not a prototype.

=====================================================================
STEP 0 — SAVE THE PLAN, THEN EXECUTE AUTONOMOUSLY
=====================================================================
1. Save this entire message verbatim to docs/PLAN.md. Create docs/PROGRESS.md with a checklist of
   Phases 1–8 (all unchecked) and a "Current phase" / "Blockers" / "Notes" section.
2. Commit: "chore: add Nexcode build plan".
3. Execute the phases IN ORDER, without waiting for me between phases. For each phase:
   a. Re-read docs/PLAN.md (this phase) and docs/PROGRESS.md.
   b. Write a short implementation plan for the phase into docs/PROGRESS.md under the phase.
   c. Build it. Use sub-agents for independent parallel work if available.
   d. Run the phase's Definition of Done checks yourself (typecheck, lint, tests, run the app).
      Fix failures until they pass. Never mark a phase done without real passing output.
   e. Update docs/PROGRESS.md (tick the phase, record verification output summary, known limits)
      and docs/ARCHITECTURE.md. Commit: "feat(phase-N): <summary>".
   f. Immediately continue with the next phase.
4. RESUMING: if docs/PROGRESS.md already exists when you start, do not restart — continue from the
   first unchecked phase / unfinished step.
5. ONLY stop and ask me when you are genuinely blocked:
   - a required API key / certificate / account is missing (record it under Blockers, skip ONLY the
     dependent check — e.g. a provider's live test — and keep building everything else);
   - a paid service or a GPL/AGPL dependency would be needed;
   - a product decision cannot be made from this plan.
   Batch questions together; don't stop for things you can decide sensibly yourself.
6. At the end, give me a final report: what was built, what was verified (with evidence), what was
   skipped and why, and exact commands to run each app.

=====================================================================
NON-NEGOTIABLE RULES
=====================================================================
1. No mock, dummy, demo, fake, lorem-ipsum or hardcoded sample data in product code. Every button works,
   every list is real, every API call is real. The ONLY allowed placeholders are the "Coming soon"
   providers listed below.
2. No TODO stubs that return fake values. If something can't be finished, record it in Blockers.
3. TypeScript strict mode everywhere. No `any` without a justifying comment.
4. Each phase ends with typecheck, lint and tests passing and the app actually running.
5. Unit tests may stub the network. Each provider ALSO has live integration tests (pnpm test:live) that
   run when its key / a local Ollama is available and are skipped with a clear message otherwise.
6. API keys are never written to plain files or logs — OS keychain only.
7. Telemetry off by default. Never send user code anywhere except the provider the user selected.
8. Site URL, GitHub repo owner/name, and signing identities are configuration (env vars / config file),
   never hardcoded. Use NEXT_PUBLIC_SITE_URL and NEXCODE_GITHUB_REPO.

=====================================================================
BRAND & NAMING
=====================================================================
- Product: Nexcode. CLI command: `nexcode`. npm package: `nexcode`.
- Global config dir: ~/.nexcode/   Project config dir: .nexcode/
- Project instructions file the agent reads: NEXCODE.md (repo root).
- App ID: com.nexcode.desktop. Clean, modern visual identity; generate an SVG logo + icon set.

=====================================================================
TECH STACK (do not change without asking)
=====================================================================
- Monorepo: pnpm workspaces + Turborepo. Node 22 LTS. TypeScript 5.x.
- packages/shared     — shared types, zod schemas, utilities.
- packages/providers  — LLM provider adapters behind one interface.
- packages/core       — agent engine (loop, tools, permissions, context, sessions, MCP). No UI code.
- apps/cli            — terminal app (Ink TUI).
- apps/desktop        — Electron + React + Vite + Tailwind + shadcn/ui, packaged with electron-builder.
- apps/web            — Next.js (App Router) + Tailwind + MDX docs.
- Tests: Vitest (unit/integration), Playwright (web + Electron e2e). ESLint + Prettier.
- CI: GitHub Actions on macOS, Windows, Ubuntu.

=====================================================================
PROVIDERS
=====================================================================
- Fully implemented: Anthropic, OpenAI, Google Gemini, Ollama (local), and a generic
  "OpenAI-compatible" provider (custom base URL + key — covers LM Studio, vLLM, OpenRouter, Groq...).
- "Coming soon" placeholders (registered, visible in UI as disabled with a "Coming soon" badge, calling
  them throws a typed ProviderNotAvailableError — never fake responses):
  Mistral, DeepSeek, xAI (Grok), Azure OpenAI, AWS Bedrock, Google Vertex AI, Cohere.
- Model lists come from each provider's real list-models API (Ollama: /api/tags). Use a curated static
  list only where no list endpoint exists, and document that in a code comment.

=====================================================================
PHASE 1 — MONOREPO FOUNDATION
=====================================================================
- pnpm workspace + Turborepo with all packages/apps above. Shared strict tsconfig, ESLint, Prettier,
  Vitest config, .editorconfig, .gitignore, .nvmrc.
- Root scripts: dev, build, typecheck, lint, test, test:live, format.
- packages/shared: zod schemas + types for Message, ContentPart (text, image, tool_call, tool_result),
  ToolDefinition, ToolCall, ToolResult, ProviderId, ModelInfo (id, contextWindow, supportsTools,
  supportsVision, supportsStreaming), Usage (input/output/cache tokens), Session, PermissionDecision.
- GitHub Actions CI: install, typecheck, lint, test on all three OSes.
- docs/ARCHITECTURE.md with a Mermaid diagram.
DoD: pnpm install && pnpm typecheck && pnpm lint && pnpm test all pass.

=====================================================================
PHASE 2 — PROVIDER LAYER (packages/providers)
=====================================================================
Interface:
  interface LLMProvider {
    id: ProviderId; displayName: string; status: 'available' | 'coming_soon';
    configSchema: ZodSchema;                                   // apiKey, baseUrl, ...
    listModels(config): Promise<ModelInfo[]>;
    validate(config): Promise<{ ok: boolean; error?: string }>; // real cheap API call
    stream(req: ChatRequest, signal: AbortSignal): AsyncIterable<StreamEvent>;
  }
  StreamEvent = text_delta | tool_call_start | tool_call_delta | tool_call_end | usage | done | error
Implement with official SDKs / HTTP APIs (no LangChain):
- Anthropic (@anthropic-ai/sdk): streaming, tool use, prompt caching on system prompt + tools.
- OpenAI (openai): streaming with tools.
- Google Gemini (@google/genai): streaming + function calling.
- Ollama: /api/chat streaming with tools, /api/tags, configurable base URL (default
  http://localhost:11434). For models without native tool support, a real text-based tool-call
  protocol (structured blocks parsed from output) with tests.
- OpenAI-compatible: OpenAI adapter with custom baseUrl.
- Placeholders as described above.
Also: normalize all differences into shared types; retry with exponential backoff on 429/5xx honoring
Retry-After; clear typed errors (invalid key, model not found, context too long, rate limited, offline);
token counting helper per provider.
DoD: unit tests pass; live tests stream text AND complete one real tool-call round trip for every
provider whose key / Ollama is available.

=====================================================================
PHASE 3 — AGENT ENGINE (packages/core)
=====================================================================
1. Agent loop: message -> model -> tool calls -> permission check -> execute -> results -> repeat until
   done or max turns. Typed streaming events to the UI. Cancellation mid-stream and mid-tool.
   Parallel tool calls supported.
2. Tools (zod schemas, real implementations, confined to the workspace root unless user allows):
   read_file (line ranges, binary detection, size limits), write_file, edit_file (exact unique string
   replace, returns unified diff), list_dir, glob, grep (ripgrep via @vscode/ripgrep), shell
   (zsh/bash on macOS/Linux, PowerShell on Windows; timeout, streamed output, background processes,
   kill), web_fetch (HTML -> markdown, size limit), todo_write (agent task list shown in UI).
3. Permissions: modes 'ask' (default), 'auto-edit' (files OK, ask for shell), 'full-auto'. Allow/deny
   rules with patterns (e.g. allow `npm test`, deny `rm -rf *`), persisted in .nexcode/settings.json.
   Dangerous-command detector. Allow once / always / deny.
4. Context: system prompt builder (OS, cwd, git status, date, NEXCODE.md), per-model token budget,
   automatic compaction (summarize older turns) near the limit, truncation of large tool outputs.
5. Sessions: JSONL in the user data dir; list, resume, rename, delete, export to markdown.
   Checkpoints: snapshot files before each edit; undo any turn with a real file restore.
6. MCP client (@modelcontextprotocol/sdk): stdio + streamable HTTP servers from settings; their tools go
   through the same permission system.
7. Settings: global (~/.nexcode/) and project (.nexcode/) merged, validated with zod.
DoD: tool tests on temp dirs pass; loop tests pass; live e2e per available provider — "create hello.txt
containing 'hi', then read it back" actually happens on disk.

=====================================================================
PHASE 4 — CLI (apps/cli)
=====================================================================
- `nexcode` opens an interactive Ink TUI in the current folder; `nexcode -p "task"` runs once
  non-interactively (exit code reflects success); `nexcode config ...` subcommands.
- Streaming markdown, syntax-highlighted diffs, tool-call display, permission prompts, usage counter,
  Esc to interrupt.
- Slash commands: /model /provider /login /clear /compact /resume /undo /permissions /mcp /help /exit.
- First-run wizard: pick a provider and enter a key (validated live, stored in keychain via
  @napi-rs/keyring) or auto-detect a running Ollama.
- Publishable to npm with a bin entry.
DoD: linked globally, runs a real non-interactive task that edits a file and runs a command.

=====================================================================
PHASE 5 — DESKTOP APP (apps/desktop)
=====================================================================
Engine runs in the Electron main/utility process; renderer uses a typed, contextIsolated IPC bridge
(no nodeIntegration, strict CSP).
- Onboarding: choose provider(s), enter + live-validate keys (Electron safeStorage / keychain),
  auto-detect Ollama and its local models, pick a project folder.
- Layout: sidebar (projects + sessions; search, rename, delete); chat (streaming markdown, code blocks
  with copy, collapsible tool calls, pasted images for vision models); right panel tabs: Diff (Monaco
  diff with per-file accept/revert), Files, Terminal (xterm.js + node-pty: agent output + user shell),
  Todos.
- Model/provider picker in the composer (placeholders disabled with "Coming soon"). Permission dialogs,
  permission-mode toggle, Stop button, per-turn undo.
- Settings: providers & keys, default model, theme (light/dark/system), permission rules, MCP servers
  (add/edit/test), shortcuts, data location, telemetry (off).
- Usage panel with real token counts from provider usage data.
- Multiple concurrent sessions across projects.
- Auto-update via electron-updater from GitHub Releases.
- electron-builder targets: macOS .dmg (arm64 + x64, notarization via env vars), Windows NSIS .exe,
  Linux .AppImage + .deb. Icons generated from the SVG logo.
- Error toasts, logs in user data dir, "Copy diagnostics".
DoD: dev mode runs; `dist` produces an installer for the current OS that installs and works end to end;
Playwright Electron e2e (configure provider, open temp project, send task, approve edit, verify file on
disk) passes.

=====================================================================
PHASE 6 — WEBSITE (apps/web)
=====================================================================
- Home: hero, real screenshots/recordings captured from the actual desktop app via Playwright (no fake
  mockups), features, supported providers (read from packages/providers; placeholders "Coming soon"),
  privacy (keys stay local, Ollama works offline), FAQ, CTA.
- Download: detect visitor OS/arch and highlight the right installer; list all builds. Versions, links
  and release notes come LIVE from the GitHub Releases API of NEXCODE_GITHUB_REPO (ISR, revalidate
  10 min), with a graceful "no releases yet" state. CLI install: npm i -g nexcode.
- Docs (MDX): install per OS (incl. macOS Gatekeeper / Windows SmartScreen), quickstart, provider setup
  (Anthropic, OpenAI, Gemini, Ollama, OpenAI-compatible), permissions, MCP, NEXCODE.md, CLI reference,
  troubleshooting; client-side search (Pagefind).
- Changelog (from Releases), Privacy Policy, Terms, 404.
- SEO metadata, OG images, sitemap, robots.txt; responsive; dark mode; accessible (axe passes);
  Lighthouse >= 95. Deployable to Vercel or Cloudflare Pages (document both).
DoD: build passes; Playwright passes (pages render, download page reads real releases, no broken links).

=====================================================================
PHASE 7 — RELEASE PIPELINE
=====================================================================
- GitHub Actions release workflow on tag v*: build desktop on all three OSes, sign + notarize when
  secrets exist (APPLE_ID, APPLE_TEAM_ID, APPLE_APP_SPECIFIC_PASSWORD, CSC_LINK, WIN_CSC_LINK...),
  upload installers + latest*.yml to the GitHub Release, publish CLI to npm (when NPM_TOKEN exists),
  trigger website revalidation.
- Changesets for versioning and changelog.
- docs/RELEASING.md: exact steps, required secrets, how to obtain Apple / Windows certificates.
DoD: workflow validated (actionlint) and a local unsigned production build of all targets possible on
this OS succeeds. Record in Blockers anything that needs my GitHub repo / secrets to verify.

=====================================================================
PHASE 8 — HARDENING & FINAL VERIFICATION
=====================================================================
- Security: path traversal, command injection, IPC surface, Electron CSP, key storage, pnpm audit.
  Write docs/SECURITY.md.
- Grep the repo for mock|dummy|fake|lorem|TODO|FIXME|placeholder|hardcoded keys; implement or remove
  each (provider "Coming soon" entries excepted).
- Performance: 500+ message sessions stay smooth; grep/glob fast on 100k-file repos.
- Accessibility pass (desktop + web); keyboard-only use works.
- Error states: offline, Ollama not running, invalid key, rate limit, model removed.
- README.md with real screenshots; final ARCHITECTURE.md and PROGRESS.md.
DoD: fresh clone -> pnpm install && pnpm build && pnpm test passes; installer works; a real coding task
completes with every available provider. Then give me the final report described in Step 0.

=====================================================================
LATER — ADDING A PROVIDER (for future requests)
=====================================================================
When I ask to add a provider: implement it like the existing adapters (real calls, streaming, tools,
listModels, validate, errors, retry, unit + live tests), flip its status to 'available', add a docs page
and update the website providers section, run all tests.

Begin now with Step 0.
