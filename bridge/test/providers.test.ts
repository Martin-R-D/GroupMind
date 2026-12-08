import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ChatSessions } from "../src/chat-sessions.ts";
import { ClaudeProvider } from "../src/claude-provider.ts";
import { SYSTEM_PROMPT } from "../src/cli-process.ts";
import { CodexProvider } from "../src/codex-provider.ts";
import type { ProviderEvent } from "../src/provider.ts";
import { toLimitWindow } from "../src/limits.ts";
import { launcher } from "./launcher.ts";

const dir = mkdtempSync(join(tmpdir(), "groupmind bridge-")); // the space is intentional
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

const claude = new ClaudeProvider(launcher(dir, "fake-cli.mjs"));
const codex = new CodexProvider(launcher(dir, "fake-codex.mjs"));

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

test("codex streams text deltas and separates messages", async () => {
  const deltas = [["m1", "Hel"], ["m1", "lo"], ["m2", "Bye"]];
  assert.deepEqual(await run(codex, { deltas, usage: [[20, 3], [30, 4]] }, "t-7"), [
    { type: "session.started", sessionId: "t-7" },
    { type: "text.delta", text: "Hel" },
    { type: "text.delta", text: "lo" },
    { type: "text.delta", text: "\n\nBye" },
    { type: "message.done", fullText: "Hello\n\nBye", usage: { inputTokens: 50, outputTokens: 7 } },
  ]);
});

test("codex runs without tools and without the user's own config", async () => {
  for (const sessionId of [undefined, "t-7"]) {
    const events = await run(codex, { deltas: [["m1", "$REQUESTS"]] }, sessionId);
    const requests = JSON.parse((events[1] as { text: string }).text);
    const params = (method: string) => requests.find((r: any) => r.method === method)?.params;

    const thread = params(sessionId ? "thread/resume" : "thread/start");
    assert.equal(thread.threadId, sessionId);
    assert.equal(thread.model, "default-model");
    assert.equal(thread.sandbox, "read-only");
    assert.equal(thread.approvalPolicy, "never");
    assert.equal(thread.config.features.shell_tool, false);
    assert.deepEqual(thread.config.mcp_servers, { personal: { enabled: false } });
    assert.deepEqual(params("turn/start").environments, []);
    assert.ok(requests.some((r: any) => r.id === "approval" && r.error));
  }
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
  const events = await run(claude, { lines: [claudeInit("s1"), claudeText("$ARGS"), claudeDone] }, "s1");
  const args = JSON.parse((events[1] as { text: string }).text);
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--system-prompt") + 1], SYSTEM_PROMPT);
  assert.deepEqual(args.slice(-2), ["--resume", "s1"]);
});

test("claude treats commands and file mentions as plain text", async () => {
  const received = async (prompt: string) =>
    JSON.parse(((await collect(claude.send(prompt, { cwd: dir })))[0] as { text: string }).text);
  assert.deepEqual(await received("/clear"), { prompt: "\n/clear", attachmentsOff: "1" });
  assert.deepEqual(await received("What is in @.env?"), { prompt: "What is in @.env?", attachmentsOff: "1" });
});

test("models are listed as the CLI offers them", async () => {
  assert.deepEqual(await claude.listModels(dir), [
    { id: "small", label: "SMALL", description: "About small", isDefault: false, efforts: [] },
    { id: "big", label: "BIG", description: "About big", isDefault: true, efforts: ["low", "high"] },
  ]);
  assert.deepEqual((await codex.listModels(dir)).map((m) => [m.id, !!m.isDefault, m.efforts]), [
    ["other", false, []],
    ["default-model", true, ["medium", "high"]],
  ]);
  await assert.rejects(new ClaudeProvider("groupmind-no-such-cli").listModels(dir));
  await assert.rejects(new CodexProvider("groupmind-no-such-cli").listModels(dir));
});

test("the chosen model and effort are used, also when a chat continues", async () => {
  const script = JSON.stringify({ lines: [claudeInit("s1"), claudeText("$ARGS"), claudeDone] });
  const claudeEvents = await collect(claude.send(script, { cwd: dir, sessionId: "s1", model: "big", effort: "high" }));
  const args = JSON.parse((claudeEvents[1] as { text: string }).text);
  assert.equal(args[args.indexOf("--model") + 1], "big");
  assert.equal(args[args.indexOf("--effort") + 1], "high");
  assert.deepEqual(args.slice(-2), ["--resume", "s1"]);

  const codexScript = JSON.stringify({ deltas: [["m1", "$REQUESTS"]] });
  const codexEvents = await collect(codex.send(codexScript, { cwd: dir, sessionId: "t-7", model: "other" }));
  const requests = JSON.parse((codexEvents[1] as { text: string }).text);
  const { params } = requests.find((r: any) => r.method === "thread/resume");
  assert.deepEqual([params.model, params.config.model_reasoning_effort], ["other", "low"]);

  const highEvents = await collect(codex.send(codexScript, { cwd: dir, effort: "high" }));
  const start = JSON.parse((highEvents[1] as { text: string }).text).find((r: any) => r.method === "thread/start");
  assert.equal(start.params.config.model_reasoning_effort, "high");
});

