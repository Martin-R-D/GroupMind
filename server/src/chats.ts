import { and, asc, desc, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import type { Database } from "./database.ts";
import type {
  Answer,
  ChatMessage,
  ChatSettings,
  ChatSummary,
  ErrorCode,
  HistoryPage,
  SubmitAccepted,
  SubmitChatMessage,
} from "./protocol.ts";
import { chatMembers, chats, messages, user } from "./schema.ts";

const PAGE_SIZE = 50;

/** A request that breaks a rule. The message is safe to show. */
export class ChatError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// Also used when the person is not a member, so nobody can find out which chats exist
const chatNotFound = () => new ChatError("not_found", "This chat does not exist");

const isMember = (userId: string, chatId: string) =>
  and(eq(chatMembers.userId, userId), eq(chatMembers.chatId, chatId));

/** All rules for chats and messages. The user is always the one who is signed in. */
export class Chats {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async list(userId: string): Promise<ChatSummary[]> {
    const rows = await this.db
      .select()
      .from(chatMembers)
      .innerJoin(chats, eq(chats.id, chatMembers.chatId))
      .where(eq(chatMembers.userId, userId))
      .orderBy(desc(chats.updatedAt));
    return rows.map(({ chats: chat, chat_members: member }) => ({
      id: chat.id,
      title: chat.title,
      provider: member.provider,
      model: member.model ?? undefined,
      effort: member.effort ?? undefined,
      updatedAt: chat.updatedAt.toISOString(),
    }));
  }

  /** Creates the chat with this person as the host, or changes it. */
  async save(userId: string, chatId: string, { title, provider, model, effort }: ChatSettings): Promise<void> {
    const ai = { provider, model: model ?? null, effort: effort ?? null };
    await this.db.transaction(async (tx) => {
      const created = await tx.insert(chats).values({ id: chatId, title }).onConflictDoNothing().returning();
      if (created.length > 0) {
        await tx.insert(chatMembers).values({ chatId, userId, role: "host", ...ai });
        return;
      }
      const changed = await tx.update(chatMembers).set(ai).where(isMember(userId, chatId)).returning();
      if (changed.length === 0) throw chatNotFound();
      await tx.update(chats).set({ title }).where(eq(chats.id, chatId));
    });
  }

  async delete(userId: string, chatId: string): Promise<void> {
    const hosted = this.db
      .select({ id: chatMembers.chatId })
      .from(chatMembers)
      .where(and(isMember(userId, chatId), eq(chatMembers.role, "host")));
    const deleted = await this.db.delete(chats).where(inArray(chats.id, hosted)).returning();
    if (deleted.length === 0) throw chatNotFound();
  }

  /** Deletes the person. Their messages stay in the chats of others, without an author. */
  async deletePerson(userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const joined = tx.select({ id: chatMembers.chatId }).from(chatMembers).where(eq(chatMembers.userId, userId));
      // Always in the same order, so two people who leave at once cannot block each other
      await tx.select().from(chats).where(inArray(chats.id, joined)).orderBy(chats.id).for("update");
      const left = await tx.delete(chatMembers).where(eq(chatMembers.userId, userId)).returning();

      const members = tx.select().from(chatMembers).where(eq(chatMembers.chatId, chats.id));
      await tx.delete(chats).where(and(inArray(chats.id, left.map((member) => member.chatId)), notExists(members)));

      const hosted = left.filter((member) => member.role === "host").map((member) => member.chatId);
      const newHosts = await tx
        .selectDistinctOn([chatMembers.chatId])
        .from(chatMembers)
        .where(inArray(chatMembers.chatId, hosted))
        .orderBy(chatMembers.chatId, desc(eq(chatMembers.role, "admin")), chatMembers.joinedAt);
      for (const member of newHosts) {
        await tx.update(chatMembers).set({ role: "host" }).where(isMember(member.userId, member.chatId));
      }

      await tx.delete(user).where(eq(user.id, userId));
    });
  }

  /** The newest questions before a sequence number, with their answers. */
  async history(userId: string, chatId: string, before?: number): Promise<HistoryPage> {
    const members = await this.db.select().from(chatMembers).where(isMember(userId, chatId));
    if (members.length === 0) throw chatNotFound();

    const questions = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.chatId, chatId),
          eq(messages.author, "human"),
          before === undefined ? undefined : lt(messages.sequence, before),
        ),
      )
      .orderBy(desc(messages.sequence))
      .limit(PAGE_SIZE + 1);
    const page = questions.slice(0, PAGE_SIZE);
    const answers = await this.db
      .select()
      .from(messages)
      .where(inArray(messages.inReplyToMessageId, page.map((question) => question.id)))
      .orderBy(asc(messages.sequence));

    return {
      messages: [...page, ...answers].sort((a, b) => a.sequence - b.sequence).map(toMessage),
      hasEarlier: questions.length > PAGE_SIZE,
    };
  }

  /** Saves a message. The same clientMessageId again returns the first result. */
  async submit(userId: string, message: SubmitChatMessage): Promise<SubmitAccepted> {
    const { chatId, clientMessageId, mode } = message;
    const { text } = message.content;
    const contextStrategy = message.mode === "ask_ai" ? message.context.strategy : null;

    return this.db.transaction(async (tx) => {
      await lockChat(tx, userId, chatId);
      let [saved] = await tx
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.chatId, chatId),
            eq(messages.userId, userId),
            eq(messages.clientMessageId, clientMessageId),
          ),
        );
      if (saved && (saved.text !== text || saved.mode !== mode || saved.contextStrategy !== contextStrategy)) {
        throw new ChatError("conflict", "This message was already sent with different content");
      }
      if (!saved) {
        const sequence = await nextSequence(tx, chatId);
        [saved] = await tx
          .insert(messages)
          .values({ chatId, sequence, userId, author: "human", text, clientMessageId, mode, contextStrategy })
          .returning();
        await tx.update(chats).set({ updatedAt: saved!.createdAt }).where(eq(chats.id, chatId));
      }
      return {
        ok: true,
        clientMessageId,
        messageId: saved!.id,
        acceptedAt: saved!.createdAt.toISOString(),
        status: mode === "ask_ai" ? "queued" : "published",
      };
    });
  }

  /** Saves what the person's AI answered. Only an unfinished or failed answer can be replaced. */
  async saveAnswer(userId: string, questionId: string, answer: Answer): Promise<ChatMessage> {
    const [question] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.id, questionId), eq(messages.userId, userId), eq(messages.mode, "ask_ai")));
    if (!question) throw new ChatError("not_found", "This question does not exist");
    const { chatId } = question;
    const { provider, status, text } = answer;
    const content = { provider, status, text, errorKind: answer.errorKind ?? null };

    return this.db.transaction(async (tx) => {
      await lockChat(tx, userId, chatId);
      const [saved] = await tx.select().from(messages).where(eq(messages.inReplyToMessageId, questionId));
      if (saved?.status === "done") {
        if (status === "done" && saved.text === text) return toMessage(saved);
        throw new ChatError("conflict", "This question already has an answer");
      }
      if (saved) {
        const [replaced] = await tx.update(messages).set(content).where(eq(messages.id, saved.id)).returning();
        return toMessage(replaced!);
      }
      const sequence = await nextSequence(tx, chatId);
      const [created] = await tx
        .insert(messages)
        .values({ chatId, sequence, userId, author: "ai", inReplyToMessageId: questionId, ...content })
        .returning();
      return toMessage(created!);
    });
  }
}

