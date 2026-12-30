import type { LimitWindow } from "../../../bridge/src/limits.ts";
import type { ErrorKind, ModelOption, ModelSettings, ProviderEvent, ProviderName } from "../../../bridge/src/provider.ts";
import type { ChatMessage, ChatSettings, ChatSummary, HistoryPage } from "../../../server/src/protocol.ts";

/** A question and the AI answer to it, which are two messages on the server. */
export interface Exchange {
  /** Also the clientMessageId of the question. */
  id: string;
  /** Place of the question in the chat. Unknown until it is loaded from the server. */
  sequence?: number;
  question: string;
  answer: string;
  status: "streaming" | "done" | "stopped" | "error";
  error?: { kind: ErrorKind; message: string };
  /** The answer is only visible until the app closes. */
  notSaved?: boolean;
}

export interface Chat extends ModelSettings {
  id: string;
  title: string;
  provider: ProviderName;
  updatedAt: number;
  /** No question yet: not saved and not listed. */
  draft: boolean;
  exchanges: Exchange[];
  history: "unloaded" | "loading" | "loaded" | "failed";
  hasEarlier: boolean;
}

export interface State {
  list: "loading" | "loaded" | "failed";
  /** The bridge stopped, so nothing can be asked. */
  disconnected: boolean;
  /** Newest first. */
  chats: Chat[];
  activeId: string;
  models: Record<ProviderName, ModelOption[]>;
  /** Known after the first answer of each AI. */
  limits: Record<ProviderName, LimitWindow[]>;
}

export type Action =
  | { type: "listing" }
  | { type: "listed"; chats: ChatSummary[] }
  | { type: "listFailed" }
  | { type: "historyLoading"; chatId: string }
  | { type: "history"; chatId: string; page: HistoryPage }
  | { type: "historyFailed"; chatId: string }
  | { type: "answerNotSaved"; chatId: string; exchangeId: string }
  | { type: "disconnected" }
  | { type: "newChat"; id: string }
  | { type: "open"; chatId: string }
  | { type: "setProvider"; chatId: string; provider: ProviderName }
  | { type: "models"; provider: ProviderName; models: ModelOption[] }
  | { type: "setModelSettings"; chatId: string; settings: ModelSettings }
  | { type: "rename"; chatId: string; title: string }
  | { type: "delete"; chatId: string; draftId: string }
  | { type: "ask"; chatId: string; exchangeId: string; question: string; now: number }
  | { type: "events"; events: { requestId: string; event: ProviderEvent }[] };

const draft = (id: string, provider: ProviderName = "claude", settings: ModelSettings = {}): Chat => ({
  id, provider, ...settings, title: "New chat", updatedAt: 0,
  draft: true, exchanges: [], history: "loaded", hasEarlier: false,
});

export const modelSettings = ({ model, effort }: ModelSettings): ModelSettings => ({ model, effort });

export const chatSettings = ({ title, provider, model, effort }: ChatSettings): ChatSettings => ({
  title, provider, model, effort,
});

/** Earlier history starts before this. */
export const earliestSequence = (chat: Chat) => chat.exchanges.find((exchange) => exchange.sequence)?.sequence;

export const initialState = (draftId: string): State => ({
  list: "loading",
  disconnected: false,
  chats: [draft(draftId)],
  activeId: draftId,
  models: { claude: [], codex: [] },
  limits: { claude: [], codex: [] },
});

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "listing":
      return { ...state, list: "loading" };
    case "listFailed":
      return { ...state, list: "failed" };
    case "listed": {
      // Chats that are already here can be newer, for example with a question that was just asked
      const known = new Set(state.chats.map((chat) => chat.id));
      const listed = action.chats.filter((chat) => !known.has(chat.id)).map(fromSummary);
      return { ...state, list: "loaded", chats: sortChats([...state.chats, ...listed]) };
    }
    case "historyLoading":
      return updateChat(state, action.chatId, (chat) => ({ ...chat, history: "loading" }));
    case "historyFailed":
      return updateChat(state, action.chatId, (chat) => ({ ...chat, history: "failed" }));
    case "history":
      return updateChat(state, action.chatId, (chat) => {
        const known = new Set(chat.exchanges.map((exchange) => exchange.id));
        const earlier = toExchanges(action.page.messages).filter((exchange) => !known.has(exchange.id));
        const { hasEarlier } = action.page;
        return { ...chat, history: "loaded", hasEarlier, exchanges: [...earlier, ...chat.exchanges] };
      });
    case "answerNotSaved":
      return updateChat(state, action.chatId, (chat) => ({
        ...chat,
        exchanges: chat.exchanges.map((e) => (e.id === action.exchangeId ? { ...e, notSaved: true } : e)),
      }));
    case "disconnected": {
      const error = { kind: "failed" as const, message: "The connection to the AI was lost." };
      return {
        ...state,
        disconnected: true,
        chats: state.chats.map((chat) => settle(chat, { status: "error", error })),
      };
    }
    case "newChat": {
      const existing = state.chats.find((chat) => chat.draft);
      if (existing) return { ...state, activeId: existing.id };
      const open = state.chats.find((chat) => chat.id === state.activeId);
      const chat = open ? draft(action.id, open.provider, modelSettings(open)) : draft(action.id);
      return { ...state, activeId: action.id, chats: [chat, ...state.chats] };
    }
    case "open":
      return { ...state, activeId: action.chatId };
    case "setProvider":
      // Models of one AI do not exist in the other
      return updateChat(state, action.chatId, (chat) => draft(chat.id, action.provider));
    case "models":
      return { ...state, models: { ...state.models, [action.provider]: action.models } };
    case "setModelSettings":
      return updateChat(state, action.chatId, (chat) => ({ ...chat, ...action.settings }));
    case "rename":
      return updateChat(state, action.chatId, (chat) => ({ ...chat, title: action.title }));
    case "delete": {
      const chats = state.chats.filter((chat) => chat.id !== action.chatId);
      const next = { ...state, chats };
      return state.activeId === action.chatId ? reducer(next, { type: "newChat", id: action.draftId }) : next;
    }
    case "ask": {
      const next = updateChat(state, action.chatId, (chat) => {
        const exchange: Exchange = {
          id: action.exchangeId, question: action.question, answer: "", status: "streaming",
        };
        return {
          ...chat,
          draft: false,
          title: chat.draft ? titleFrom(action.question) : chat.title,
          updatedAt: action.now,
          // Asking again after an error replaces the failed attempt
          exchanges: [...chat.exchanges.filter((e) => e !== failedAttempt(chat, action.question)), exchange],
        };
      });
      return { ...next, chats: sortChats(next.chats) };
    }
    case "events":
      return action.events.reduce(applyEvent, state);
  }
}

