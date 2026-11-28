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

- Every package exports `src/index.ts` under the custom `source` export condition (used by
  TypeScript via `customConditions`, by Vitest, and by dev tooling) and `dist/index.js` as the
  default runtime entry built with tsup.
- `turbo run typecheck|lint|test|build` fans out across the workspace; `test:live` runs the live
  provider integration suites (`*.live.test.ts`) which skip cleanly when no key / Ollama is present.
