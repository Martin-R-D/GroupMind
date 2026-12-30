# CLI Providers: Design and Walkthrough

How GroupMind talks to Claude Code and Codex. Covers the whole `feat/cli-providers` branch: the provider abstraction, both CLI adapters, sessions, the bridge process and the app protocol. The code is in `bridge/src/`.

Companion to `cli-provider-abstraction.md` (short reference). This document explains the decisions and the order to read the code in.

## 1. Requirements

**Functional**
- A person chats with their own Claude or ChatGPT plan, from one desktop app.
- The answer streams in as it is generated and can be cancelled.
- A chat continues across messages and app restarts (same AI session).
- The person can pick a model and effort, and sees plan limits (for example 5-hour and weekly usage).
- Both AIs look identical to the UI.

**Non-functional**
- Uses the person's plan, never an API key (no per-token cost for GroupMind).
- Plain chat only: the AI must not read files, run commands or use the person's MCP servers.
- A CLI update, a missing CLI or a logout must produce a clear error, not a hang.
- Testable without a real account.

**Constraints**
- The only supported way to use a plan is the vendor's own CLI (`claude`, `codex`), so we drive those processes.
- Small team, so the code stays small (about 970 lines in `bridge/src/`).
- Windows is a main target (affects process killing and `.cmd` shims).

## 2. High-level design

```text
 Desktop app (Tauri + React)
        |  JSON lines over stdin/stdout        <- protocol.ts
        v
 Bridge process (Node, main.ts)
        |
        |  ChatSessions  (one session + folder per user/chat/provider)
        v
 Provider interface  <- provider.ts  ("port")
   |                         |
   v                         v
 ClaudeProvider          CodexProvider           ("adapters")
 (extends CliProvider)   (own implementation)
   |                         |
   | claude -p               | codex app-server
   | stream-json             | JSON-RPC
   v                         v
 CliProcess  (spawn, kill, stdout as JSON lines, error classification)
```

Data flow for one message:

1. App sends `{type:"send", requestId, chatId, provider, prompt, settings}`.
2. `main.ts` calls `ChatSessions.send(...)`.
3. `ChatSessions` finds the chat folder, reads the saved session ID and calls `provider.send(...)`.
4. The provider starts the CLI, translates its output into common events and yields them.
5. Each event goes back to the app as `{type:"event", requestId, event}`.
6. On `message.done` the session ID is saved, so the next message resumes it.

## 3. Architecture pattern: ports and adapters

This is Hexagonal Architecture (see the `architecture-patterns` skill).

| Pattern term | In this code |
|---|---|
| Port | `Provider` interface in `provider.ts` |
| Adapters | `ClaudeProvider`, `CodexProvider` |
| Core / use case | `ChatSessions` (session rules), `main.ts` (routing) |
| Outer ring (drivers) | the CLIs, the file system, the desktop app |
| Anti-corruption layer | `parseLine`, `toLimitWindow`, `errorEvent`: vendor formats become our events |
| Test adapters | `test/fake-cli.mjs`, `test/fake-codex.mjs` |

The rule: everything above the port (`ChatSessions`, `main.ts`, the app) knows only `Provider`, `ProviderEvent`, `ModelOption` and `SendOptions`. It never sees a Claude or Codex format. A third AI is one new adapter.

## 4. The port: `provider.ts`

```text
interface Provider {
  name
  send(prompt, { cwd, sessionId?, signal?, model?, effort? }) -> stream of ProviderEvent
  listModels(cwd) -> ModelOption[]
}
```

Common events:

| Event | Meaning |
|---|---|
| `session.started` | the CLI's session ID (used for resume) |
| `text.delta` | a piece of the answer |
| `limits` | plan usage windows (may contain only the changed ones) |
| `message.done` | final text and token usage |
| `error` | `kind` is one of `not_installed`, `not_logged_in`, `limit_reached`, `session_lost`, `cancelled`, `failed` |

Contract: every `send` ends with exactly one `message.done` or `error`. The UI can rely on this to always leave the "streaming" state.

Decisions:
- **Async generator** for the stream. Natural back-pressure, easy to cancel, easy to test by collecting events.
- **Error kinds, not raw messages.** The UI shows a useful action ("log in", "wait for reset") from the kind. The message is kept for details.
- **No token-delta assumption.** A provider that cannot stream emits one `text.delta` with the whole answer.
- **`signal` (AbortSignal) for cancel.** Standard, works through `for await`.

