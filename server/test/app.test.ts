import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import { Chats } from "../src/chats.ts";
import { MIGRATIONS } from "../src/database.ts";
import { chatMembers, messages } from "../src/schema.ts";

const db = drizzle(new PGlite());
await migrate(db, { migrationsFolder: MIGRATIONS });
const app = createApp(createAuth(db, "a-secret-only-for-the-tests-0123456789", "http://localhost:3000"), new Chats(db));

let lastIp = 0;
const newIp = () => `10.0.0.${++lastIp}`;

async function call(method: string, path: string, { token, body, ip = "10.0.1.1", headers = {} }: any = {}) {
  const response = await app.request(
    path,
    {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    { incoming: { socket: { remoteAddress: ip } } } as any,
  );
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : undefined };
}

async function signUp(name: string): Promise<string> {
  const { status, headers } = await call("POST", "/api/auth/sign-up/email", {
    ip: newIp(),
    body: { name, email: `${name}@example.com`, password: "correct horse" },
  });
  assert.equal(status, 200);
  return headers.get("set-auth-token")!;
}

const ivan = await signUp("ivan");
const maria = await signUp("maria");

const settings = { title: "Rila", provider: "claude" };

async function newChat(token: string): Promise<string> {
  const chatId = randomUUID();
  assert.equal((await call("PUT", `/api/chats/${chatId}`, { token, body: settings })).status, 204);
  return chatId;
}

const question = (chatId: string, text = "Hi", clientMessageId: string = randomUUID()) => ({
  schemaVersion: 1,
  clientMessageId,
  chatId,
  clientSentAt: new Date().toISOString(),
  mode: "ask_ai",
  content: { type: "text", text },
  context: { strategy: "full" },
});
const submit = (token: string, body: object) => call("POST", "/api/messages", { token, body });
const saveAnswer = (token: string, id: string, body: object) => call("PUT", `/api/messages/${id}/answer`, { token, body });
const history = async (token: string, chatId: string, query = "") =>
  (await call("GET", `/api/chats/${chatId}/messages${query}`, { token })).body;
const done = (text: string) => ({ provider: "claude", status: "done", text });

test("a person signs in, stays signed in and signs out", async () => {
  await signUp("petar");
  const signIn = (password: string) =>
    call("POST", "/api/auth/sign-in/email", { ip: newIp(), body: { email: "petar@example.com", password } });
  assert.equal((await signIn("wrong password")).status, 401);

  const token = (await signIn("correct horse")).headers.get("set-auth-token");
  const session = await call("GET", "/api/auth/get-session", { token });
  assert.equal(session.body.user.name, "petar");
  assert.equal((await call("GET", "/api/chats", { token })).status, 200);

  assert.equal((await call("POST", "/api/auth/sign-out", { token, body: {} })).status, 200);
  assert.equal((await call("GET", "/api/chats", { token })).status, 401);
});

test("requests without a valid session are refused", async () => {
  for (const token of [undefined, "made.up", ivan.split(".")[0]]) {
    const { status, body } = await call("GET", "/api/chats", { token });
    assert.deepEqual([status, body.ok, body.error.code], [401, false, "unauthorized"]);
  }
});

test("guessing passwords is slowed down, also with a forged address", async () => {
  const ip = newIp();
  const attempts = [];
  for (let i = 0; i < 5; i++) {
    const headers = { "x-groupmind-client-ip": `10.9.9.${i}`, "x-forwarded-for": `10.9.9.${i}` };
    const body = { email: "ivan@example.com", password: `guess number ${i}` };
    attempts.push((await call("POST", "/api/auth/sign-in/email", { ip, headers, body })).status);
  }
  assert.equal(attempts[0], 401);
  assert.equal(attempts.at(-1), 429);
});

test("only the app may call the server from a web page", async () => {
  const allowed = async (origin: string) =>
    (await call("GET", "/api/chats", { token: ivan, headers: { origin } })).headers.get("access-control-allow-origin");
  assert.equal(await allowed("http://tauri.localhost"), "http://tauri.localhost");
  assert.equal(await allowed("https://example.com"), null);
});

test("chats are created, changed, listed newest first and deleted", async () => {
  const token = await signUp("georgi");
  const first = await newChat(token);
  const second = await newChat(token);
  await submit(token, question(first));
  const changed = { title: "Pirin", provider: "codex", model: "big", effort: "high" };
  assert.equal((await call("PUT", `/api/chats/${second}`, { token, body: changed })).status, 204);

  const list = async () => (await call("GET", "/api/chats", { token })).body;
  const [a, b] = await list();
  assert.deepEqual([a.id, b.id], [first, second]);
  assert.deepEqual({ ...b, updatedAt: undefined }, { id: second, ...changed, updatedAt: undefined });

  assert.equal((await call("DELETE", `/api/chats/${first}`, { token })).status, 204);
  assert.deepEqual((await list()).map((chat: any) => chat.id), [second]);
});

