import type { ChildProcess } from "node:child_process";
import spawn from "cross-spawn";
import type {
  ErrorKind,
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
  /** A complete message. Separated from earlier text by a blank line. */
  | { type: "block"; text: string }
  | { type: "done"; usage: Usage }
  | { type: "error"; message: string };

// Passed as a command-line argument, so keep it on one line without shell characters.
export const SYSTEM_PROMPT =
  "You are an AI assistant in a group chat. Answer the message you are given. " +
  "You have no access to files, a terminal or any other tools.";

// With these set, the CLIs would bill an API account instead of the user's plan.
const API_KEY_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY"];

export abstract class CliProvider implements Provider {
  abstract readonly name: ProviderName;
  private readonly command: string;

  /** @param command CLI name looked up on PATH, or a full path to it. */
  constructor(command: string) {
    this.command = command;
  }

  /** Command-line flags. The prompt itself is sent through stdin. */
  protected abstract buildArgs(sessionId?: string): string[];

  /** Translates one JSON line. Unknown events must return an empty array. */
  protected abstract parseLine(line: any): CliEvent[];

  protected extraEnv(): Record<string, string> {
    return {};
  }

  async *send(prompt: string, { cwd, sessionId, signal }: SendOptions): AsyncGenerator<ProviderEvent> {
    if (signal?.aborted) {
      yield { type: "error", kind: "cancelled", message: "Cancelled" };
      return;
    }

    const env = { ...process.env, ...this.extraEnv() };
    for (const name of API_KEY_VARS) delete env[name];

    const child = spawn(this.command, this.buildArgs(sessionId), { cwd, env, windowsHide: true });
    let spawnError: NodeJS.ErrnoException | undefined;
    const closed = new Promise<void>((resolve) => {
      child.once("error", (error) => {
        spawnError = error;
        resolve();
      });
      child.once("close", () => resolve());
    });
    const abort = () => kill(child);
    signal?.addEventListener("abort", abort, { once: true });

    let stderr = "";
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-4000);
    });
    // The CLI may exit before reading its input; the exit itself is reported below.
    child.stdin!.on("error", () => {});
    child.stdin!.end(prompt);

    let fullText = "";
    let usage: Usage | undefined;
    let failure: string | undefined;

    try {
      for await (const json of readJsonLines(child.stdout!)) {
        for (const event of this.parseLine(json)) {
          if (event.type === "session") {
            if (sessionId && event.sessionId !== sessionId) {
              yield { type: "error", kind: "session_lost", message: "The CLI opened a different session" };
              return;
            }
            yield { type: "session.started", sessionId: event.sessionId };
          } else if (event.type === "text" || event.type === "block") {
            const text = event.type === "block" && fullText ? "\n\n" + event.text : event.text;
            fullText += text;
            yield { type: "text.delta", text };
          } else if (event.type === "done") {
            usage = event.usage;
          } else {
            failure = event.message;
          }
        }
      }
      await closed;
    } finally {
      signal?.removeEventListener("abort", abort);
      kill(child);
      await closed;
    }

    if (usage && !failure) {
      yield { type: "message.done", fullText, usage };
    } else if (signal?.aborted) {
      yield { type: "error", kind: "cancelled", message: "Cancelled" };
    } else if (spawnError?.code === "ENOENT") {
      yield { type: "error", kind: "not_installed", message: `${this.command} was not found` };
    } else {
      const message =
        failure || spawnError?.message || stderr.trim() || `${this.command} exited without an answer`;
      yield { type: "error", kind: classifyError(message), message };
    }
  }
}

// Not node:readline, which also splits on U+2028/U+2029 - both are valid inside JSON strings.
async function* readJsonLines(stdout: NodeJS.ReadableStream): AsyncGenerator<unknown> {
  stdout.setEncoding("utf8");
  let buffer = "";
  for await (const chunk of stdout) {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) yield* parseJson(line);
  }
  yield* parseJson(buffer);
}

function* parseJson(line: string): Generator<unknown> {
  if (!line.startsWith("{")) return; // CLIs sometimes print plain-text warnings
  try {
    yield JSON.parse(line);
  } catch {
    // Truncated line from a killed process
  }
}

function kill(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    // npm installs run through a .cmd shim, so the whole process tree has to go.
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    child.kill();
  }
}

function classifyError(message: string): ErrorKind {
  if (/no conversation found|no rollout found/i.test(message)) return "session_lost";
  if (/not logged in|\/login|401 unauthorized|authenticat/i.test(message)) return "not_logged_in";
  if (/(usage|session|weekly|hour) limit|hit your .*limit/i.test(message)) return "limit_reached";
  return "failed";
}