## 5. Shared pieces

### `cli-process.ts` (CliProcess)
Wraps one running CLI.
- Starts the process with `cross-spawn` (handles Windows `.cmd` shims).
- **Removes API key variables** (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, ...) from the environment. With them set, the CLIs would bill an API account instead of the person's plan.
- Keeps the last 4000 characters of stderr for error messages.
- `lines()` reads stdout as JSON lines.
- `kill()` uses `taskkill /T /F` on Windows because the shim leaves child processes behind.
- `exitError()` explains why there was no answer (`ENOENT` becomes `not_installed`).
- `classifyError()` maps message text to an error kind with regexes ("not logged in", "usage limit", "no conversation found").
- `SYSTEM_PROMPT`: tells the AI it is in a group chat with no tools.

### `json-lines.ts`
Splits a stream on `\n` and parses each line. It does **not** use `readline`, which also splits on U+2028/U+2029, valid inside JSON strings. Non-JSON lines (CLI warnings) and truncated lines (killed process) are skipped.

### `limits.ts`
One shape for plan limits: `{id, label, usedPercent, resetsAt}`. `toLimitWindow` builds the label from the window length ("5-hour", "Weekly"), so the same window looks the same for Claude and Codex. The stable `id` lets an update replace only the windows it contains.

## 6. Claude adapter

`ClaudeProvider extends CliProvider` (`cli-provider.ts`).

**The base class** runs the same loop for any "one process per message" CLI: start the process, write the prompt to stdin, close stdin, read JSON lines, translate each through `parseLine`, yield common events, then clean up. It also:
- checks the resumed session ID matches (`WRONG_SESSION` otherwise),
- turns a kill into `CANCELLED` if the signal was aborted,
- guarantees the final `message.done` or `error`.

**The subclass fills two hooks:**
- `buildArgs(settings, sessionId)`: the flags.
- `parseLine(json)`: one CLI line to zero or more `CliEvent`s.

**How Claude is run:**

```text
claude -p --output-format stream-json --verbose
       --include-partial-messages          (token streaming)
       --tools "" --strict-mcp-config --disable-slash-commands
       --setting-sources ""                (plain chat, nothing from user config)
       --system-prompt <SYSTEM_PROMPT>
       [--model X] [--effort Y] [--resume <session_id>]
```

**Line translation (`parseLine`):**

| Claude line | Becomes |
|---|---|
| `system` / `init` | session ID |
| `stream_event` with `text_delta` | `text.delta` |
| `rate_limit_event` | `limits` (utilization 0-1 becomes percent) |
| `result` (ok) | done, with usage (input + cache tokens) |
| `result` (is_error) | error |
| anything else | ignored |

**Hardening, each for a specific leak:**
- `CLAUDE_CODE_DISABLE_ATTACHMENTS=1`: otherwise `@path` in a message reads a local file even with tools off.
- `formatPrompt`: a leading `/` is prefixed with a newline, otherwise it runs as a command.
- `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`: no memory read or written.

**`listModels`** sends an `initialize` control request in stream-json input mode and reads the model list from the reply. It uses no tokens. The special "default" entry is merged into the model it points to.

## 7. Codex adapter

`CodexProvider` implements `Provider` directly. It does not use `CliProvider`, because the protocol is different.

**Why `codex app-server` and not `codex exec`:** `exec` only returns whole messages. `app-server` is a JSON-RPC server that streams deltas. Cost: it is marked experimental, so a Codex update can break it. One process per message, to keep the lifecycle the same as Claude.

**`json-rpc-client.ts`** (JsonRpcClient) sits on a `CliProcess`:
- `request(method, params)` returns a promise matched by `id`.
- `notify(method)` sends a notification.
- Messages from the server without an `id` go to `notifications` (a stream).
- **Server requests are always refused** (error -32601). These are things like "approve this command". We never allow them.
- When the process ends, all pending requests reject with `ConnectionClosedError`.

**Flow of `send`:**

