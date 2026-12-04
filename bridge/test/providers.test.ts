import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ChatSessions } from "../src/chat-sessions.ts";
import { ClaudeProvider } from "../src/claude-provider.ts";
import { SYSTEM_PROMPT } from "../src/cli-provider.ts";
import { CodexProvider } from "../src/codex-provider.ts";
import type { ProviderEvent } from "../src/provider.ts";

const dir = mkdtempSync(join(tmpdir(), "groupmind bridge-")); // the space is intentional
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

// The same kind of launcher npm creates: a .cmd shim on Windows, a shell script elsewhere
const fakeCli = join(import.meta.dirname, "fake-cli.mjs");
const windows = process.platform === "win32";
const command = join(dir, windows ? "fake.cmd" : "fake");
writeFileSync(
  command,
  windows
    ? `@"${process.execPath}" "${fakeCli}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${fakeCli}" "$@"\n`,
);
chmodSync(command, 0o755);

const claude = new ClaudeProvider(command);
const codex = new CodexProvider(command);

const claudeInit = (id: string) => ({ type: "system", subtype: "init", session_id: id });
const claudeText = (text: string) => ({
  type: "stream_event",
  event: { type: "content_block_delta", delta: { type: "text_delta", text } },
});
const claudeDone = {
  type: "result",
  is_error: false,
  usage: { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 },
};

async function collect(events: AsyncIterable<ProviderEvent>): Promise<ProviderEvent[]> {
  const result: ProviderEvent[] = [];
  for await (const event of events) result.push(event);
  return result;
}

const run = (provider: ClaudeProvider | CodexProvider, script: object, sessionId?: string) =>
  collect(provider.send(JSON.stringify(script), { cwd: dir, sessionId }));

test("claude streams text deltas and ignores unknown events", async () => {
  const lines = [claudeInit("s1"), { type: "brand_new" }, claudeText("Hel"), claudeText("lo"), claudeDone];
  assert.deepEqual(await run(claude, { lines }), [
    { type: "session.started", sessionId: "s1" },
    { type: "text.delta", text: "Hel" },
    { type: "text.delta", text: "lo" },
    { type: "message.done", fullText: "Hello", usage: { inputTokens: 17, outputTokens: 7 } },
  ]);
});

test("codex streams whole messages and ignores retries", async () => {
  const lines = [
    { type: "thread.started", thread_id: "t1" },
    { type: "error", message: "Reconnecting... 1/5" },
    { type: "item.completed", item: { type: "agent_message", text: "Hello" } },
    { type: "item.completed", item: { type: "agent_message", text: "Bye" } },
    { type: "turn.completed", usage: { input_tokens: 20, output_tokens: 3 } },
  ];
  assert.deepEqual(await run(codex, { lines }), [
    { type: "session.started", sessionId: "t1" },
    { type: "text.delta", text: "Hello" },
    { type: "text.delta", text: "\n\nBye" },
    { type: "message.done", fullText: "Hello\n\nBye", usage: { inputTokens: 20, outputTokens: 3 } },
  ]);
});

test("output split inside lines and characters is reassembled", async () => {
  const text = "Здравей 👋 next";
  const bytes = Buffer.from([claudeInit("s1"), claudeText(text), claudeDone].map((l) => JSON.stringify(l)).join("\n"));
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 37) chunks.push(bytes.subarray(i, i + 37).toString("base64"));
  const events = await run(claude, { chunks });
  assert.equal(events.at(-1)?.type, "message.done");
  assert.deepEqual(events[1], { type: "text.delta", text });
});

test("arguments reach the CLI intact through a launcher script", async () => {
  const claudeEvents = await run(claude, { lines: [claudeInit("s1"), claudeText("$ARGS"), claudeDone] }, "s1");
  const claudeArgs = JSON.parse((claudeEvents[1] as { text: string }).text);
  assert.equal(claudeArgs[claudeArgs.indexOf("--tools") + 1], "");
  assert.equal(claudeArgs[claudeArgs.indexOf("--system-prompt") + 1], SYSTEM_PROMPT);
  assert.deepEqual(claudeArgs.slice(-2), ["--resume", "s1"]);

  const lines = [
    { type: "item.completed", item: { type: "agent_message", text: "$ARGS" } },
    { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } },
  ];
  const codexArgs = JSON.parse(((await run(codex, { lines }, "t1"))[0] as { text: string }).text);
  assert.deepEqual(codexArgs.slice(0, 2), ["exec", "resume"]);
  assert.ok(codexArgs.includes(`developer_instructions=${SYSTEM_PROMPT}`));
  assert.deepEqual(codexArgs.slice(-2), ["t1", "-"]);
});

