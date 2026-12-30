# Accounts and History

Build step 3: people sign in, and their chats are saved on our server instead of only on their computer. The server code is in `server/`.

- [Design and walkthrough](accounts-history-design.md) - how it works and why
- [Database model](database-model.md) - tables, connections and key decisions
- [ADR-002](adr_002.md) - message format and history pages

## Server

- **HTTP API** (`app.ts`) - Hono. Routes check the session and the input, then call `Chats`.
- **Accounts** (`auth.ts`) - Better Auth with email and password. The app sends its session as a bearer token.
- **Chats** (`chats.ts`) - all rules for chats and messages: membership, order, retries. Knows nothing about HTTP, so Socket.IO can call it too in step 4.
- **Database** (`schema.ts`, `database.ts`) - Drizzle on PostgreSQL (Neon). Migrations are in `server/drizzle/` and run when the server starts.
- **Protocol** (`protocol.ts`) - types shared with the app.

| Request | Does |
|---|---|
| `/api/auth/*` | Better Auth: sign up, sign in, session, sign out |
| `POST /api/account/delete` | Deletes the account, needs the password |
| `GET /api/chats` | The person's chats, newest first, without messages |
| `PUT /api/chats/:chatId` | Creates a chat, or changes its title, AI, model or effort |
| `DELETE /api/chats/:chatId` | Deletes a chat for everyone (host only) |
| `GET /api/chats/:chatId/messages?before=` | One page of history |
| `POST /api/messages` | Submits a message, with the payload of ADR-001 |
| `PUT /api/messages/:messageId/answer` | Saves the AI answer to that message |

## App and bridge

- Sign-in screen before the chats. The session is kept until the person signs out or it expires.
- The account menu has "Sign out" and "Delete account". Messages of a deleted person stay in group chats as "Unknown".
- The app talks to the server directly. The bridge only runs the AI.
- A question is saved on the server first, then sent to the AI. The answer is saved when it ends.
- The bridge no longer stores chats, only the AI session of each user and chat.

## Not included

- Group chat, invites, live messages and typing (step 4 and 6).
- An AI does not remember chats started on another computer (step 5).
- Chats saved by earlier versions are not imported.
- Email verification and password reset, which need an email service.

## Try it

Needs Node.js 22.18+ and a free [Neon](https://neon.com) database.

```
cd server
npm install
cp .env.example .env
```

Fill in `.env`: the connection string from the Neon console and a random secret. Never commit this file.

With access to our Neon project, the [Neon CLI](https://neon.com/docs/cli/install) can fill in the connection string: in `server/`, run `neon login`, `neon link --org-id <org> --project-id <project>` and `neon env pull`.

Then run `npm run dev` in `server/` and `npm run dev` in `app/`.

`npm test` in `server/` uses an in-memory PostgreSQL, so it needs no database.
