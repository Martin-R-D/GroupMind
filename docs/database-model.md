# Database Model

The tables of GroupMind, how they connect, and why they look like this. PostgreSQL on Neon, with Drizzle. The code is in `server/src/schema.ts`, the SQL in `server/drizzle/`.

Related: `accounts-history-design.md` (the whole feature), `adr_002.md` (message format).

## 1. Overview

```mermaid
erDiagram
    user ||--o{ session : "is signed in with"
    user ||--o{ account : "signs in through"
    user ||--o{ chat_members : "takes part as"
    chats ||--|{ chat_members : "has"
    chats ||--o{ messages : "contains"
    user |o--o{ messages : "wrote, or their AI did"
    messages |o--o| messages : "is answered by"

    user {
        text id PK
        text name
        text email UK
        boolean email_verified
        text image "nullable"
        timestamptz created_at
        timestamptz updated_at
    }
    session {
        text id PK
        text token UK
        text user_id FK
        timestamptz expires_at
        text ip_address "nullable"
        text user_agent "nullable"
    }
    account {
        text id PK
        text provider_id "credential = email and password"
        text account_id
        text user_id FK
        text password "hash, nullable"
    }
    verification {
        text id PK
        text identifier
        text value
        timestamptz expires_at
    }
    chats {
        uuid id PK "made by the app"
        text title
        integer last_sequence "counter"
        timestamptz created_at
        timestamptz updated_at "last question"
    }
    chat_members {
        uuid chat_id PK, FK
        text user_id PK, FK
        text role "host, admin, member"
        text provider "claude, codex"
        text model "nullable"
        text effort "nullable"
        timestamptz joined_at
    }
    messages {
        uuid id PK "made by the database"
        uuid chat_id FK
        integer sequence "1, 2, 3 per chat"
        text user_id FK "null = deleted person"
        text author "human, ai"
        text text
        timestamptz created_at
        text client_message_id "human"
        text mode "human"
        text context_strategy "human, nullable"
        uuid in_reply_to_message_id FK, UK "ai"
        text provider "ai"
        text status "ai"
        text error_kind "ai, nullable"
    }
```

The same diagram as an image: [`database-model.png`](database-model.png). Update both when the tables change.

The tables form two groups:

| Group | Tables | Who decides the columns |
|---|---|---|
| Accounts | `user`, `session`, `account`, `verification` | Better Auth |
| Chats | `chats`, `chat_members`, `messages` | GroupMind |

`user.id` is the only link between them. The chat code never reads names, emails or passwords.

The diagram leaves out some columns of the account tables: the OAuth tokens in `account` (unused with email and password) and the `created_at` and `updated_at` of `session`, `account` and `verification`.

## 2. Connections

| From | To | Kind | When the parent is deleted |
|---|---|---|---|
| `session.user_id` | `user.id` | many to one | Sessions are deleted |
| `account.user_id` | `user.id` | many to one | Sign-in methods are deleted |
| `chat_members.chat_id` | `chats.id` | many to one | Members are deleted |
| `chat_members.user_id` | `user.id` | many to one | **Refused** |
| `messages.chat_id` | `chats.id` | many to one | Messages are deleted |
| `messages.user_id` | `user.id` | many to zero or one | Messages stay, `user_id` becomes null |
| `messages.in_reply_to_message_id` | `messages.id` | one to zero or one | The answer is deleted with its question |

- **People and chats are many to many**, through `chat_members`. That row is also the permission: without it, the chat does not exist for that person.
- **Deleting a chat deletes everything in it.** Deleting a person keeps their messages in group chats, see section 6. While they are still a member of a chat, the database refuses it, so no chat can end up without members by mistake.
- `verification` stands alone. It is empty until there is email verification or password reset.

## 3. Tables

### `chats`
What is the same for everyone in the chat.
- `id` is a random UUID made by the app, because a chat needs an ID before it is saved. It gives no access.
- `last_sequence` is the number of the newest message. It is the source of `messages.sequence`.
- `updated_at` is the time of the last question. Renaming a chat does not move it up the list.

### `chat_members`
One row per person and chat.
- `role` is `host` for the one who created the chat. `admin` and `member` are ready for group chat and not used yet.
- `provider`, `model` and `effort` are here and not in `chats`, because everyone brings their own AI. Null means the default of the account.

### `messages`
Messages of people and AIs, one row each.

| Column | `author = human` | `author = ai` |
|---|---|---|
| `user_id` | The author, or null if they deleted their account | The person whose AI answered, or null |
| `client_message_id` | ID from the app, for safe retries | null |
| `mode` | `human_only` or `ask_ai` | null |
| `context_strategy` | `full`, `summary`, `skip`, or null for `human_only` | null |
| `in_reply_to_message_id` | null | The question |
| `provider` | null | `claude` or `codex` |
| `status` | null | `done`, `stopped` or `error` |
| `error_kind` | null | Set only for `error` |

The app only sends `ask_ai` with `full` today. The other values come with group chat and shared memory.

Example of one question and its answer:

| sequence | author | text | client_message_id | in_reply_to_message_id | status |
|---|---|---|---|---|---|
| 1 | human | Compare the two plans | `c1` | | |
| 2 | ai | The first one is... | | ID of message 1 | done |

