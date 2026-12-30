// Messages between the app and the bridge, one JSON object per line.
import type { ErrorKind, ModelOption, ModelSettings, ProviderEvent, ProviderName } from "./provider.ts";

/** A question and the AI answer to it. */
export interface Exchange {
  id: string;
  question: string;
  answer: string;
  status: "streaming" | "done" | "stopped" | "error";
  error?: { kind: ErrorKind; message: string };
}

export interface Chat extends ModelSettings {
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
  | { type: "listModels"; provider: ProviderName }
  | {
      type: "send";
      requestId: string;
      chatId: string;
      provider: ProviderName;
      prompt: string;
      settings: ModelSettings;
    }
  | { type: "cancel"; requestId: string };

export type BridgeMessage =
  | { type: "chats"; chats: Chat[] }
  /** Empty if the CLI could not be asked, for example because it is not installed. */
  | { type: "models"; provider: ProviderName; models: ModelOption[] }
  | { type: "event"; requestId: string; event: ProviderEvent }
  /** A command other than "send" failed. */
  | { type: "failure"; message: string };
