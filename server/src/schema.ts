import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });

// The next four tables belong to Better Auth, which decides their columns

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [index().on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: time("access_token_expires_at"),
    refreshTokenExpiresAt: time("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [index().on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: time("expires_at").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [index().on(table.identifier)],
);

export const chats = pgTable("chats", {
  id: uuid("id").primaryKey(),
  title: text("title").notNull(),
  /** Sequence of the newest message. */
  lastSequence: integer("last_sequence").notNull().default(0),
  createdAt: time("created_at").notNull().defaultNow(),
  updatedAt: time("updated_at").notNull().defaultNow(),
});

/** Who is in a chat, and the AI each person uses there. */
export const chatMembers = pgTable(
  "chat_members",
  {
    chatId: uuid("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => user.id),
    role: text("role", { enum: ["host", "admin", "member"] }).notNull(),
    provider: text("provider", { enum: ["claude", "codex"] }).notNull(),
    model: text("model"),
    effort: text("effort"),
    joinedAt: time("joined_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.chatId, table.userId] }), index().on(table.userId)],
);

/** Messages of people and AIs. Columns of the other kind are null. */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    chatId: uuid("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    /** Null after the person deleted their account. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    author: text("author", { enum: ["human", "ai"] }).notNull(),
    text: text("text").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),

    clientMessageId: text("client_message_id"),
    mode: text("mode", { enum: ["human_only", "ask_ai"] }),
    contextStrategy: text("context_strategy", { enum: ["full", "summary", "skip"] }),

    inReplyToMessageId: uuid("in_reply_to_message_id")
      .unique()
      .references((): AnyPgColumn => messages.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["claude", "codex"] }),
    status: text("status", { enum: ["done", "stopped", "error"] }),
    errorKind: text("error_kind"),
  },
  (table) => [
    unique().on(table.chatId, table.sequence),
    unique().on(table.chatId, table.userId, table.clientMessageId),
    index().on(table.userId),
  ],
);
