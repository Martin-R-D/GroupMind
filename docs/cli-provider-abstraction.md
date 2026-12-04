# CLI Provider Abstraction

Plan for build steps 1-2: one abstraction for CLI streaming and prompting, with Claude Code and Codex built on top of it.

## Abstraction

- **Provider interface** - what the UI depends on: `send(prompt, sessionId?)` returns a stream of common events, `cancel()` stops it.
- **Common events** - `session.started`, `text.delta`, `message.done`, `error`.
- **CLI base class** (template method) - shared logic: spawn the process, buffer stdout lines, parse JSON, handle stderr and exit code, kill on cancel. Subclasses fill in three hooks:
  - `buildArgs(prompt, sessionId)` - CLI flags
  - `parseLine(json)` - CLI event to common events
  - `buildPrompt(...)` - prompt format, identical for all providers

## Implementations

**ClaudeProvider (step 1)**
- `claude -p --output-format stream-json --verbose --include-partial-messages`, tools disabled, `--resume <session_id>`.
- `text_delta` becomes `text.delta`; `result` becomes `message.done`.
- Token-level streaming.

**CodexProvider (step 2)**
- `codex exec --json`, read-only sandbox, `codex exec resume <thread_id>`.
- `agent_message` item becomes a chunk; `turn.completed` becomes `message.done`.
- Chunk-level streaming (to verify against the installed CLI). `codex app-server` would give real deltas but would implement the interface directly, not the base class.

## Rule

The abstraction must not assume token deltas. A provider without them emits one `text.delta` with the whole message.

## Testing

A fake CLI that prints scripted JSON lines, to test the base class without the real CLIs.