const sortChats = (chats: Chat[]) => chats.toSorted((a, b) => b.updatedAt - a.updatedAt);

const fromSummary = (chat: ChatSummary): Chat => ({
  ...chat, updatedAt: Date.parse(chat.updatedAt), draft: false, exchanges: [], history: "unloaded", hasEarlier: false,
});

const ERROR_KINDS: readonly string[] = ["not_installed", "not_logged_in", "limit_reached", "session_lost"];

function toExchanges(messages: ChatMessage[]): Exchange[] {
  const answers = new Map(messages.flatMap((m) => (m.author === "ai" ? [[m.inReplyToMessageId, m] as const] : [])));
  return messages.flatMap((message) => {
    if (message.author !== "human") return [];
    const answer = answers.get(message.id);
    const exchange: Exchange = {
      id: message.clientMessageId,
      sequence: message.sequence,
      question: message.text,
      answer: answer?.text ?? "",
      // Without an answer the app was closed before the AI finished
      status: answer?.status ?? "stopped",
    };
    if (answer?.status === "error") {
      exchange.error = ERROR_KINDS.includes(answer.errorKind!)
        ? { kind: answer.errorKind as ErrorKind, message: "" }
        : { kind: "failed", message: "The AI couldn't answer." };
    }
    return [exchange];
  });
}

function applyEvent(state: State, { requestId, event }: { requestId: string; event: ProviderEvent }): State {
  const chat = state.chats.find((c) => c.exchanges.at(-1)?.id === requestId);
  const exchange = chat?.exchanges.at(-1);
  if (chat && event.type === "limits") {
    // An update can contain only some windows
    const changed = new Set(event.windows.map((window) => window.id));
    const kept = state.limits[chat.provider].filter((window) => !changed.has(window.id));
    return { ...state, limits: { ...state.limits, [chat.provider]: [...kept, ...event.windows] } };
  }
  if (!chat || exchange?.status !== "streaming") return state;

  const update = (changes: Partial<Exchange>) =>
    updateChat(state, chat.id, (c) => ({
      ...c,
      exchanges: [...c.exchanges.slice(0, -1), { ...exchange, ...changes }],
    }));

  switch (event.type) {
    case "session.started":
    case "limits":
      return state;
    case "text.delta":
      return update({ answer: exchange.answer + event.text });
    case "message.done":
      return update({ answer: event.fullText, status: "done" });
    case "error":
      return event.kind === "cancelled"
        ? update({ status: "stopped" })
        : update({ status: "error", error: { kind: event.kind, message: event.message } });
  }
}

function settle(chat: Chat, changes: Partial<Exchange>): Chat {
  if (chat.exchanges.at(-1)?.status !== "streaming") return chat;
  return { ...chat, exchanges: [...chat.exchanges.slice(0, -1), { ...chat.exchanges.at(-1)!, ...changes }] };
}

/** The last exchange, if it failed and the same question is asked again. */
export function failedAttempt(chat: Chat, question: string): Exchange | undefined {
  const last = chat.exchanges.at(-1);
  return last?.status === "error" && last.question === question ? last : undefined;
}

function updateChat(state: State, chatId: string, update: (chat: Chat) => Chat): State {
  return { ...state, chats: state.chats.map((chat) => (chat.id === chatId ? update(chat) : chat)) };
}

export function titleFrom(question: string): string {
  const line = question.trim().split("\n")[0]!;
  if (line.length <= 40) return line;
  const cut = line.slice(0, 40);
  return (cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut) + "...";
}