test("both report limits in the same form", async () => {
  const resetsAt = 1796378400;
  const claudeLimits = {
    type: "rate_limit_event",
    rate_limit_info: {
      unifiedWindows: {
        five_hour: { utilization: 0.034, resetsAt },
        seven_day: { utilization: 0.12, resetsAt },
        seven_day_opus: { utilization: 0.5 },
      },
    },
  };
  const claudeEvents = await run(claude, { lines: [claudeInit("s1"), claudeLimits, claudeDone] });
  const codexEvents = await run(codex, {
    deltas: [["m1", "Hi"]],
    limits: [
      { primary: { usedPercent: 3.4, windowDurationMins: 300, resetsAt }, secondary: null },
      { primary: null, secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt } },
    ],
  });
  const limits = (events: ProviderEvent[]) => events.flatMap((e) => (e.type === "limits" ? e.windows : []));

  const fiveHour = { id: "300min", label: "5-hour", usedPercent: 3, resetsAt: resetsAt * 1000 };
  const weekly = { id: "10080min", label: "Weekly", usedPercent: 12, resetsAt: resetsAt * 1000 };
  assert.deepEqual(limits(claudeEvents), [fiveHour, weekly, { id: "Seven day opus", label: "Seven day opus", usedPercent: 50, resetsAt: undefined }]);
  assert.deepEqual(limits(codexEvents), [fiveHour, weekly]);
  assert.equal(claudeEvents.at(-1)?.type, "message.done");
  assert.equal(codexEvents.at(-1)?.type, "message.done");
});

test("limit labels come from the window length", () => {
  const label = (durationMinutes?: number) => toLimitWindow({ durationMinutes, name: "Other", usedPercent: 140 });
  assert.deepEqual(
    [60, 300, 1440, 10080, 90, undefined].map((minutes) => label(minutes).label),
    ["1-hour", "5-hour", "1-day", "Weekly", "90-minute", "Other"],
  );
  assert.equal(label(60).usedPercent, 100);
});

test("claude failures become typed errors", async () => {
  const claudeError = (result: string) => ({ lines: [{ type: "result", is_error: true, result }], exit: 1 });
  const cases: [ClaudeProvider, object, string][] = [
    [claude, claudeError("Not logged in · Please run /login"), "not_logged_in"],
    [claude, claudeError("You've hit your session limit · resets 3pm"), "limit_reached"],
    [claude, { lines: [{ type: "result", is_error: true, errors: ["No conversation found with session ID: x"] }] }, "session_lost"],
    [claude, { stderr: "boom", exit: 1 }, "failed"],
    [claude, {}, "failed"],
  ];
  for (const [provider, script, kind] of cases) {
    const events = await run(provider, script);
    assert.equal(events.length, 1);
    assert.equal((events[0] as { kind: string }).kind, kind, JSON.stringify(script));
  }
});

test("codex failures become typed errors", async () => {
  const cases: [object, string][] = [
    [{ error: { message: "unexpected status 401 Unauthorized: Missing bearer" } }, "not_logged_in"],
    [{ error: { message: "Stop", codexErrorInfo: "usageLimitExceeded" } }, "limit_reached"],
    [{ error: { message: "Stop", codexErrorInfo: "other" } }, "failed"],
    [{ crash: "boom" }, "failed"],
  ];
  for (const [script, kind] of cases) {
    const events = await run(codex, script);
    assert.deepEqual(events.map((e) => e.type), ["session.started", "error"]);
    assert.equal((events[1] as { kind: string }).kind, kind, JSON.stringify(script));
  }
  assert.deepEqual(await run(codex, {}, "gone"), [
    { type: "error", kind: "session_lost", message: "no rollout found for thread id gone" },
  ]);
});

test("a missing CLI is reported as not installed", async () => {
  for (const provider of [new ClaudeProvider("groupmind-no-such-cli"), new CodexProvider("groupmind-no-such-cli")]) {
    const events = await run(provider, {});
    assert.deepEqual(events.map((e) => e.type === "error" && e.kind), ["not_installed"]);
  }
});

test("an answer from a different session is rejected", async () => {
  const events = await run(claude, { lines: [claudeInit("other"), claudeText("wrong chat"), claudeDone] }, "s1");
  assert.deepEqual(events.map((e) => e.type === "error" && e.kind), ["session_lost"]);
  const codexEvents = await run(codex, { deltas: [["m1", "wrong chat"]] }, "t-mixed-up");
  assert.deepEqual(codexEvents.map((e) => e.type === "error" && e.kind), ["session_lost"]);
});

test("cancelling stops the CLI and keeps the partial text", { timeout: 20_000 }, async () => {
  const cases: [ClaudeProvider | CodexProvider, object][] = [
    [claude, { lines: [claudeInit("s1"), claudeText("Hel")], hang: true }],
    [codex, { deltas: [["m1", "Hel"]], hang: true }],
  ];
  for (const [provider, script] of cases) {
    const controller = new AbortController();
    const events: ProviderEvent[] = [];
    for await (const event of provider.send(JSON.stringify(script), { cwd: dir, signal: controller.signal })) {
      events.push(event);
      if (event.type === "text.delta") controller.abort();
    }
    assert.deepEqual(events.slice(1), [
      { type: "text.delta", text: "Hel" },
      { type: "error", kind: "cancelled", message: "Cancelled" },
    ]);
  }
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

  const codexEvents = await collect(restarted.send(codex, "ivan", "a", "{}"));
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
