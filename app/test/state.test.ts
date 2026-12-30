import assert from "node:assert/strict";
import { test } from "node:test";
import { earliestSequence, initialState, reducer, type Action, type State } from "../src/lib/state.ts";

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

const summary = (id: string, updatedAt = "2026-12-30T10:00:00.000Z") => ({
  id, title: id, provider: "claude" as const, updatedAt,
});
const question = (n: number) => ({
  author: "human" as const, id: `m${n}`, clientMessageId: `e${n}`, sequence: n, text: `Q${n}`,
  chatId: "a", userId: "u", createdAt: "", mode: "ask_ai" as const, contextStrategy: "full" as const,
});
const answer = (n: number, to: number, changes: object = {}) => ({
  author: "ai" as const, id: `m${n}`, inReplyToMessageId: `m${to}`, sequence: n, text: `A${to}`,
  chatId: "a", userId: "u", createdAt: "", provider: "claude" as const, status: "done" as const, errorKind: null, ...changes,
});
const history = (messages: any[], hasEarlier = false): Action => ({ type: "history", chatId: "a", page: { messages, hasEarlier } });
const listed = run([{ type: "listed", chats: [summary("a")] }], initialState("x"));

test("listed chats join the ones that are already here, newest first", () => {
  const state = run([ask("x", "1", "Hi", Date.parse("2026-12-30T11:00:00Z")), {
    type: "listed", chats: [summary("a"), summary("b", "2026-12-30T12:00:00.000Z"), summary("x")],
  }], initialState("x"));
  assert.deepEqual(state.chats.map((c) => c.id), ["b", "x", "a"]);
  assert.equal(chat(state, "x").exchanges.length, 1);
  assert.deepEqual([chat(state, "a").history, chat(state, "a").draft], ["unloaded", false]);
});

test("saved messages become exchanges", () => {
  const messages = [
    question(1), answer(2, 1), question(3), answer(4, 3, { status: "error", errorKind: "limit_reached", text: "" }),
    question(5), answer(6, 5, { status: "error", errorKind: "from_the_future" }), question(7),
  ];
  const { exchanges } = chat(run([history(messages)], listed), "a");
  assert.deepEqual(exchanges.map((e) => [e.id, e.answer, e.status, e.error?.kind]), [
    ["e1", "A1", "done", undefined],
    ["e3", "", "error", "limit_reached"],
    ["e5", "A5", "error", "failed"],
    ["e7", "", "stopped", undefined], // the app was closed before the answer ended
  ]);
});

test("earlier messages are added above without duplicates", () => {
  const state = run([history([question(3), answer(4, 3)], true)], listed);
  assert.equal(earliestSequence(chat(state, "a")), 3);
  const all = chat(run([history([question(1), answer(2, 1), question(3), answer(4, 3)])], state), "a");
  assert.deepEqual([all.exchanges.map((e) => e.id), all.hasEarlier], [["e1", "e3"], false]);
});

test("trying a loaded question again keeps its ID, so it is not saved twice", () => {
  const failedAnswer = answer(2, 1, { status: "error", errorKind: "limit_reached" });
  const state = run([history([question(1), failedAnswer]), ask("a", "e1", "Q1")], listed);
  assert.deepEqual(chat(state, "a").exchanges.map((e) => [e.id, e.status]), [["e1", "streaming"]]);
});

test("an answer that cannot be saved is marked", () => {
  const state = run([ask("a", "1"), { type: "answerNotSaved", chatId: "a", exchangeId: "1" }]);
  assert.equal(chat(state, "a").exchanges[0]!.notSaved, true);
});

test("a running answer fails when the bridge stops", () => {
  assert.equal(run([ask("a", "1"), { type: "disconnected" }]).chats[0]!.exchanges[0]!.status, "error");
});