/** Makes other writers of this chat wait until the transaction ends. */
async function lockChat(tx: Database, userId: string, chatId: string): Promise<void> {
  const locked = await tx
    .select({ id: chats.id })
    .from(chats)
    .innerJoin(chatMembers, eq(chatMembers.chatId, chats.id))
    .where(isMember(userId, chatId))
    .for("update", { of: chats });
  if (locked.length === 0) throw chatNotFound();
}

async function nextSequence(tx: Database, chatId: string): Promise<number> {
  const [chat] = await tx
    .update(chats)
    .set({ lastSequence: sql`${chats.lastSequence} + 1` })
    .where(eq(chats.id, chatId))
    .returning();
  return chat!.lastSequence;
}

function toMessage(row: typeof messages.$inferSelect): ChatMessage {
  const { id, chatId, sequence, userId, text } = row;
  const base = { id, chatId, sequence, userId, text, createdAt: row.createdAt.toISOString() };
  if (row.author === "human") {
    return {
      ...base,
      author: "human",
      clientMessageId: row.clientMessageId!,
      mode: row.mode!,
      contextStrategy: row.contextStrategy,
    };
  }
  return {
    ...base,
    author: "ai",
    inReplyToMessageId: row.inReplyToMessageId!,
    provider: row.provider!,
    status: row.status!,
    errorKind: row.errorKind,
  };
}
