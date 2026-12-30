# Accounts and History: Design and Walkthrough

How people sign in to GroupMind and how their chats are saved. Covers the whole `feat/accounts-history` branch: the server, the database, sign-in and the changes in the app and the bridge. The server code is in `server/src/`.

Companion to `accounts-history.md` (short reference), `database-model.md` (tables) and `adr_002.md` (message format). This document explains the decisions and the order to read the code in.

## 1. Requirements

**Functional**
- A person creates an account, signs in and stays signed in.
- A person can delete their account without breaking the chats of others.
- Chats, questions and answers are saved on the server and appear on every computer of that person.
- Long chats load in pages.
- A failed question can be tried again without appearing twice.

**Non-functional**
- Nobody can read or change a chat they are not in.
- A lost connection never silently loses a message.
- Testable without a real database or account.

**Constraints**
- The AI still runs on the person's computer, on their own plan.
- The next steps (group chat, shared memory) must fit without rebuilding this one.

## 2. High-level design

```text
 Desktop app (React)
   |                    \
   | HTTP + bearer token  \  JSON lines
   v                       v
 Server (Hono)            Bridge (Node)
   |  app.ts: session, input     |
   v                             v
 Chats  (rules)           Claude Code / Codex
   |
   v
 PostgreSQL (Neon, Drizzle)
```

Data flow for one question:

1. The app shows the question and saves the chat settings, if the server does not have them yet.
2. `POST /api/messages` saves the question. The server answers with its message ID.
3. Only then the app sends the question to the bridge, and the answer streams in.
4. When the answer ends, `PUT /api/messages/:id/answer` saves it.

If step 2 fails, the AI is not asked and the person sees "Try again".

## 3. Architecture pattern

Ports and adapters, as in the bridge (see the `architecture-patterns` skill), but lighter:

| Pattern term | In this code |
|---|---|
| Core / use cases | `Chats` in `chats.ts` |
| Incoming adapter | `app.ts` (HTTP), later Socket.IO |
| Outgoing side | Drizzle, used directly by `Chats` |
| Composition root | `main.ts`, the only file that connects everything |
| Test adapter | PGlite, a real PostgreSQL in memory |
| Aggregate | A chat with its members and messages. It is locked and deleted as one |
| Bounded contexts | Accounts (Better Auth) and chats, linked only by the user ID |

**Dependency rule:**

```text
main.ts --> app.ts --> chats.ts --> schema.ts
               |           |
               v           v
         validation.ts  protocol.ts <-- app (types only)
```

- `chats.ts` never imports Hono, Zod or Better Auth. It gets a user ID and checked input, and throws `ChatError`.
- `app.ts` does three things per route: check the input, call `Chats`, return the result. It has no SQL.
- `protocol.ts` imports nothing, so the app can use its types without pulling in server code.

**Where we differ from the pattern on purpose:** there is no repository interface between `Chats` and Drizzle. The rules depend on transactions, row locks and unique keys, and a fake repository in the tests would not have them. The tests swap the database driver instead and run the real SQL.

## 4. Accounts: `auth.ts`

Better Auth with email and password. It owns the tables `user`, `session`, `account` and `verification`, and hashes the passwords.

- **Bearer token instead of a cookie.** The app does not run on the server's domain, so a cookie would be a third-party cookie. The token comes in the `set-auth-token` header and is signed. Unsigned tokens are refused.
- **30 days**, extended while the app is used.
- **Limited attempts.** Sign-in is slowed down per address. The server sets the address itself, so a client cannot forge it.
- **Only the app's origins** may call the server from a web page.
- **Deleting the account** is our own route and not the one of Better Auth. Ours always asks for the password, and deletes the chats and the person in one transaction.

## 5. Database: `schema.ts`

```text
user --< chat_members >-- chats --< messages
                                      |  in_reply_to_message_id
                                      +--> messages
```

- `chats` - the title and the counter for message order.
- `chat_members` - who is in the chat, their role, and their own AI, model and effort.
- `messages` - people and AIs in one table. Unique keys prevent duplicate questions, answers and places.

The full model, with all columns, connections and decisions, is in [`database-model.md`](database-model.md).

## 6. Rules: `chats.ts`