test("failures become typed errors", async () => {
  const claudeError = (result: string) => ({ lines: [{ type: "result", is_error: true, result }], exit: 1 });
  const codexError = (message: string) => ({ lines: [{ type: "turn.failed", error: { message } }], exit: 1 });
  const cases: [ClaudeProvider | CodexProvider, object, string][] = [
    [claude, claudeError("Not logged in · Please run /login"), "not_logged_in"],
    [claude, claudeError("You've hit your session limit · resets 3pm"), "limit_reached"],
    [claude, { lines: [{ type: "result", is_error: true, errors: ["No conversation found with session ID: x"] }] }, "session_lost"],
    [codex, codexError("unexpected status 401 Unauthorized: Missing bearer"), "not_logged_in"],
    [codex, codexError("You've hit your usage limit."), "limit_reached"],
    [codex, { stderr: "Error: thread/resume failed: no rollout found for thread id x", exit: 1 }, "session_lost"],
    [codex, { stderr: "boom", exit: 1 }, "failed"],
    [claude, {}, "failed"],
  ];
  for (const [provider, script, kind] of cases) {
    const events = await run(provider, script);
    assert.equal(events.length, 1);
    assert.equal((events[0] as { kind: string }).kind, kind, JSON.stringify(script));
  }
});

test("a missing CLI is reported as not installed", async () => {
  const events = await run(new ClaudeProvider("groupmind-no-such-cli"), {});
  assert.equal((events[0] as { kind: string }).kind, "not_installed");
});

test("an answer from a different session is rejected", async () => {
  const events = await run(claude, { lines: [claudeInit("other"), claudeText("wrong chat"), claudeDone] }, "s1");
  assert.deepEqual(events.map((e) => e.type === "error" && e.kind), ["session_lost"]);
});

test("cancelling kills the CLI and keeps the partial text", { timeout: 15_000 }, async () => {
  const controller = new AbortController();
  const events: ProviderEvent[] = [];
  const script = JSON.stringify({ lines: [claudeInit("s1"), claudeText("Hel")], hang: true });
  for await (const event of claude.send(script, { cwd: dir, signal: controller.signal })) {
    events.push(event);
    if (event.type === "text.delta") controller.abort();
  }
  assert.deepEqual(events.slice(1), [
    { type: "text.delta", text: "Hel" },
    { type: "error", kind: "cancelled", message: "Cancelled" },
  ]);
});

test("each chat, user and provider resumes only its own session", async () => {
  const dataDir = join(dir, "data");
  const answer = (id: string) => JSON.stringify({ lines: [claudeInit(id), claudeText("$ARGS"), claudeDone] });
  const resumed = async (sessions: ChatSessions, user: string, chat: string, id: string) => {
    const events = await collect(sessions.send(claude, user, chat, answer(id)));
    const args = JSON.parse((events[1] as { text: string }).text);
    return args.includes("--resume") ? args.at(-1) : undefined;
  };

  const first = new ChatSessions(dataDir);
  assert.equal(await resumed(first, "ivan", "a", "ivan-a"), undefined);
  assert.equal(await resumed(first, "ivan", "A", "ivan-A"), undefined);
  assert.equal(await resumed(first, "maria", "a", "maria-a"), undefined);

  const restarted = new ChatSessions(dataDir);
  assert.equal(await resumed(restarted, "ivan", "a", "ivan-a"), "ivan-a");
  assert.equal(await resumed(restarted, "ivan", "A", "ivan-A"), "ivan-A");
  assert.equal(await resumed(restarted, "maria", "a", "maria-a"), "maria-a");

  const lines = [{ type: "thread.started", thread_id: "t1" }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }];
  const codexEvents = await collect(restarted.send(codex, "ivan", "a", JSON.stringify({ lines })));
  assert.equal(codexEvents.at(-1)?.type, "message.done"); // would be session_lost if it resumed "ivan-a"
});

test("a lost session is reported once, then a new one starts", async () => {
  const sessions = new ChatSessions(join(dir, "lost"));
  const answer = (id: string) => JSON.stringify({ lines: [claudeInit(id), claudeDone] });
  const last = async (id: string) => (await collect(sessions.send(claude, "ivan", "a", answer(id)))).at(-1)!;
  assert.equal((await last("s1")).type, "message.done");
  assert.equal(((await last("s2")) as { kind: string }).kind, "session_lost");
  assert.equal((await last("s2")).type, "message.done");
});

test("a chat runs one answer at a time", async () => {
  const sessions = new ChatSessions(join(dir, "busy"));
  const script = JSON.stringify({ lines: [claudeInit("s1"), claudeDone] });
  const first = sessions.send(claude, "ivan", "a", script);
  await first.next();
  await assert.rejects(collect(sessions.send(claude, "ivan", "a", script)), /already waiting/);
  await collect(first);
  assert.equal((await collect(sessions.send(claude, "ivan", "a", script))).at(-1)?.type, "message.done");
});
