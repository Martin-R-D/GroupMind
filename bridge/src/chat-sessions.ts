import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chatFolder } from "./chat-folder.ts";
import type { Provider, ProviderEvent, SendOptions } from "./provider.ts";

/**
 * Keeps one CLI session per (user, chat, provider) and always resumes it by its exact ID.
 * Every chat has its own folder, which is also the working directory of the CLI.
 */
export class ChatSessions {
  private readonly dataDir: string;
  private readonly running = new Set<string>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  async *send(
    provider: Provider,
    userId: string,
    chatId: string,
    prompt: string,
    options: Omit<SendOptions, "cwd" | "sessionId"> = {},
  ): AsyncGenerator<ProviderEvent> {
    const cwd = chatFolder(this.dataDir, userId, chatId);
    if (this.running.has(cwd)) throw new Error("This chat is already waiting for an answer");
    this.running.add(cwd);

    try {
      const sessionFile = join(cwd, `${provider.name}.session`);
      await mkdir(cwd, { recursive: true });

      let sessionId = await readSessionId(sessionFile);
      for await (const event of provider.send(prompt, { ...options, cwd, sessionId })) {
        if (event.type === "session.started") sessionId = event.sessionId;
        // Saved only after an answer, because a failed first turn may not be resumable
        if (event.type === "message.done" && sessionId) await writeFile(sessionFile, sessionId);
        // The caller is told about the loss; the next message starts a new session
        if (event.type === "error" && event.kind === "session_lost") await rm(sessionFile, { force: true });
        yield event;
      }
    } finally {
      this.running.delete(cwd);
    }
  }
}

async function readSessionId(file: string): Promise<string | undefined> {
  try {
    return (await readFile(file, "utf8")) || undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
