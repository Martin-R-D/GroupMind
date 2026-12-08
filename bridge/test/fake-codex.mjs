// Stands in for "codex app-server". The prompt is a JSON script of what the turn does.
// Only threads whose ID starts with "t-" exist.
import { createInterface } from "node:readline";

const send = (message) => console.log(JSON.stringify(message));
const requests = [];
let script;

const complete = (status, error = null) =>
  send({ method: "turn/completed", params: { threadId: "t-1", turn: { id: "turn-1", status, error } } });
const usage = (turnId, inputTokens, outputTokens) =>
  send({ method: "thread/tokenUsage/updated", params: { turnId, tokenUsage: { last: { inputTokens, outputTokens } } } });

function runTurn() {
  if (script.crash) {
    console.error(script.crash);
    process.exit(1);
  }
  for (const [itemId, text] of script.deltas ?? []) {
    const delta = text === "$REQUESTS" ? JSON.stringify(requests) : text;
    send({ method: "item/agentMessage/delta", params: { turnId: "turn-1", itemId, delta } });
  }
  for (const [input, output] of script.usage ?? []) usage("turn-1", input, output);
  for (const rateLimits of script.limits ?? []) send({ method: "account/rateLimits/updated", params: { rateLimits } });
  if (!script.hang) complete(script.error ? "failed" : "completed", script.error);
}

const handlers = {
  initialize: () => ({}),
  "model/list": () => ({
    data: [
      { model: "other", displayName: "Other", description: "About other", defaultReasoningEffort: "low", supportedReasoningEfforts: [] },
      {
        model: "default-model", displayName: "Default", description: "About default", isDefault: true,
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }, { reasoningEffort: "high" }],
      },
      { model: "secret", hidden: true },
    ],
  }),
  "config/read": () => ({ config: { model: "users-model", mcp_servers: { personal: { command: "x" } } } }),
  "thread/start": () => ({ thread: { id: "t-1" } }),
  "thread/resume": ({ threadId }) => {
    if (!threadId.startsWith("t-")) throw new Error(`no rollout found for thread id ${threadId}`);
    usage("old-turn", 1000, 1000); // Codex repeats the usage of the previous turn
    return { thread: { id: threadId === "t-mixed-up" ? "t-other" : threadId } };
  },
  "turn/start": ({ input }) => {
    script = JSON.parse(input[0].text);
    return { turn: { id: "turn-1" } };
  },
  "turn/interrupt": () => ({}),
};

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  requests.push(message);
  if (message.id === "approval") {
    if (message.error) runTurn();
  } else if (message.id !== undefined) {
    try {
      send({ id: message.id, result: handlers[message.method](message.params) });
    } catch (error) {
      send({ id: message.id, error: { code: -32600, message: error.message } });
    }
    // The turn only continues after the approval is refused
    if (message.method === "turn/start") send({ id: "approval", method: "item/commandExecution/requestApproval", params: {} });
    if (message.method === "turn/interrupt") complete("interrupted");
  }
}
