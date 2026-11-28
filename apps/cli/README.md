# nexcode

Nexcode is a multi-provider AI coding agent for your terminal. It reads and edits code, runs
commands and verifies its work — with Anthropic, OpenAI, Google Gemini, a local Ollama, or any
OpenAI-compatible server.

```bash
npm i -g nexcode
nexcode                # interactive TUI in the current folder (first run starts setup)
nexcode -p "add tests for utils.ts" --mode auto-edit   # one-shot, exit code reflects success
```

- API keys are stored only in your OS keychain (`nexcode login <provider>`).
- Permission modes: `ask` (default), `auto-edit`, `full-auto`; rules in `.nexcode/settings.json`.
- Project instructions are read from `NEXCODE.md` at the repository root.
- Slash commands: `/model /provider /login /clear /compact /resume /undo /permissions /mcp /help /exit`.

Requires Node.js 22.12 or newer.
