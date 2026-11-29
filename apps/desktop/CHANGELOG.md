# @nexcode/desktop

## 0.1.1

### Patch Changes

- macOS builds without a Developer ID certificate are now ad-hoc signed, so the downloaded app opens
  after approval in System Settings instead of being reported as "damaged". The release workflow no
  longer fails on macOS when signing secrets are not configured.

## 0.1.0

### Minor Changes

- First public release of Nexcode: multi-provider coding agent (Anthropic, OpenAI, Gemini, Ollama,
  OpenAI-compatible) with a terminal UI, a desktop app, permissions, per-turn undo, sessions and MCP.
