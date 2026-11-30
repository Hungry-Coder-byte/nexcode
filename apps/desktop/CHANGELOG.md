# @nexcode/desktop

## 0.1.2

### Patch Changes

- Desktop: the sidebar can be collapsed (button or Cmd/Ctrl+B, remembered across restarts); the right-panel shortcut is now Cmd/Ctrl+Shift+B. The message box no longer shows a focus ring, code blocks follow the light/dark theme, and the composer toolbar fits narrow windows, with hover, spacing and scrollbar polish throughout.

  Windows: shell commands no longer stall for 20–30 s while PowerShell scans every module, and `pwsh` (PowerShell 7) is used when installed. Grep results use forward-slash paths on every platform, and a shell command now finishes when the shell exits even if a background process it started is still running.

## 0.1.1

### Patch Changes

- macOS builds without a Developer ID certificate are now ad-hoc signed, so the downloaded app opens
  after approval in System Settings instead of being reported as "damaged". The release workflow no
  longer fails on macOS when signing secrets are not configured.

## 0.1.0

### Minor Changes

- First public release of Nexcode: multi-provider coding agent (Anthropic, OpenAI, Gemini, Ollama,
  OpenAI-compatible) with a terminal UI, a desktop app, permissions, per-turn undo, sessions and MCP.
