import type { LimitWindow } from "./limits.ts";
import { CANCELLED, CliProcess, errorEvent, WRONG_SESSION } from "./cli-process.ts";
import type {
  ModelOption,
  ModelSettings,
  Provider,
  ProviderEvent,
  ProviderName,
  SendOptions,
  Usage,
} from "./provider.ts";

/** What a subclass extracts from one line of CLI output. */
export type CliEvent =
  | { type: "session"; sessionId: string }
  | { type: "text"; text: string }
  | { type: "limits"; windows: LimitWindow[] }
  | { type: "done"; usage: Usage }
  | { type: "error"; message: string };

/** Base for CLIs that run once per message: prompt in through stdin, JSON lines out. */
export abstract class CliProvider implements Provider {
  abstract readonly name: ProviderName;
  protected readonly command: string;

  /** @param command CLI name looked up on PATH, or a full path to it. */
  constructor(command: string) {
    this.command = command;
  }

  /** Command-line flags. The prompt itself is sent through stdin. */
  protected abstract buildArgs(settings: ModelSettings, sessionId?: string): string[];

  /** Translates one JSON line. Unknown events must return an empty array. */
  protected abstract parseLine(line: any): CliEvent[];

  abstract listModels(cwd: string): Promise<ModelOption[]>;

  protected formatPrompt(prompt: string): string {
    return prompt;
  }

  protected extraEnv(): Record<string, string> {
    return {};
  }

  async *send(prompt: string, { cwd, sessionId, signal, ...settings }: SendOptions): AsyncGenerator<ProviderEvent> {
    if (signal?.aborted) {
      yield CANCELLED;
      return;
    }

    const cli = new CliProcess(this.command, this.buildArgs(settings, sessionId), cwd, this.extraEnv());
    const abort = () => cli.kill();
    signal?.addEventListener("abort", abort, { once: true });
    cli.write(this.formatPrompt(prompt));
    cli.endInput();

    let fullText = "";
    let usage: Usage | undefined;
    let failure: string | undefined;

    try {
      for await (const line of cli.lines()) {
        for (const event of this.parseLine(line)) {
          if (event.type === "session") {
            if (sessionId && event.sessionId !== sessionId) {
              yield WRONG_SESSION;
              return;
            }
            yield { type: "session.started", sessionId: event.sessionId };
          } else if (event.type === "text") {
            fullText += event.text;
            yield { type: "text.delta", text: event.text };
          } else if (event.type === "limits") {
            yield { type: "limits", windows: event.windows };
          } else if (event.type === "done") {
            usage = event.usage;
          } else {
            failure = event.message;
          }
        }
      }
      await cli.closed;
    } finally {
      signal?.removeEventListener("abort", abort);
      cli.kill();
      await cli.closed;
    }

    if (usage && !failure) yield { type: "message.done", fullText, usage };
    else if (signal?.aborted) yield CANCELLED;
    else yield failure ? errorEvent(failure) : cli.exitError();
  }
}
