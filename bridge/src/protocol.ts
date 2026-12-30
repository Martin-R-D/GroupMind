// Messages between the app and the bridge, one JSON object per line.
import type { ModelOption, ModelSettings, ProviderEvent, ProviderName } from "./provider.ts";

export type BridgeCommand =
  /** Forgets the AI sessions of a chat. */
  | { type: "deleteChat"; userId: string; chatId: string }
  | { type: "listModels"; provider: ProviderName }
  | {
      type: "send";
      requestId: string;
      userId: string;
      chatId: string;
      provider: ProviderName;
      prompt: string;
      settings: ModelSettings;
    }
  | { type: "cancel"; requestId: string };

export type BridgeMessage =
  /** Empty if the CLI could not be asked, for example because it is not installed. */
  | { type: "models"; provider: ProviderName; models: ModelOption[] }
  | { type: "event"; requestId: string; event: ProviderEvent }
  /** A command other than "send" failed. */
  | { type: "failure"; message: string };
