import type { ChildProcess } from "node:child_process";
import spawn from "cross-spawn";
import type { ErrorKind, ProviderEvent } from "./provider.ts";

// Passed as a command-line argument, so keep it on one line without shell characters.
export const SYSTEM_PROMPT =
  "You are an AI assistant in a group chat. Answer the message you are given. " +
  "You have no access to files, a terminal or any other tools.";

// With these set, the CLIs would bill an API account instead of the user's plan.
const API_KEY_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY"];

/** A running CLI that prints one JSON object per line. */
export class CliProcess {
  /** Resolves when the process is gone, also if it never started. */
  readonly closed: Promise<void>;
  private readonly command: string;
  private readonly child: ChildProcess;
  private spawnError?: NodeJS.ErrnoException;
  private stderr = "";

  constructor(command: string, args: string[], cwd: string, extraEnv: Record<string, string> = {}) {
    const env = { ...process.env, ...extraEnv };
    for (const name of API_KEY_VARS) delete env[name];

    this.command = command;
    this.child = spawn(command, args, { cwd, env, windowsHide: true });
    this.closed = new Promise((resolve) => {
      this.child.once("error", (error) => {
        this.spawnError = error;
        resolve();
      });
      this.child.once("close", () => resolve());
    });
    this.child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-4000);
    });
    // The CLI may exit before reading its input; exitError() reports why.
    this.child.stdin!.on("error", () => {});
  }

  write(text: string): void {
    this.child.stdin!.write(text);
  }

  endInput(): void {
    this.child.stdin!.end();
  }

  // Not node:readline, which also splits on U+2028/U+2029 - both are valid inside JSON strings.
  async *lines(): AsyncGenerator<any> {
    const stdout = this.child.stdout!.setEncoding("utf8");
    let buffer = "";
    for await (const chunk of stdout) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) yield* parseJson(line);
    }
    yield* parseJson(buffer);
  }

  kill(): void {
    const { child } = this;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === "win32") {
      // npm installs run through a .cmd shim, so the whole process tree has to go.
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      child.kill();
    }
  }

  /** Why the process ended without an answer. */
  exitError(): ProviderEvent {
    if (this.spawnError?.code === "ENOENT") {
      return { type: "error", kind: "not_installed", message: `${this.command} was not found` };
    }
    return errorEvent(
      this.spawnError?.message || this.stderr.trim() || `${this.command} exited without an answer`,
    );
  }
}

export const CANCELLED: ProviderEvent = { type: "error", kind: "cancelled", message: "Cancelled" };

export const WRONG_SESSION: ProviderEvent = {
  type: "error",
  kind: "session_lost",
  message: "The CLI opened a different session",
};

export function errorEvent(message: string): ProviderEvent {
  return { type: "error", kind: classifyError(message), message };
}

function classifyError(message: string): ErrorKind {
  if (/no conversation found|no rollout found/i.test(message)) return "session_lost";
  if (/not logged in|\/login|401 unauthorized|authenticat/i.test(message)) return "not_logged_in";
  if (/(usage|session|weekly|hour) limit|hit your .*limit/i.test(message)) return "limit_reached";
  return "failed";
}

function* parseJson(line: string): Generator<any> {
  if (!line.startsWith("{")) return; // CLIs sometimes print plain-text warnings
  try {
    yield JSON.parse(line);
  } catch {
    // Truncated line from a killed process
  }
}
