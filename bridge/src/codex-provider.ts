import { CliProvider, SYSTEM_PROMPT, type CliEvent } from "./cli-provider.ts";

// Codex has no single "no tools" flag. Unknown features are ignored by other versions.
const DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "view_image",
  "image_generation",
  "apps",
  "plugins",
  "hooks",
  "goals",
  "multi_agent",
  "browser_use",
  "in_app_browser",
  "computer_use",
];

export class CodexProvider extends CliProvider {
  readonly name = "codex";

  constructor(command = "codex") {
    super(command);
  }

  protected buildArgs(sessionId?: string): string[] {
    const args = [
      "exec",
      ...(sessionId ? ["resume"] : []),
      "--json",
      "--skip-git-repo-check",
      "--ignore-user-config",
      // "exec resume" has no --sandbox flag, so it is set through the config
      "-c", "sandbox_mode=read-only",
      "-c", "web_search=disabled",
      "-c", "project_doc_max_bytes=0",
      "-c", `developer_instructions=${SYSTEM_PROMPT}`,
      ...DISABLED_FEATURES.flatMap((feature) => ["-c", `features.${feature}=false`]),
    ];
    if (sessionId) args.push(sessionId);
    args.push("-"); // read the prompt from stdin
    return args;
  }

  protected parseLine(line: any): CliEvent[] {
    if (line.type === "thread.started") {
      return [{ type: "session", sessionId: line.thread_id }];
    }
    // "codex exec" has no token deltas, each message arrives whole
    if (line.type === "item.completed" && line.item.type === "agent_message") {
      return [{ type: "block", text: line.item.text }];
    }
    if (line.type === "turn.completed") {
      return [
        {
          type: "done",
          usage: { inputTokens: line.usage.input_tokens, outputTokens: line.usage.output_tokens },
        },
      ];
    }
    // Top-level "error" events are skipped: they include retries that later succeed
    if (line.type === "turn.failed") {
      return [{ type: "error", message: readableError(line.error.message) }];
    }
    return [];
  }
}

/** API errors arrive as a JSON string inside the message. */
function readableError(message: string): string {
  try {
    return JSON.parse(message).error.message ?? message;
  } catch {
    return message;
  }
}