```text
initialize + initialized
  -> model/list + config/read      (choose model, find user MCP servers)
  -> thread/start  or  thread/resume (threadId = saved session)
  -> yield session.started
  -> turn/start  (environments: [] = no files, no terminal)
  -> read notifications:
       item/agentMessage/delta        -> text.delta
       account/rateLimits/updated     -> limits
       thread/tokenUsage/updated      -> usage
       turn/completed                 -> done
```

**Plain-chat lockdown** (`chatSettings`): Codex has no single "no tools" flag, so we set several things:
- sandbox `read-only`, approval policy `never`,
- `web_search` disabled, `project_doc_max_bytes: 0`,
- a list of features turned off (`shell_tool`, `plugins`, `computer_use`, ...), unknown names are ignored by other versions,
- every MCP server from the user's config turned off one by one,
- `developerInstructions` is our `SYSTEM_PROMPT`.

**Cancel:** if a turn is running, send `turn/interrupt` and kill after 3 seconds as a fallback. If the turn has not started, kill at once.

**Clean exit:** after `turn/completed`, close stdin first so Codex can save the session, then kill after 3 seconds if it has not exited.

**Details:**
- One answer can contain several messages. They are joined with a blank line.
- Token usage is summed from `thread/tokenUsage/updated`.
- Limit windows: `primary` and `secondary`, labelled from their length in minutes.
- Codex error info (`usageLimitExceeded`, `unauthorized`) maps to our error kinds.

## 8. Claude and Codex side by side

| | Claude | Codex |
|---|---|---|
| Process | `claude -p` | `codex app-server` |
| Protocol | stream-json lines | JSON-RPC over lines |
| Prompt in | stdin | `turn/start` request |
| Resume | `--resume <id>` | `thread/resume` |
| Streaming | `--include-partial-messages` | `item/agentMessage/delta` |
| No tools | flags + env vars | settings, disabled features, MCP off, `environments: []` |
| Limits | `rate_limit_event` | `account/rateLimits/updated` |
| Cancel | kill process | `turn/interrupt`, then kill |
| Code | `CliProvider` subclass (hooks) | direct `Provider` implementation |

## 9. Sessions and storage

`chat-folder.ts`: folder = `sha256(JSON([userId, chatId]))`. Hashing makes any ID a safe folder name, also on case-insensitive file systems. Each chat folder is also the **working directory of the CLI**, so a chat is isolated.

`chat-sessions.ts` (ChatSessions):
- One saved session per (user, chat, provider): file `<provider>.session` in the chat folder.
- Always resumes by **exact ID**, never "most recent" (which could pick another chat).
- **One answer at a time per chat.** A second message while one is running throws.
- Saves the session ID only after `message.done`, because a failed first turn may not be resumable.
- On `session_lost`, deletes the file. The error is shown and the next message starts a new session.

`chat-history.ts`: `chat.json` per chat folder (list, save, delete). Saved through a temp file and `rename`, so a crash cannot leave a half-written chat. A damaged chat is skipped, the others still load.

## 10. App protocol and the bridge

`protocol.ts` defines the JSON lines between app and bridge.

Commands (app to bridge): `listChats`, `saveChat`, `deleteChat`, `listModels`, `send`, `cancel`.
Messages (bridge to app): `chats`, `models`, `event`, `failure`.

`main.ts`:
- Started by the app as `node main.ts <dataDir>`. Exits when the app closes stdin.
- Builds both providers. Paths can be overridden with `GROUPMIND_CLAUDE_PATH` and `GROUPMIND_CODEX_PATH`.
- `send` does not block the command loop: it starts the answer and stores its `AbortController` in `running`, keyed by `requestId`. `cancel` aborts that controller.
- `deleteChat` first stops that chat's running answers, then deletes the folder.
- `listModels` runs in the background, because it takes about a second.
- `USER_ID = "local"` until there are accounts.

`chat.ts` is a terminal chat for trying a provider without the app: `npm run chat -- claude`.

## 11. Error handling

| Situation | Result |
|---|---|
| CLI not installed | `not_installed` (`ENOENT`) |
| Logged out | `not_logged_in` (regex on text, or Codex `unauthorized`) |
| Plan limit hit | `limit_reached` |
| Session deleted on the CLI side | `session_lost`, file removed, next message starts fresh |
| CLI opened a different session | `session_lost` (`WRONG_SESSION`) |
| User cancels | `cancelled` |
| Process crash, bad output | `failed` with the last stderr |

There is no automatic retry. The person sees the error and sends the message again.

