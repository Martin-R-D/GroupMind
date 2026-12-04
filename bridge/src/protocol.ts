// Messages between the app and the bridge, one JSON object per line.
import type { ErrorKind, ProviderEvent, ProviderName } from "./provider.ts";

/** A question and the AI answer to it. */
export interface Exchange {
  id: string;
  question: string;
  answer: string;
  status: "streaming" | "done" | "stopped" | "error";
  error?: { kind: ErrorKind; message: string };
}

export interface Chat {
  id: string;
  title: string;
  provider: ProviderName;
  updatedAt: number;
  exchanges: Exchange[];
}

export type BridgeCommand =
  | { type: "listChats" }
  | { type: "saveChat"; chat: Chat }
  | { type: "deleteChat"; chatId: string }
  | { type: "send"; requestId: string; chatId: string; provider: ProviderName; prompt: string }
  | { type: "cancel"; requestId: string };

export type BridgeMessage =
  | { type: "chats"; chats: Chat[] }
  | { type: "event"; requestId: string; event: ProviderEvent }
  /** A command other than "send" failed. */
  | { type: "failure"; message: string };
