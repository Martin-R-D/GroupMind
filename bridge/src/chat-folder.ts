import { createHash } from "node:crypto";
import { join } from "node:path";

/** Everything stored for one chat of one user. Also the working directory of the CLI. */
export function chatFolder(dataDir: string, userId: string, chatId: string): string {
  // Hashed so that any ID is a valid folder name, also on case-insensitive file systems
  return join(dataDir, createHash("sha256").update(JSON.stringify([userId, chatId])).digest("hex"));
}
