import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import { Chats } from "./chats.ts";
import { openDatabase } from "./database.ts";

const { DATABASE_URL, BETTER_AUTH_SECRET, PORT = "3000" } = process.env;
if (!DATABASE_URL || !BETTER_AUTH_SECRET) {
  console.error("Set DATABASE_URL and BETTER_AUTH_SECRET in server/.env, see .env.example");
  process.exit(1);
}

const db = await openDatabase(DATABASE_URL);
const auth = createAuth(db, BETTER_AUTH_SECRET, process.env.BETTER_AUTH_URL ?? `http://localhost:${PORT}`);
serve({ fetch: createApp(auth, new Chats(db)).fetch, port: Number(PORT) }, ({ port }) => {
  console.log(`GroupMind server on http://localhost:${port}`);
});
