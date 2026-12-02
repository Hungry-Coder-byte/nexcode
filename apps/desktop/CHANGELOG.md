# @nexcode/desktop

## 0.3.0

### Minor Changes

- 2c58ade: Preview the web pages, images and documents a response produced, right in the chat.

## 0.2.0

### Minor Changes

- Nexcode 0.2.0 adds twelve features to the desktop app and CLI:

  - **@-mentions**: type `@path` to attach a file's contents or a folder's listing; the desktop app has a file picker.
  - **Plan mode**: a read-only mode where the agent investigates and proposes a plan; implement it with one click.
  - **Cost per session**: estimated cost next to the send button, per response and across sessions in Usage, `/cost` in the CLI; prices can be overridden in settings.
  - **Commit from Nexcode**: a Commit button in the Diff panel (and `/commit`) commits only the files the session changed, with a drafted message and an optional new branch.
  - **AGENTS.md**: project instructions are read from `AGENTS.md` as well as `NEXCODE.md`.
  - **Checks after edits**: the project's type checker and linters run on edited files and problems go back to the agent.
  - **Sub-agents**: the agent can delegate research or focused changes to sub-agents with their own context.
  - **Worktrees**: start a session in its own git worktree and branch, then merge it back.
  - **Code map**: a ranked outline of the codebase helps the agent find its way in large projects.
  - **Hooks**: run your own commands before or after tools, when you send a message and when the agent finishes.
  - **Custom slash commands**: Markdown prompts in `.nexcode/commands/` become `/commands`.
  - **Browser tool**: the agent can open your dev server in a headless Chrome/Edge, click around and see console errors.

## 0.1.6

### Patch Changes

- Maintenance release with no functional changes, published to confirm that 0.1.5 offers and installs updates from inside the app.

## 0.1.5

### Patch Changes

- Desktop (macOS): far fewer keychain password prompts. Each API key is read from the keychain at most once per run instead of on every chat and model list, and the app keeps the same identity across updates, so choosing "Always Allow" once keeps working after future updates.

## 0.1.4

### Patch Changes

- Desktop: updates now ask first. When a new version is out, a "Nexcode x.y.z is available" notice offers Update or Later; nothing downloads until you choose Update, and Nexcode then restarts into the new version. The same button is in Settings → About & updates.

## 0.1.3

### Patch Changes

- Desktop: updates now install automatically on macOS. New versions download in the background and a "Nexcode x.y.z is ready" notice offers Restart; otherwise the update installs the next time you quit. The app checks for updates at launch and every 4 hours. This is the last version you need to install by hand on a Mac.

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
