import { CliProcess, SYSTEM_PROMPT } from "./cli-process.ts";
import { CliProvider, type CliEvent } from "./cli-provider.ts";
import { toLimitWindow } from "./limits.ts";
import type { ModelOption, ModelSettings } from "./provider.ts";

const BASE_ARGS = [
  "-p",
  "--output-format", "stream-json",
  "--verbose",
  // Plain chat: no tools, MCP servers, skills, CLAUDE.md or user settings
  "--tools", "",
  "--strict-mcp-config",
  "--disable-slash-commands",
  "--setting-sources", "",
];

export class ClaudeProvider extends CliProvider {
  readonly name = "claude";

  constructor(command = "claude") {
    super(command);
  }

  protected buildArgs({ model, effort }: ModelSettings, sessionId?: string): string[] {
    const args = [...BASE_ARGS, "--include-partial-messages", "--system-prompt", SYSTEM_PROMPT];
    if (model) args.push("--model", model);
    if (effort) args.push("--effort", effort);
    if (sessionId) args.push("--resume", sessionId);
    return args;
  }

  async listModels(cwd: string): Promise<ModelOption[]> {
    const cli = new CliProcess(this.command, [...BASE_ARGS, "--input-format", "stream-json"], cwd, this.extraEnv());
    cli.write(JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } }));
    cli.endInput();
    try {
      for await (const line of cli.lines()) {
        if (line.type === "control_response") return toModelOptions(line.response.response.models);
      }
      throw new Error("Claude Code did not list its models");
    } finally {
      cli.kill();
      await cli.closed;
    }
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
    if (line.type === "rate_limit_event" && line.rate_limit_info?.unifiedWindows) {
      return [{ type: "limits", windows: toLimitWindows(line.rate_limit_info.unifiedWindows) }];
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

/** The CLI lists "default" as an extra entry that points to one of the others. */
function toModelOptions(models: any[]): ModelOption[] {
  const fallback = models.find((model) => model.value === "default");
  const named = models.filter((model) => model !== fallback);
  const defaultModel = named.find((model) => model.resolvedModel && model.resolvedModel === fallback?.resolvedModel);
  return (defaultModel || !fallback ? named : models).map((model) => ({
    id: model.value,
    label: model.displayName,
    description: model.description,
    isDefault: model === (defaultModel ?? fallback),
    efforts: model.supportedEffortLevels ?? [],
  }));
}

const WINDOW_MINUTES: Record<string, number> = { five_hour: 5 * 60, seven_day: 7 * 24 * 60 };

/** Claude names its windows, for example "five_hour", and counts usage from 0 to 1. */
function toLimitWindows(windows: Record<string, any>) {
  return Object.entries(windows).map(([key, window]) =>
    toLimitWindow({
      durationMinutes: WINDOW_MINUTES[key],
      name: key[0]!.toUpperCase() + key.slice(1).replaceAll("_", " "),
      usedPercent: window.utilization * 100,
      resetsAtSeconds: window.resetsAt,
    }),
  );
}