## 12. Testing

`test/providers.test.ts` and `test/main.test.ts` run the real providers against `fake-cli.mjs` (a fake Claude) and `fake-codex.mjs` (a fake app-server). No account, no network, no tokens. This is the "in-memory adapter" idea from the architecture skill, applied at the process level. Run with `npm test` in `bridge/`.

## 13. Decision log

| # | Decision | Why | Trade-off |
|---|---|---|---|
| 1 | Drive the vendor CLIs, not their APIs | Uses the person's plan, no cost for GroupMind | Depends on CLI flags and output formats that can change |
| 2 | One `Provider` interface | UI and sessions are AI-independent | The interface is the lowest common denominator |
| 3 | Async generator of common events | Streaming, cancel and tests are simple | Needs the "exactly one final event" rule |
| 4 | Template-method base class for Claude | Process loop written once, subclass is two hooks | A second CLI of the same kind is cheap, but Codex did not fit |
| 5 | Codex through `app-server`, not `exec` | Real streaming | Experimental, may break on update |
| 6 | One process per message | Simple lifecycle, no idle processes, easy cancel | Start-up cost per message (about a second) |
| 7 | Strip API key variables | Prevent silent API billing | A user who wants an API key cannot use it here |
| 8 | Plain chat only (no tools, MCP, files) | Safe in a shared group chat | Less capable than the CLI used directly |
| 9 | Refuse all Codex approval requests | No command can ever run | Features needing approval do not work |
| 10 | Resume by exact session ID | Never mix up chats | Needs a saved file per provider and chat |
| 11 | Save session ID only after `message.done` | A failed first turn may not be resumable | A crash mid-answer loses that turn's session |
| 12 | One running answer per chat | Prevents two writers on one session | A second message must wait |
| 13 | Hash IDs for folder names | Safe on every file system | Folders are not human-readable |
| 14 | Atomic save via temp file and rename | No half-written chat | One extra file operation |
| 15 | Normalize limits into windows | Same UI for both AIs | Labels for unknown window lengths are generic |
| 16 | Bridge as a separate Node process, JSON lines | Simple, language-neutral, easy to test | App and bridge must agree on `protocol.ts` |
| 17 | Fake CLIs for tests | Fast, no account | Fakes can drift from the real CLIs |

## 14. Risks and what to revisit

- **CLI format changes.** All vendor knowledge is in `parseLine`, `buildArgs` and the Codex method names. Update there only. A real-CLI smoke test would catch drift earlier than the fakes.
- **`app-server` is experimental.** If it breaks, the fallback is `codex exec` with whole messages (allowed by the "no token deltas" rule).
- **Process per message.** If start-up cost matters, keep one process per chat and reuse it. This needs idle timeouts and crash recovery.
- **No retry or backoff.** Add if transient failures show up.
- **Single local user.** `USER_ID = "local"`. With accounts and the sync server (see `adr_001.md`), the queue and ordering move to the server, and the bridge stays the local runner of the sender's AI.
- **Limits** are only displayed. Nothing blocks a send when a limit is near.

## 15. Reading order for the code

1. `provider.ts` - the contract. Everything else implements or uses it.
2. `limits.ts`, `json-lines.ts` - small helpers.
3. `cli-process.ts` - process, environment, errors.
4. `cli-provider.ts` - the shared loop.
5. `claude-provider.ts` - the two hooks, model list, hardening.
6. `json-rpc-client.ts`, then `codex-provider.ts` - the second adapter.
7. `chat-folder.ts`, `chat-sessions.ts`, `chat-history.ts` - sessions and storage.
8. `protocol.ts`, `main.ts` - the app boundary.
9. `chat.ts` and `test/` - how it is tried and tested.

## 16. How to explain it in one minute

"The app needs to chat with Claude and ChatGPT using the person's own plan, so we run their official CLIs. A `Provider` interface hides the differences: it takes a prompt and returns a stream of common events (text, limits, done, error). Claude is a thin subclass that sets the flags and translates its JSON lines. Codex uses its app-server over JSON-RPC, because that is the only mode that streams. Both are locked down to plain chat. A session layer saves one session ID per chat and provider and resumes it by exact ID. A small Node bridge connects the app to all of this over JSON lines. Tests use fake CLIs, so no account is needed."
