import { SYSTEM_PROMPT } from "./cli-process.ts";
import { CliProvider, type CliEvent } from "./cli-provider.ts";

export class ClaudeProvider extends CliProvider {
  readonly name = "claude";

  constructor(command = "claude") {
    super(command);
  }

  protected buildArgs(sessionId?: string): string[] {
    const args = [
      "-p",
      "--output-format", "stream-json",
      "--verbose",
      "--include-partial-messages",
      // Plain chat: no tools, MCP servers, skills, CLAUDE.md or user settings
      "--tools", "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--setting-sources", "",
      "--system-prompt", SYSTEM_PROMPT,
    ];
    if (sessionId) args.push("--resume", sessionId);
    return args;
  }

  protected override extraEnv(): Record<string, string> {
    return {
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      // Otherwise "@path" in a message reads that local file, even with all tools off
      CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
    };
  }

  // A leading "/" would be run as a command instead of being answered
  protected override formatPrompt(prompt: string): string {
    return prompt.startsWith("/") ? "\n" + prompt : prompt;
  }

  protected parseLine(line: any): CliEvent[] {
    if (line.type === "system" && line.subtype === "init") {
      return [{ type: "session", sessionId: line.session_id }];
    }
    if (line.type === "stream_event" && line.event.delta?.type === "text_delta") {
      return [{ type: "text", text: line.event.delta.text }];
    }
    if (line.type === "result") {
      if (line.is_error) {
        return [{ type: "error", message: line.result || line.errors?.join("\n") || line.subtype }];
      }
      const { usage } = line;
      return [
        {
          type: "done",
          usage: {
            inputTokens:
              usage.input_tokens +
              (usage.cache_creation_input_tokens ?? 0) +
              (usage.cache_read_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
          },
        },
      ];
    }
    return [];
  }
}
