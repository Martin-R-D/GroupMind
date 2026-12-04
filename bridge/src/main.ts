// Started by the desktop app: node main.ts <dataDir>. Exits when the app closes stdin.
import { mkdir } from "node:fs/promises";
import { ChatHistory } from "./chat-history.ts";
import { ChatSessions } from "./chat-sessions.ts";
import { ClaudeProvider } from "./claude-provider.ts";
import { CodexProvider } from "./codex-provider.ts";
import { readJsonLines } from "./json-lines.ts";
import type { BridgeCommand, BridgeMessage } from "./protocol.ts";
import type { ProviderName } from "./provider.ts";

const USER_ID = "local"; // until there are accounts

const dataDir = process.argv[2];
if (!dataDir) throw new Error("Usage: node main.ts <dataDir>");

const providers = {
  claude: new ClaudeProvider(process.env.GROUPMIND_CLAUDE_PATH),
  codex: new CodexProvider(process.env.GROUPMIND_CODEX_PATH),
};
const sessions = new ChatSessions(dataDir);
const history = new ChatHistory(dataDir, USER_ID);
const running = new Map<string, { chatId: string; controller: AbortController; done: Promise<void> }>();

function post(message: BridgeMessage): void {
  process.stdout.write(JSON.stringify(message) + "\n");
}

async function answer(command: BridgeCommand & { type: "send" }, signal: AbortSignal): Promise<void> {
  const { requestId, chatId, provider, prompt, settings } = command;
  try {
    for await (const event of sessions.send(providers[provider], USER_ID, chatId, prompt, { ...settings, signal })) {
      post({ type: "event", requestId, event });
    }
  } catch (error) {
    post({ type: "event", requestId, event: { type: "error", kind: "failed", message: String(error) } });
  } finally {
    running.delete(requestId);
  }
}

async function listModels(provider: ProviderName): Promise<void> {
  try {
    await mkdir(dataDir, { recursive: true });
    post({ type: "models", provider, models: await providers[provider].listModels(dataDir) });
  } catch (error) {
    post({ type: "models", provider, models: [] });
    post({ type: "failure", message: String(error) });
  }
}

async function stop(chatId?: string): Promise<void> {
  const requests = [...running.values()].filter((request) => !chatId || request.chatId === chatId);
  for (const request of requests) request.controller.abort();
  await Promise.all(requests.map((request) => request.done));
}

async function handle(command: BridgeCommand): Promise<void> {
  switch (command.type) {
    case "listChats":
      return post({ type: "chats", chats: await history.list() });
    case "saveChat":
      return history.save(command.chat);
    case "deleteChat":
      await stop(command.chatId);
      return history.delete(command.chatId);
    case "listModels":
      void listModels(command.provider); // takes a second, other commands must not wait
      return;
    case "send": {
      const controller = new AbortController();
      const done = answer(command, controller.signal);
      running.set(command.requestId, { chatId: command.chatId, controller, done });
      return;
    }
    case "cancel":
      running.get(command.requestId)?.controller.abort();
  }
}

process.stdout.on("error", () => {}); // the app is gone, stdin ends too

for await (const command of readJsonLines(process.stdin)) {
  try {
    await handle(command);
  } catch (error) {
    post({ type: "failure", message: String(error) });
  }
}
await stop();
