# CLI Provider Abstraction

Build steps 1-2 without the UI: one abstraction for CLI streaming and prompting, with Claude Code and Codex built on top of it. The code is in `bridge/`.

## Abstraction

- **Provider interface** (`provider.ts`) - what the UI depends on: `send(prompt, { cwd, sessionId?, signal? })` returns a stream of common events. Aborting the signal cancels the answer.
- **Common events** - `session.started`, `text.delta`, `message.done`, `error`.
- **CLI base class** (`cli-provider.ts`) - shared logic: spawn the process, send the prompt through stdin, split stdout into JSON lines, classify errors, kill on cancel. Subclasses fill in two hooks:
  - `buildArgs(sessionId)` - CLI flags
  - `parseLine(json)` - CLI event to common events
- **Chat sessions** (`chat-sessions.ts`) - one saved session and folder per user, chat and provider. Sessions are always resumed by exact ID, one answer at a time per chat.

The CLI is found on `PATH`, or through an explicit path. API keys are removed from its environment, so it always uses the person's plan.

## Implementations

**ClaudeProvider**
- `claude -p --output-format stream-json --include-partial-messages`, `--resume <session_id>`.
- Tools, MCP servers, skills, `CLAUDE.md` and user settings are off.
- Streams text as it is generated.

**CodexProvider**
- `codex exec --json`, `codex exec resume <thread_id>`.
- Read-only sandbox; shell, web search, plugins and user config are off.
- Streams whole messages. `codex app-server` would give real deltas, but would implement the interface directly, not the base class.

## Rule

The abstraction must not assume token deltas. A provider without them emits one `text.delta` with the whole message.

## Try it

Needs Node.js 22.18+ and a logged-in `claude` or `codex`.

```
cd bridge
npm install
npm test
npm run chat -- claude
npm run chat -- codex
```

The tests use a fake CLI that prints scripted JSON lines.
