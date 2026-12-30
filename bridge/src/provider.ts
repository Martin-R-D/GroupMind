import type { LimitWindow } from "./limits.ts";

export type ProviderName = "claude" | "codex";

export type ErrorKind =
  | "not_installed"
  | "not_logged_in"
  | "limit_reached"
  | "session_lost"
  | "cancelled"
  | "failed";

/** Tokens used by this answer. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export type ProviderEvent =
  | { type: "session.started"; sessionId: string }
  | { type: "text.delta"; text: string }
  /** How much of the plan's limits is used. May contain only the windows that changed. */
  | { type: "limits"; windows: LimitWindow[] }
  | { type: "message.done"; fullText: string; usage: Usage }
  | { type: "error"; kind: ErrorKind; message: string };

/** A model the person's account can use. */
export interface ModelOption {
  id: string;
  label: string;
  description: string;
  /** Used when no model is chosen. */
  isDefault: boolean;
  /** Effort levels from lowest to highest. Empty if the model has none. */
  efforts: string[];
}

/** Choices of the person for one chat. The account's defaults are used for anything omitted. */
export interface ModelSettings {
  model?: string;
  effort?: string;
}

export interface SendOptions extends ModelSettings {
  /** Working directory of the chat. Must exist. */
  cwd: string;
  /** Session to continue. A new one is started when omitted. */
  sessionId?: string;
  /** Aborting stops the answer and ends the stream with a "cancelled" error. */
  signal?: AbortSignal;
}

export interface Provider {
  readonly name: ProviderName;
  /** Streams one answer. Always ends with exactly one "message.done" or "error". */
  send(prompt: string, options: SendOptions): AsyncGenerator<ProviderEvent>;
  /** Asks the CLI, so the list matches its version and the account. Uses no tokens. */
  listModels(cwd: string): Promise<ModelOption[]>;
}
