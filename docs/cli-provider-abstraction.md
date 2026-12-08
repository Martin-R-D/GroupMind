# CLI Provider Abstraction

Build steps 1-2: one abstraction for CLI streaming and prompting, with Claude Code and Codex built on top of it. The code is in `bridge/`.

## Abstraction

- **Provider interface** (`provider.ts`) - what the UI depends on: `send(prompt, { cwd, sessionId?, signal? })` returns a stream of common events. Aborting the signal cancels the answer.
- **Common events** - `session.started`, `text.delta`, `limits`, `message.done`, `error`.
- **Limits** (`limits.ts`) - one form for plan limits: a window such as "5-hour" or "Weekly", the percent used and the reset time. Each provider translates its own data with `toLimitWindow`, so windows of the same length look the same for every AI.
- **CLI process** (`cli-process.ts`) - shared by both providers: start and kill the process, split stdout into JSON lines, classify errors.
- **CLI base class** (`cli-provider.ts`) - for CLIs that run once per message, with the prompt sent through stdin. Subclasses fill in two hooks:
  - `buildArgs(sessionId)` - CLI flags
  - `parseLine(json)` - CLI event to common events
- **Chat sessions** (`chat-sessions.ts`) - one saved session and folder per user, chat and provider. Sessions are always resumed by exact ID, one answer at a time per chat.

The CLI is found on `PATH`, or through an explicit path. API keys are removed from its environment, so it always uses the person's plan.

The desktop app in `app/` starts `main.ts` and talks to it in JSON lines, see `protocol.ts`.

## Implementations

**ClaudeProvider**
- `claude -p --output-format stream-json --include-partial-messages`, `--resume <session_id>`.
- Tools, MCP servers, skills, `CLAUDE.md` and user settings are off.
- Streams text as it is generated.
- `rate_limit_event` becomes `limits`.

**CodexProvider**
- `codex app-server`, one process per message, because `codex exec` only sends whole messages. Implements the interface directly and talks JSON-RPC through `json-rpc-client.ts`.
- `thread/start` or `thread/resume`, then `turn/start`; `item/agentMessage/delta` becomes `text.delta`, `turn/completed` becomes `message.done`, cancelling sends `turn/interrupt`.
- Uses the account's default model. File and terminal access, web search, plugins and the user's MCP servers are off, and approval requests are refused.
- Streams text as it is generated.
- `account/rateLimits/updated` becomes `limits`.
- `app-server` is marked experimental, so a Codex update can break it.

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

The tests use a fake Claude CLI and a fake Codex app-server.
