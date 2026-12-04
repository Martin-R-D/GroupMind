export type ProviderName = "claude" | "codex";

export type ErrorKind =
  | "not_installed"
  | "not_logged_in"
  | "limit_reached"
  | "session_lost"
  | "cancelled"
  | "failed";

/** As reported by the CLI. Codex counts the whole session so far, Claude only this answer. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export type ProviderEvent =
  | { type: "session.started"; sessionId: string }
  | { type: "text.delta"; text: string }
  | { type: "message.done"; fullText: string; usage: Usage }
  | { type: "error"; kind: ErrorKind; message: string };

export interface SendOptions {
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
}
