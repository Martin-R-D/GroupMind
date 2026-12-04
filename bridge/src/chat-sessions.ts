import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Provider, ProviderEvent } from "./provider.ts";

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
    signal?: AbortSignal,
  ): AsyncGenerator<ProviderEvent> {
    // Hashed so that any ID is a valid folder name, also on case-insensitive file systems
    const key = createHash("sha256").update(JSON.stringify([userId, chatId])).digest("hex");
    if (this.running.has(key)) throw new Error("This chat is already waiting for an answer");
    this.running.add(key);

    try {
      const cwd = join(this.dataDir, key);
      const sessionFile = join(cwd, `${provider.name}.session`);
      await mkdir(cwd, { recursive: true });

      let sessionId = await readSessionId(sessionFile);
      for await (const event of provider.send(prompt, { cwd, sessionId, signal })) {
        if (event.type === "session.started") sessionId = event.sessionId;
        // Saved only after an answer, because a failed first turn may not be resumable
        if (event.type === "message.done" && sessionId) await writeFile(sessionFile, sessionId);
        // The caller is told about the loss; the next message starts a new session
        if (event.type === "error" && event.kind === "session_lost") await rm(sessionFile, { force: true });
        yield event;
      }
    } finally {
      this.running.delete(key);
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
