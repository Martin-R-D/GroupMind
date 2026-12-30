import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chatFolder } from "./chat-folder.ts";
import type { Chat } from "./protocol.ts";

/** Chats saved on this computer. */
export class ChatHistory {
  private readonly dataDir: string;
  private readonly userId: string;

  constructor(dataDir: string, userId: string) {
    this.dataDir = dataDir;
    this.userId = userId;
  }

  async list(): Promise<Chat[]> {
    await mkdir(this.dataDir, { recursive: true });
    const chats: Chat[] = [];
    for (const folder of await readdir(this.dataDir)) {
      try {
        chats.push(JSON.parse(await readFile(join(this.dataDir, folder, "chat.json"), "utf8")));
      } catch {
        // No saved chat in this folder, or a damaged one. The others must still load.
      }
    }
    return chats;
  }

  async save(chat: Chat): Promise<void> {
    const folder = chatFolder(this.dataDir, this.userId, chat.id);
    await mkdir(folder, { recursive: true });
    // Renaming replaces the file in one step, so a crash cannot leave half a chat
    const temporary = join(folder, "chat.json.tmp");
    await writeFile(temporary, JSON.stringify(chat));
    await rename(temporary, join(folder, "chat.json"));
  }

  async delete(chatId: string): Promise<void> {
    await rm(chatFolder(this.dataDir, this.userId, chatId), { recursive: true, force: true, maxRetries: 5 });
  }
}
