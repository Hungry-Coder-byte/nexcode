# Nexcode — Build Progress

See [PLAN.md](./PLAN.md) for the full specification.

## Checklist

- [x] Phase 1 — Monorepo foundation
- [x] Phase 2 — Provider layer (packages/providers)
- [ ] Phase 3 — Agent engine (packages/core)
- [ ] Phase 4 — CLI (apps/cli)
- [ ] Phase 5 — Desktop app (apps/desktop)
- [ ] Phase 6 — Website (apps/web)
- [ ] Phase 7 — Release pipeline
- [ ] Phase 8 — Hardening & final verification

## Phase 1 — Monorepo foundation ✅

Plan: pnpm workspace (`packages/*`, `apps/*`) + Turborepo; shared strict `tsconfig.base.json`
(NodeNext, `noUncheckedIndexedAccess`, custom `source` export condition); ESLint 9 flat config with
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

## Current phase

Phase 3 — Agent engine

## Blockers

- **Provider API keys missing** — `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` are not
  set in this environment, so those live suites (`pnpm test:live`) are skipped. To verify, export the
  key(s) and run `pnpm test:live`. Everything else is built and unit-tested.

## Notes

- Environment at start: macOS (Darwin 25.6, arm64), Node v22.17.1, pnpm 11.1.3.
- A local Ollama is running at http://localhost:11434 (tool-capable models available, e.g. `mistral:7b`).