- **Membership is checked in every method.** A missing chat and a chat of someone else give the same "not found".
- **`submit`** locks the chat row, looks for the same `clientMessageId`, and only then takes the next `sequence`. A repeated question returns the first result, and different content under the same ID is a conflict.
- **`saveAnswer`** is allowed only for the author of the question. A failed or stopped answer can be replaced, a finished one cannot.
- **`deletePerson`** locks the person's chats, leaves them, deletes the ones without members, gives hosted ones a new host and deletes the person. See `database-model.md`, section 6.
- **`history`** pages over questions and then adds their answers, so the two are never split.

## 7. API contract: `app.ts` and `validation.ts`

All bodies are JSON. Everything except `/api/auth/*` needs `Authorization: Bearer <token>`.

| Request | Body | Success | Can be repeated |
|---|---|---|---|
| `POST /api/account/delete` | `{ password }` | 204 | The second time gives 401 |
| `GET /api/chats` | | `ChatSummary[]` | Yes |
| `PUT /api/chats/:chatId` | `ChatSettings` | 204 | Yes, same result |
| `DELETE /api/chats/:chatId` | | 204 | The second time gives 404 |
| `GET /api/chats/:chatId/messages?before=` | | `HistoryPage` | Yes |
| `POST /api/messages` | `SubmitChatMessage` | `SubmitAccepted` | Yes, by `clientMessageId` |
| `PUT /api/messages/:messageId/answer` | `Answer` | `ChatMessage` | Yes, same result |

The types are in `protocol.ts`.

Every failure of these routes has one form: `{ ok: false, error: { code, message, retryable } }`.

| `code` | Status | Meaning |
|---|---|---|
| `invalid` | 400 | The input breaks the schema |
| `unauthorized` | 401 | No valid session |
| `not_found` | 404 | Does not exist, or the person is not in the chat |
| `conflict` | 409 | Same ID with different content, or the answer is final |
| `failed` | 500 | Unexpected. Details go only to the server log |

Input is checked with strict Zod schemas, so an unknown field is an error instead of being ignored. Limits: 100,000 characters for a question, 1,000,000 for an answer, 5 MB per request. A larger request gets a plain 413 without the JSON form.

## 8. The app

- `api.ts` - all requests, the token and `ApiError`. A failed connection becomes the code `offline`.
- `use-session.ts` - loading, signed out, signed in or offline.
- `use-chats.ts` - connects the server, the bridge and the state.
- `state.ts` - pure reducer. It turns the two server messages into one `Exchange`, so the interface did not have to change.

Details in `use-chats.ts`:
- **One queue per chat.** Requests of a chat run one after another, so a chat exists before its first message.
- **Answers are retried** for about half a minute. After that the answer is marked as not saved.
- **Stop while the question is being saved** ends it before the AI is asked.
- **Deleting the account** also removes the AI session files of all their chats on this computer.
- **Signing out** stops running answers and drops waiting requests, so nothing is sent in the name of the next person.

## 9. The bridge

It no longer stores chats: `chat-history.ts`, `listChats` and `saveChat` are gone. `send` and `deleteChat` now carry the `userId`, so two people on one computer have separate AI sessions.

## 10. Error handling

| Situation | Result |
|---|---|
| Server unreachable at start | "Can't reach the GroupMind server" with "Try again" |
| Server unreachable when asking | The AI is not asked, "Try again" on the question |
| Answer cannot be saved | Retried, then marked as not saved |
| Rename or model change fails | A notice; saved with the next question |
| Wrong password when deleting the account | Shown in the dialog, nothing is deleted |
| Session expired | Back to the sign-in screen |
| App closed during an answer | The question stays, shown as "Stopped" |
| Database connection dropped by Neon | The pool opens a new one |

## 11. Testing

- `server/test/app.test.ts` calls the real HTTP app with a real PostgreSQL in memory (PGlite). It covers sign-in, deleting an account, access of other people, retries, simultaneous messages, pages and invalid input.
- `app/test/state.test.ts` covers the reducer, including server messages to exchanges.
- `bridge/test/` still uses the fake CLIs.

Checked by hand once: the whole interface in a headless browser with a fake AI, and the server on Neon with a real Claude answer. These checks are not in the repository.

## 12. Decision log

