// Types shared with the app. The messages are explained in docs/adr_001.md and docs/adr_002.md.

export type ProviderName = "claude" | "codex";
export type ContextStrategy = "full" | "summary" | "skip";
export type AnswerStatus = "done" | "stopped" | "error";

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface ChatSettings {
  title: string;
  provider: ProviderName;
  model?: string;
  effort?: string;
}

export interface ChatSummary extends ChatSettings {
  id: string;
  /** Time of the last question, ISO 8601. */
  updatedAt: string;
}

interface MessageBase {
  id: string;
  chatId: string;
  /** Order in the chat: 1, 2, 3 ... */
  sequence: number;
  createdAt: string;
  /** The author, or the person whose AI answered. Null if they deleted their account. */
  userId: string | null;
  text: string;
}

export interface HumanMessage extends MessageBase {
  author: "human";
  clientMessageId: string;
  mode: "human_only" | "ask_ai";
  contextStrategy: ContextStrategy | null;
}

export interface AiMessage extends MessageBase {
  author: "ai";
  inReplyToMessageId: string;
  provider: ProviderName;
  status: AnswerStatus;
  errorKind: string | null;
}

export type ChatMessage = HumanMessage | AiMessage;

export interface HistoryPage {
  /** Questions with their answers, oldest first. */
  messages: ChatMessage[];
  hasEarlier: boolean;
}

interface SubmitBase {
  schemaVersion: 1;
  /** The same for every retry of one message. */
  clientMessageId: string;
  chatId: string;
  clientSentAt: string;
  content: { type: "text"; text: string };
}

export type SubmitChatMessage =
  | (SubmitBase & { mode: "human_only" })
  | (SubmitBase & { mode: "ask_ai"; context: { strategy: ContextStrategy } });

export interface SubmitAccepted {
  ok: true;
  clientMessageId: string;
  messageId: string;
  acceptedAt: string;
  status: "published" | "queued";
}

export interface Answer {
  provider: ProviderName;
  status: AnswerStatus;
  text: string;
  errorKind?: string;
}

export type ErrorCode = "unauthorized" | "invalid" | "not_found" | "conflict" | "failed";

/** Body of every failed request. */
export interface Failure {
  ok: false;
  /** Only for a submitted message. */
  clientMessageId?: string;
  error: { code: ErrorCode; message: string; retryable: boolean };
}
