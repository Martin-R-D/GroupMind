import { CANCELLED, CliProcess, errorEvent, SYSTEM_PROMPT, WRONG_SESSION } from "./cli-process.ts";
import { ConnectionClosedError, JsonRpcClient, JsonRpcError } from "./json-rpc-client.ts";
import { toLimitWindow, type LimitWindow } from "./limits.ts";
import type { ModelOption, ModelSettings, Provider, ProviderEvent, SendOptions, Usage } from "./provider.ts";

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

const SHUTDOWN_TIMEOUT_MS = 3000;

/** Runs "codex app-server", because "codex exec" cannot stream text as it is generated. */
export class CodexProvider implements Provider {
  readonly name = "codex";
  private readonly command: string;

  /** @param command CLI name looked up on PATH, or a full path to it. */
  constructor(command = "codex") {
    this.command = command;
  }

  async *send(prompt: string, { cwd, sessionId, signal, ...choices }: SendOptions): AsyncGenerator<ProviderEvent> {
    if (signal?.aborted) {
      yield CANCELLED;
      return;
    }

    const cli = new CliProcess(this.command, ["app-server"], cwd);
    const rpc = new JsonRpcClient(cli);
    let killTimer: NodeJS.Timeout | undefined;
    const killSoon = () => (killTimer ??= setTimeout(() => cli.kill(), SHUTDOWN_TIMEOUT_MS));

    let activeTurn: { threadId: string; turnId: string } | undefined;
    const abort = () => {
      if (!activeTurn) return cli.kill();
      rpc.request("turn/interrupt", activeTurn).catch(() => {});
      killSoon();
    };
    signal?.addEventListener("abort", abort, { once: true });

    let fullText = "";
    let lastItemId: string | undefined;
    const usage: Usage = { inputTokens: 0, outputTokens: 0 };
    let finished: any;
    let rpcError: JsonRpcError | undefined;

    try {
      await initialize(rpc);
      const settings = await chatSettings(rpc, cwd, choices);
      const { thread } = sessionId
        ? await rpc.request("thread/resume", { ...settings, threadId: sessionId, excludeTurns: true })
        : await rpc.request("thread/start", settings);
      if (sessionId && thread.id !== sessionId) {
        yield WRONG_SESSION;
        return;
      }
      yield { type: "session.started", sessionId: thread.id };

      const { turn } = await rpc.request("turn/start", {
        threadId: thread.id,
        input: [{ type: "text", text: prompt, text_elements: [] }],
        environments: [], // no access to the file system or a terminal
      });
      activeTurn = { threadId: thread.id, turnId: turn.id };
      if (signal?.aborted) abort();

      for await (const { method, params } of rpc.notifications) {
        if (method === "item/agentMessage/delta" && params.turnId === turn.id) {
          // One answer can consist of several messages
          const text = lastItemId && lastItemId !== params.itemId ? "\n\n" + params.delta : params.delta;
          lastItemId = params.itemId;
          fullText += text;
          yield { type: "text.delta", text };
        } else if (method === "account/rateLimits/updated") {
          const windows = toLimitWindows(params.rateLimits);
          if (windows.length > 0) yield { type: "limits", windows };
        } else if (method === "thread/tokenUsage/updated" && params.turnId === turn.id) {
          usage.inputTokens += params.tokenUsage.last.inputTokens;
          usage.outputTokens += params.tokenUsage.last.outputTokens;
        } else if (method === "turn/completed" && params.turn.id === turn.id) {
          finished = params.turn;
          break;
        }
      }
    } catch (error) {
      if (error instanceof JsonRpcError) rpcError = error;
      else if (!(error instanceof ConnectionClosedError)) throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
      if (finished) {
        // Closing the input lets Codex save the session before it exits
        cli.endInput();
        killSoon();
      } else {
        cli.kill();
      }
      await cli.closed;
      clearTimeout(killTimer);
    }

    if (finished?.status === "completed") yield { type: "message.done", fullText, usage };
    else if (signal?.aborted) yield CANCELLED;
    else if (finished) yield turnError(finished.error);
    else yield rpcError ? errorEvent(rpcError.message) : cli.exitError();
  }

  async listModels(cwd: string): Promise<ModelOption[]> {
    const cli = new CliProcess(this.command, ["app-server"], cwd);
    const rpc = new JsonRpcClient(cli);
    try {
      await initialize(rpc);
      const { data } = await rpc.request("model/list", {});
      return data
        .filter((model: any) => !model.hidden)
        .map((model: any) => ({
          id: model.model,
          label: model.displayName,
          description: model.description,
          isDefault: model.isDefault,
          efforts: model.supportedReasoningEfforts.map((effort: any) => effort.reasoningEffort),
        }));
    } finally {
      cli.kill();
      await cli.closed;
    }
  }
}

async function initialize(rpc: JsonRpcClient): Promise<void> {
  await rpc.request("initialize", {
    clientInfo: { name: "groupmind", title: "GroupMind", version: "0.1.0" },
    capabilities: { experimentalApi: true, requestAttestation: false }, // for "environments"
  });
  rpc.notify("initialized");
}

/** Plain chat: chosen or default model, no tools and nothing from the user's own Codex config. */
async function chatSettings(rpc: JsonRpcClient, cwd: string, choices: ModelSettings): Promise<object> {
  const [models, { config }] = await Promise.all([
    rpc.request("model/list", {}),
    rpc.request("config/read", { includeLayers: false, cwd }),
  ]);
  const model = models.data.find((entry: any) => (choices.model ? entry.model === choices.model : entry.isDefault));
  // MCP servers can only be turned off one by one
  const mcpServers = Object.keys(config.mcp_servers ?? {}).map((name) => [name, { enabled: false }]);

  return {
    cwd,
    model: choices.model ?? model?.model,
    modelProvider: "openai",
    sandbox: "read-only",
    approvalPolicy: "never",
    developerInstructions: SYSTEM_PROMPT,
    config: {
      model_reasoning_effort: choices.effort ?? model?.defaultReasoningEffort,
      web_search: "disabled",
      project_doc_max_bytes: 0,
      features: Object.fromEntries(DISABLED_FEATURES.map((feature) => [feature, false])),
      mcp_servers: Object.fromEntries(mcpServers),
    },
  };
}

/** Codex sends a short and a long window, each with its length in minutes. Missing ones did not change. */
function toLimitWindows({ primary, secondary }: any): LimitWindow[] {
  const windows = [
    [primary, "Short limit"],
    [secondary, "Long limit"],
  ] as const;
  return windows
    .filter(([window]) => window)
    .map(([window, name]) =>
      toLimitWindow({
        durationMinutes: window.windowDurationMins ?? undefined,
        name,
        usedPercent: window.usedPercent,
        resetsAtSeconds: window.resetsAt ?? undefined,
      }),
    );
}

function turnError(error: any): ProviderEvent {
  const message = readableError(error?.message ?? "Codex stopped without an answer");
  if (error?.codexErrorInfo === "usageLimitExceeded") return { type: "error", kind: "limit_reached", message };
  if (error?.codexErrorInfo === "unauthorized") return { type: "error", kind: "not_logged_in", message };
  return errorEvent(message);
}

/** API errors arrive as a JSON string inside the message. */
function readableError(message: string): string {
  try {
    return JSON.parse(message).error.message ?? message;
  } catch {
    return message;
  }
}
