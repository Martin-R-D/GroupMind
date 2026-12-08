import assert from "node:assert/strict";
import { test } from "node:test";
import { initialState, reducer, saveKey, type Action, type State } from "../src/lib/state.ts";

const run = (actions: Action[], state: State = initialState("a")) => actions.reduce(reducer, state);
const ask = (chatId: string, exchangeId: string, question = "Hi", now = 1): Action => ({
  type: "ask", chatId, exchangeId, question, now,
});
const events = (requestId: string, ...list: any[]): Action => ({
  type: "events", events: list.map((event) => ({ requestId, event })),
});
const delta = (text: string) => ({ type: "text.delta", text });
const failed = { type: "error", kind: "failed", message: "boom" };
const chat = (state: State, id: string) => state.chats.find((c) => c.id === id)!;

test("streams an answer into the chat that asked, also when another one is open", () => {
  const state = run([ask("a", "1"), { type: "newChat", id: "b" }, ask("b", "2"), events("1", delta("Hel"), delta("lo"))]);
  assert.equal(state.activeId, "b");
  assert.equal(chat(state, "a").exchanges[0]!.answer, "Hello");
  assert.equal(chat(state, "b").exchanges[0]!.answer, "");
  const done = run([events("1", { type: "message.done", fullText: "Hello", usage: {} })], state);
  assert.equal(chat(done, "a").exchanges[0]!.status, "done");
});

test("stopping keeps the partial answer and ignores late text", () => {
  const state = run([ask("a", "1"), events("1", delta("Hel"), { type: "error", kind: "cancelled" }, delta("lo"))]);
  assert.deepEqual(chat(state, "a").exchanges, [{ id: "1", question: "Hi", answer: "Hel", status: "stopped" }]);
});

test("trying again replaces the failed attempt", () => {
  const state = run([ask("a", "1"), events("1", failed), ask("a", "2")]);
  assert.deepEqual(chat(state, "a").exchanges.map((e) => e.id), ["2"]);
  const other = run([ask("a", "1"), events("1", failed), ask("a", "2", "Something else")]);
  assert.deepEqual(chat(other, "a").exchanges.map((e) => e.id), ["1", "2"]);
});

test("the title comes from the first question only", () => {
  const long = "Plan a two day hiking trip in the Rila mountains\nwith friends";
  const state = run([ask("a", "1", long), ask("a", "2", "Other")]);
  assert.equal(chat(state, "a").title, "Plan a two day hiking trip in the Rila...");
});

test("only one empty chat exists, and it keeps the last used AI", () => {
  const state = run([{ type: "setProvider", chatId: "a", provider: "codex" }, ask("a", "1"), { type: "newChat", id: "b" }]);
  assert.equal(chat(state, "b").provider, "codex");
  const again = run([{ type: "open", chatId: "a" }, { type: "newChat", id: "c" }], state);
  assert.equal(again.activeId, "b");
});

test("a new chat keeps the chosen model and effort, another AI starts with its defaults", () => {
  const chosen = run([{ type: "setModelSettings", chatId: "a", settings: { model: "haiku", effort: "low" } }, ask("a", "1"), { type: "newChat", id: "b" }]);
  assert.deepEqual([chat(chosen, "b").model, chat(chosen, "b").effort], ["haiku", "low"]);
  const switched = run([{ type: "setProvider", chatId: "b", provider: "codex" }], chosen);
  assert.deepEqual([chat(switched, "b").provider, chat(switched, "b").model, chat(switched, "b").effort], ["codex", undefined, undefined]);
  assert.equal(chat(switched, "a").model, "haiku");
});

test("limits are kept per AI and an update replaces only its windows", () => {
  const window = (id: string, usedPercent: number) => ({ id, label: id, usedPercent });
  const limits = (...windows: object[]) => events("1", { type: "limits", windows });
  const state = run([ask("a", "1"), limits(window("5h", 3), window("week", 12)), limits(window("5h", 4))]);
  assert.deepEqual(state.limits.claude, [window("week", 12), window("5h", 4)]);
  assert.deepEqual(state.limits.codex, []);
  assert.equal(chat(state, "a").exchanges[0]!.status, "streaming");
});

test("deleting the open chat opens an empty one", () => {
  const state = run([ask("a", "1"), { type: "delete", chatId: "a", draftId: "b" }]);
  assert.deepEqual([state.activeId, state.chats.map((c) => c.id)], ["b", ["b"]]);
});

test("unfinished answers are stopped on load and failed when disconnected", () => {
  const { chats } = run([ask("a", "1")]);
  assert.equal(chat(run([{ type: "loaded", chats }], initialState("x")), "a").exchanges[0]!.status, "stopped");
  assert.equal(run([ask("a", "1"), { type: "disconnected" }]).chats[0]!.exchanges[0]!.status, "error");
});

test("chats are saved when asked, answered or renamed, but not for every piece", () => {
  const asked = run([ask("a", "1")]);
  const streaming = run([events("1", delta("Hi"))], asked);
  const done = run([events("1", { type: "message.done", fullText: "Hi", usage: {} })], streaming);
  const renamed = run([{ type: "rename", chatId: "a", title: "New" }], done);
  const otherModel = run([{ type: "setModelSettings", chatId: "a", settings: { model: "haiku" } }], renamed);
  const otherEffort = run([{ type: "setModelSettings", chatId: "a", settings: { effort: "low" } }], otherModel);
  const keys = [asked, streaming, done, renamed, otherModel, otherEffort].map((s) => saveKey(chat(s, "a")));
  assert.equal(keys[0], keys[1]);
  assert.equal(new Set(keys).size, 5);
});