test("nobody can read or change the chat of someone else", async () => {
  const chatId = await newChat(ivan);
  const { messageId } = (await submit(ivan, question(chatId))).body;
  const path = `/api/chats/${chatId}`;
  const results = [
    await call("GET", `${path}/messages`, { token: maria }),
    await call("PUT", path, { token: maria, body: { ...settings, title: "Stolen" } }),
    await call("DELETE", path, { token: maria }),
    await submit(maria, question(chatId)),
    await saveAnswer(maria, messageId, done("Fake")),
  ];
  assert.deepEqual(results.map((result) => result.status), [404, 404, 404, 404, 404]);
  assert.equal((await history(ivan, chatId)).messages.length, 1);
  const chats = (await call("GET", "/api/chats", { token: ivan })).body;
  assert.equal(chats.find((chat: any) => chat.id === chatId).title, "Rila");
});

test("deleting an account needs the password", async () => {
  const token = await signUp("nikola");
  await newChat(token);
  for (const body of [{ password: "wrong password" }, { password: "" }, {}]) {
    const result = await call("POST", "/api/account/delete", { token, body });
    assert.deepEqual([result.status, result.body.error.code], [400, "invalid"]);
  }
  assert.equal((await call("GET", "/api/chats", { token })).body.length, 1);
});

test("a deleted person leaves their messages in group chats, without a name", async () => {
  const names = ["host", "early", "admin", "late"];
  const tokens = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await signUp(name)])));
  const idOf = async (name: string) =>
    (await call("GET", "/api/auth/get-session", { token: tokens[name] })).body.user.id as string;
  const join = async (chatId: string, name: string, role: "admin" | "member", day: number) =>
    db.insert(chatMembers).values({ chatId, userId: await idOf(name), role, provider: "claude", joinedAt: new Date(2030, 0, day) });
  const hostOf = async (chatId: string) =>
    (await db.select().from(chatMembers).where(eq(chatMembers.chatId, chatId))).filter((m) => m.role === "host").map((m) => m.userId);

  const alone = await newChat(tokens.host);
  await submit(tokens.host, question(alone));
  const withAdmin = await newChat(tokens.host);
  await join(withAdmin, "early", "member", 1);
  await join(withAdmin, "admin", "admin", 2);
  const withoutAdmin = await newChat(tokens.host);
  await join(withoutAdmin, "late", "member", 2);
  await join(withoutAdmin, "early", "member", 1);
  const notHost = await newChat(tokens.early);
  await join(notHost, "host", "admin", 1);

  const { messageId } = (await submit(tokens.host, question(withAdmin, "From the host"))).body;
  await saveAnswer(tokens.host, messageId, done("From their AI"));
  await submit(tokens.early, question(withAdmin, "From early"));

  const removed = await call("POST", "/api/account/delete", { token: tokens.host, body: { password: "correct horse" } });
  assert.equal(removed.status, 204);
  assert.equal((await call("GET", "/api/chats", { token: tokens.host })).status, 401);

  const { messages: left } = await history(tokens.early, withAdmin);
  assert.deepEqual(left.map((m: any) => [m.text, m.userId]), [
    ["From the host", null], ["From their AI", null], ["From early", await idOf("early")],
  ]);
  assert.equal(left[1].inReplyToMessageId, messageId);
  assert.equal((await db.select().from(messages).where(eq(messages.chatId, alone))).length, 0);
  assert.deepEqual(await hostOf(withAdmin), [await idOf("admin")]);
  assert.deepEqual(await hostOf(withoutAdmin), [await idOf("early")]);
  assert.deepEqual(await hostOf(notHost), [await idOf("early")]);

  // The email is free again, and the new account sees nothing of the old one
  const again = await signUp("host");
  assert.deepEqual((await call("GET", "/api/chats", { token: again })).body, []);
});

test("a question and its answer are two linked messages in order", async () => {
  const chatId = await newChat(ivan);
  const asked = question(chatId, "Здравей 👋");
  const ack = (await submit(ivan, asked)).body;
  assert.deepEqual([ack.ok, ack.clientMessageId, ack.status], [true, asked.clientMessageId, "queued"]);
  assert.equal((await saveAnswer(ivan, ack.messageId, done("Hello"))).status, 200);

  const { messages, hasEarlier } = await history(ivan, chatId);
  assert.equal(hasEarlier, false);
  assert.deepEqual(messages.map((m: any) => [m.sequence, m.author, m.text]), [[1, "human", "Здравей 👋"], [2, "ai", "Hello"]]);
  assert.equal(messages[0].clientMessageId, asked.clientMessageId);
  assert.equal(messages[1].inReplyToMessageId, ack.messageId);
  assert.equal(messages[0].userId, messages[1].userId);
});

