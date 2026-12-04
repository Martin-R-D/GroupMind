import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readJsonLines } from "../src/json-lines.ts";
import type { BridgeCommand, Chat } from "../src/protocol.ts";
import { launcher } from "./launcher.ts";

const dir = mkdtempSync(join(tmpdir(), "groupmind main-"));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
const env = { ...process.env, GROUPMIND_CLAUDE_PATH: launcher(dir, "fake-cli.mjs"), GROUPMIND_CODEX_PATH: "groupmind-no-such-cli" };

function startBridge(dataDir: string) {
  const child = spawn(process.execPath, [join(import.meta.dirname, "../src/main.ts"), dataDir], {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const messages = readJsonLines(child.stdout);
  return {
    child,
    post: (command: BridgeCommand) => child.stdin.write(JSON.stringify(command) + "\n"),
    next: async () => (await messages.next()).value,
    close: async () => {
      const exit = once(child, "exit");
      child.stdin.end();
      assert.deepEqual(await exit, [0, null]);
    },
  };
}

const init = { type: "system", subtype: "init", session_id: "s1" };
const text = { type: "stream_event", event: { delta: { type: "text_delta", text: "Hi" } } };
const result = { type: "result", is_error: false, usage: { input_tokens: 1, output_tokens: 1 } };
const send = (requestId: string, chatId: string, script: object): BridgeCommand => ({
  type: "send", requestId, chatId, provider: "claude", prompt: JSON.stringify(script), settings: {},
});

test("streams answers and cancels only the requested one", { timeout: 20_000 }, async () => {
  const bridge = startBridge(join(dir, "stream"));
  bridge.post(send("slow", "a", { lines: [init, text], hang: true }));
  assert.equal((await bridge.next()).event.type, "session.started");
  assert.deepEqual(await bridge.next(), { type: "event", requestId: "slow", event: { type: "text.delta", text: "Hi" } });

  bridge.post(send("fast", "b", { lines: [init, text, result] }));
  for (const type of ["session.started", "text.delta", "message.done"]) {
    const message = await bridge.next();
    assert.deepEqual([message.requestId, message.event.type], ["fast", type]);
  }

  bridge.post({ type: "cancel", requestId: "slow" });
  const last = await bridge.next();
  assert.deepEqual([last.requestId, last.event.kind], ["slow", "cancelled"]);
  await bridge.close();
});

test("saves, reloads and deletes chats", { timeout: 20_000 }, async () => {
  const dataDir = join(dir, "history");
  const chat = (id: string): Chat => ({
    id, title: "Рила ", provider: "claude", updatedAt: 1,
    exchanges: [{ id: "e", question: "?", answer: "!", status: "done" }],
  });
  const first = startBridge(dataDir);
  first.post({ type: "saveChat", chat: chat("a") });
  first.post({ type: "saveChat", chat: chat("b") });
  await first.close();

  const second = startBridge(dataDir);
  second.post({ type: "listChats" });
  const { chats } = await second.next();
  assert.deepEqual(chats.sort((x: Chat, y: Chat) => x.id.localeCompare(y.id)), [chat("a"), chat("b")]);

  // Deleting also stops an answer that is still running
  second.post(send("r", "a", { lines: [init], hang: true }));
  assert.equal((await second.next()).event.type, "session.started");
  second.post({ type: "deleteChat", chatId: "a" });
  assert.equal((await second.next()).event.kind, "cancelled");
  second.post({ type: "listChats" });
  assert.deepEqual((await second.next()).chats, [chat("b")]);
  assert.equal(readdirSync(dataDir).length, 1);
  await second.close();
});

test("lists models, and an empty list when the CLI is missing", { timeout: 20_000 }, async () => {
  const bridge = startBridge(join(dir, "models"));
  bridge.post({ type: "listModels", provider: "claude" });
  assert.equal((await bridge.next()).models.length, 2);
  bridge.post({ type: "listModels", provider: "codex" });
  assert.deepEqual(await bridge.next(), { type: "models", provider: "codex", models: [] });
  await bridge.close();
});

test("closing the app stops running answers", { timeout: 20_000 }, async () => {
  const bridge = startBridge(join(dir, "close"));
  bridge.post(send("r", "a", { lines: [init], hang: true }));
  await bridge.next();
  await bridge.close();
});