## 4. What the database guarantees

These rules hold even if the server code has a bug or two requests arrive together.

| Constraint | Prevents |
|---|---|
| `user.email` unique | Two accounts with one email |
| `chat_members (chat_id, user_id)` primary key | A person being in a chat twice |
| `messages (chat_id, sequence)` unique | Two messages in the same place |
| `messages (chat_id, user_id, client_message_id)` unique | A retry creating a second question |
| `messages.in_reply_to_message_id` unique | Two answers to one question |
| `messages.in_reply_to_message_id` foreign key | An answer without a question |

PostgreSQL allows many nulls in a unique key, so the keys for retries and answers apply only to the kind of message that uses the column.

The server guarantees the rest (`chats.ts`, `validation.ts`): membership, allowed values, columns that belong to the other kind of message, and that a finished answer never changes.

## 5. How messages get their order

```text
BEGIN
  lock the chat row, only if the person is a member    SELECT ... FOR UPDATE
  is this clientMessageId already saved?  -> return the first result
  last_sequence + 1                                    UPDATE chats
  save the message with that number                    INSERT messages
COMMIT
```

The lock makes two writers of one chat wait for each other. Different chats do not wait. If something fails, the counter goes back too, so numbers have no gaps and a client can later detect a missed message.

## 6. Deleting an account

`deletePerson` in `chats.ts`, in one transaction, so it happens completely or not at all:

| What | Result |
|---|---|
| Chats where they are alone | Deleted with all messages |
| Group chats | They leave. Their messages and the answers of their AI stay, with `user_id` null, shown as "Unknown" |
| Group chats they host | The admin who joined first becomes the host, or the member who joined first if there is no admin |
| Name, email, password, sessions | Deleted. The email can be used for a new account |

The text of the messages does not change, so it can still contain personal details. The app says this before deleting.

## 7. Queries and indexes

| Query | Index |
|---|---|
| Who is signed in (every request) | `session.token` |
| Sign in by email | `user.email` |
| Chats of a person | `chat_members (user_id)` |
| Is this person in the chat | `chat_members` primary key |
| Newest questions of a chat | `messages (chat_id, sequence)`, read backwards |
| Answers to these questions | `messages.in_reply_to_message_id` |
| Was this question already saved | `messages (chat_id, user_id, client_message_id)` |
| Messages of a person who deletes their account | `messages (user_id)` |

The other indexes of `messages` also enforce a rule from section 4. Only `messages (user_id)` exists just for speed.

## 8. Key decisions

| # | Decision | Why | Trade-off |
|---|---|---|---|
| 1 | One `messages` table for people and AIs | One order, one history query, one place for later features | Columns that are null for the other kind |
| 2 | Question and answer are two rows | The question survives if the AI fails (ADR-001) | The app joins them for display |
| 3 | `sequence` from a counter in `chats` | Clear order without gaps, no trust in clocks | Messages of one chat are saved one by one |
| 4 | AI settings in `chat_members` | Everyone brings their own AI | One more join for the chat list |
| 5 | Membership as its own table from the start | Group chat needs no data migration | Solo chats have a row that looks unnecessary |
| 6 | The database makes message IDs, the app sends `client_message_id` | Retries are safe and the client does not control identity (ADR-001) | Two IDs per question |
| 7 | The app makes chat IDs | Drafts and local AI sessions need one before saving | The server must check membership, never the ID |
| 8 | `text` columns for fixed values, checked by the server | A new value needs no migration | Wrong values are possible through direct SQL |
| 9 | An answer is deleted with its question | An answer alone makes no sense | Deleting single questions later also removes what the AI said |
| 10 | Messages of a deleted person stay without an author | Chats of others stay complete, and nothing about the person is kept | Two deleted people in one chat cannot be told apart |
| 11 | Only the kind of an AI error is saved | Error texts can contain local paths | Less detail for debugging |
| 12 | AI session IDs are not in the database | They only work on the computer that made them | A new computer starts a new AI session |

## 9. Alternatives considered

- **Delete the messages of a deleted person** - rejected. The answers of others would no longer make sense.
- **Keep an anonymous row for a deleted person** - rejected. It would tell two of them apart, but it keeps something about each person.
- **Separate tables for questions and answers** - rejected. History would merge two tables, and the order would need to span both.
- **One JSON document per chat** - rejected. Every message would rewrite the whole chat, and two writers would overwrite each other.
- **Order by `created_at`** - rejected. Times can be equal, and a gap cannot be detected.
- **A PostgreSQL sequence for the order** - rejected. It is shared by all chats and leaves gaps when a transaction fails.

## 10. Changing the model

1. Edit `server/src/schema.ts`.
2. Run `npm run migration` in `server/`. It writes a new SQL file to `server/drizzle/`.
3. Read the SQL and commit it with the change.
4. The server applies it at the next start. The tests apply all migrations to an empty database.

Never edit a migration that was already applied.

## 11. What later steps add

| Step | Expected change |
|---|---|
| 4 - group chat | Invite links and bans; "Unknown" for deleted people; `admin` and `member` start being used |
| 5 - shared memory | How far each person's AI has read, probably in `chat_members`; excluded messages and people |
| 6 - queue | State of waiting AI requests |

To revisit: database checks for the fixed values, and search in messages.