test("the database refuses an answer without a question, and deletes both with the chat", async () => {
  const token = await signUp("elena");
  const chatId = await newChat(token);
  const { messageId } = (await submit(token, question(chatId))).body;
  const saved = (await saveAnswer(token, messageId, done("Hello"))).body;
  const rows = () => db.select().from(messages).where(eq(messages.chatId, chatId));

  const { userId } = saved;
  const orphan = { chatId, sequence: 3, userId, author: "ai" as const, text: "", inReplyToMessageId: randomUUID() };
  await assert.rejects(db.insert(messages).values(orphan), (error: any) => error.cause.code === "23503");
  assert.equal((await rows()).length, 2);

  assert.equal((await call("DELETE", `/api/chats/${chatId}`, { token })).status, 204);
  assert.equal((await rows()).length, 0);
});

test("sending a question again does not duplicate it", async () => {
  const chatId = await newChat(ivan);
  const asked = question(chatId);
  const acks = await Promise.all([submit(ivan, asked), submit(ivan, asked), submit(ivan, asked)]);
  assert.equal(new Set(acks.map((ack) => ack.body.messageId)).size, 1);
  assert.equal((await history(ivan, chatId)).messages.length, 1);

  const { status, body } = await submit(ivan, question(chatId, "Other", asked.clientMessageId));
  assert.deepEqual([status, body.error.code, body.clientMessageId], [409, "conflict", asked.clientMessageId]);
});

test("messages sent at the same time get different places", async () => {
  const chatId = await newChat(ivan);
  await Promise.all(Array.from({ length: 10 }, (_, i) => submit(ivan, question(chatId, `Q${i}`))));
  const { messages } = await history(ivan, chatId);
  assert.deepEqual(messages.map((m: any) => m.sequence), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("a failed answer can be replaced, a finished one cannot", async () => {
  const chatId = await newChat(ivan);
  const { messageId } = (await submit(ivan, question(chatId))).body;
  const failed = { provider: "claude", status: "error", text: "Hel", errorKind: "limit_reached" };
  assert.equal((await saveAnswer(ivan, messageId, failed)).body.errorKind, "limit_reached");
  assert.equal((await saveAnswer(ivan, messageId, done("Hello"))).status, 200);
  assert.equal((await saveAnswer(ivan, messageId, done("Hello"))).status, 200);
  assert.equal((await saveAnswer(ivan, messageId, done("Changed"))).status, 409);

  const { messages } = await history(ivan, chatId);
  assert.deepEqual(messages.map((m: any) => [m.text, m.status, m.errorKind]).at(-1), ["Hello", "done", null]);
  assert.equal(messages.length, 2);
});

test("history comes in pages that keep questions and answers together", async () => {
  const chatId = await newChat(ivan);
  for (let i = 1; i <= 60; i++) {
    const { messageId } = (await submit(ivan, question(chatId, `Q${i}`))).body;
    await saveAnswer(ivan, messageId, done(`A${i}`));
  }
  const newest = await history(ivan, chatId);
  assert.deepEqual([newest.messages.length, newest.messages[0].text, newest.hasEarlier], [100, "Q11", true]);
  const earlier = await history(ivan, chatId, `?before=${newest.messages[0].sequence}`);
  assert.deepEqual([earlier.messages.length, earlier.messages.at(-1).text, earlier.hasEarlier], [20, "A10", false]);
});

test("invalid input is refused with a reason", async () => {
  const chatId = await newChat(ivan);
  const good = question(chatId);
  const bad = [
    "{ not json",
    { ...good, schemaVersion: 2 },
    { ...good, content: { type: "text", text: "  \n" } },
    { ...good, content: { type: "text", text: "x".repeat(100_001) } },
    { ...good, mode: "human_only" }, // context is only for the AI
    { ...good, context: { strategy: "full", excludedMemberIds: ["x"] } },
    { ...good, userId: "someone-else" },
  ];
  for (const body of bad) {
    const result = await call("POST", "/api/messages", { token: ivan, body });
    assert.deepEqual([result.status, result.body.error.code], [400, "invalid"], JSON.stringify(body).slice(0, 200));
  }
  assert.equal((await call("GET", "/api/chats/not-an-id/messages", { token: ivan })).status, 400);
  assert.equal((await submit(ivan, { ...good, content: { type: "text", text: "a\0b" } })).status, 200);
  assert.equal((await history(ivan, chatId)).messages[0].text, "ab");
});