| # | Decision | Why | Trade-off |
|---|---|---|---|
| 1 | The app talks to the server, not the bridge | The bridge stays a local AI runner | The app has two connections |
| 2 | HTTP now, Socket.IO in step 4 | Nobody to send live messages to yet | One more transport later |
| 3 | Payload of ADR-001 already used | Step 4 changes only the transport | More fields than needed today |
| 4 | Save the question before asking the AI | A saved chat never misses a question | A short wait, and no offline use |
| 5 | Email and password first | Works in a desktop app without redirects | No password reset without an email service |
| 6 | Bearer token in `localStorage` | Simple, works on every system | Code running in the app window could read it |
| 7 | AI settings on the member, not the chat | Everyone brings their own AI | One more join |
| 8 | Sequence counter in the chat row | Clear order without gaps | Messages of one chat are written one by one |
| 9 | Only the error kind is saved | Error texts can contain local paths | Less detail on another computer |
| 10 | No repository layer | Less code, transactions stay visible | `Chats` depends on Drizzle |
| 11 | Migrations at start | Nothing to forget | Needs a separate step with several servers |
| 12 | PGlite for tests | Real SQL, no setup | A few seconds to start |
| 13 | Messages of a deleted person stay as "Unknown" | Group chats stay complete | The text can still contain personal details |

## 13. Scale and reliability

**Assumptions:** a demo with tens of people, one server, and the free Neon plan (1 GB of storage). None of this was load tested.

- **Storage.** With about 3 KB for a question, its answer and the indexes, 1 GB holds roughly 300,000 questions.
- **Requests.** One question makes two writes: the question and the answer. The streamed text does not go through the server.
- **Measured on Neon** from a developer computer, one run: 100 to 350 ms per request and 460 ms to sign up. This is the wait before the AI is asked.
- **Slowest point.** Writers of one chat wait for each other. Different chats do not.
- **Neon sleeps** when unused, so the first request after a pause can take longer. Dropped connections are replaced by the pool.
- **More servers.** The server keeps no chats in memory, so several can run at once. Two things must change first: sign-in limits are counted in memory, and migrations run at start.
- **If the server is down**, nobody can open or ask anything. The app says so and offers "Try again".
- **No monitoring yet.** Errors only go to the console.
- **Caching:** none. Every query uses an index, and the app keeps loaded chats in memory.

## 14. Risks and what to revisit

- **No password reset or email verification.** Needed before real users. Requires an email service.
- **Server address.** `http://localhost:3000` is built into the app. A hosted server needs HTTPS, `VITE_SERVER_URL`, `BETTER_AUTH_URL` and the `csp` in `tauri.conf.json`.
- **Attempt limits behind a proxy.** All people would share the address of the proxy. Read the proxy's header there.
- **Token storage.** Move it to the system keychain if the app ever shows untrusted HTML.
- **AI memory on a second computer.** The chat is visible, but the AI starts without it until step 5.
- **One database for everything.** Development uses Neon's `production` branch. Make a `dev` branch before real users join.
- **"Unknown"** is not visible yet, because the app shows no author names until group chat (step 4).
- **Traces on the computer.** Claude Code and Codex keep their own history of conversations. Deleting a chat or an account removes only our session files.
- **Password guesses when deleting an account** are not limited, unlike sign-in. They need a valid session first.
- **Old local chats** (`chat.json`) stay on disk but are not read.

## 15. Reading order for the code

1. `server/src/protocol.ts` - what the app and the server exchange.
2. `schema.ts` - the tables, with `database-model.md` next to it.
3. `chats.ts` - the rules. The most important file.
4. `validation.ts`, `app.ts` - the HTTP layer.
5. `auth.ts`, `database.ts`, `main.ts` - setup.
6. `app/src/lib/api.ts`, `use-session.ts` - the app side of the connection.
7. `app/src/lib/state.ts`, `use-chats.ts` - state and saving.
8. `server/test/app.test.ts` - the rules as examples.

## 16. How to explain it in one minute

"People sign in with email and password, and a small server saves their chats in PostgreSQL. A question is saved first, then the person's own AI answers on their computer, and the app saves the answer. Question and answer are two linked messages with a server-made order number, so the same tables will work for group chats. Every question has an ID made by the app, so trying again never creates a duplicate. The bridge only runs the AI now. Tests use a real PostgreSQL in memory, so no account is needed."
