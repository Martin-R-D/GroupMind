// Terminal chat for trying the providers without a UI: npm run chat -- <claude|codex> [chatId]
import { createInterface } from "node:readline/promises";
import { join } from "node:path";
import { ChatSessions } from "./chat-sessions.ts";
import { ClaudeProvider } from "./claude-provider.ts";
import { CodexProvider } from "./codex-provider.ts";

const [name = "claude", chatId = "demo"] = process.argv.slice(2);
if (name !== "claude" && name !== "codex") {
  console.error("Usage: npm run chat -- <claude|codex> [chatId]");
  process.exit(1);
}

const provider = name === "claude" ? new ClaudeProvider() : new CodexProvider();
const sessions = new ChatSessions(join(import.meta.dirname, "..", ".data"));
const terminal = createInterface({ input: process.stdin, output: process.stdout });
let answer: AbortController | undefined;
let closed = false;

terminal.on("SIGINT", () => (answer ? answer.abort() : terminal.close()));
terminal.on("close", () => (closed = true));
terminal.setPrompt("> ");
console.log(`Chat "${chatId}" with ${name}. Ctrl+C stops an answer, or exits.`);
terminal.prompt();

for await (const line of terminal) {
  if (line.trim()) {
    answer = new AbortController();
    for await (const event of sessions.send(provider, "local", chatId, line, { signal: answer.signal })) {
      if (event.type === "text.delta") process.stdout.write(event.text);
      if (event.type === "message.done") console.log(`\n[${event.usage.inputTokens} in, ${event.usage.outputTokens} out]`);
      if (event.type === "error") console.log(`\n[${event.kind}] ${event.message}`);
    }
    answer = undefined;
  }
  if (!closed) terminal.prompt();
}
