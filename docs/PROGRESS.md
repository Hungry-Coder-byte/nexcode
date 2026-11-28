# Nexcode — Build Progress

See [PLAN.md](./PLAN.md) for the full specification.

## Checklist

- [x] Phase 1 — Monorepo foundation
- [ ] Phase 2 — Provider layer (packages/providers)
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

## Current phase

Phase 2 — Provider layer

## Blockers

_None yet._

## Notes

- Environment at start: macOS (Darwin 25.6, arm64), Node v22.17.1, pnpm 11.1.3.
- A local Ollama is running at http://localhost:11434 (tool-capable models available, e.g. `mistral:7b`).
