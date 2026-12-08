import type { Chat, Exchange } from "../../../bridge/src/protocol.ts";
import type { LimitWindow } from "../../../bridge/src/limits.ts";
import type { ModelOption, ModelSettings, ProviderEvent, ProviderName } from "../../../bridge/src/provider.ts";

export interface State {
  loaded: boolean;
  /** The bridge stopped, so nothing can be sent or saved. */
  disconnected: boolean;
  /** Newest first. A chat without messages is a draft: not saved and not listed. */
  chats: Chat[];
  activeId: string;
  models: Record<ProviderName, ModelOption[]>;
  /** Known after the first answer of each AI. */
  limits: Record<ProviderName, LimitWindow[]>;
}

export type Action =
  | { type: "loaded"; chats: Chat[] }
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
  id, provider, ...settings, title: "New chat", updatedAt: 0, exchanges: [],
});

export const modelSettings = ({ model, effort }: Chat): ModelSettings => ({ model, effort });

export const initialState = (draftId: string): State => ({
  loaded: false,
  disconnected: false,
  chats: [draft(draftId)],
  activeId: draftId,
  models: { claude: [], codex: [] },
  limits: { claude: [], codex: [] },
});

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "loaded": {
      // An answer cannot still be running if the app was closed in the meantime
      const chats = action.chats.map((chat) => settle(chat, { status: "stopped" }));
      const drafts = state.chats.filter((chat) => chat.exchanges.length === 0);
      return { ...state, loaded: true, chats: [...drafts, ...chats].sort((a, b) => b.updatedAt - a.updatedAt) };
    }
    case "disconnected": {
      const error = { kind: "failed" as const, message: "The connection to the AI was lost." };
      return {
        ...state,
        disconnected: true,
        chats: state.chats.map((chat) => settle(chat, { status: "error", error })),
      };
    }
    case "newChat": {
      const existing = state.chats.find((chat) => chat.exchanges.length === 0);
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
          title: chat.exchanges.length === 0 ? titleFrom(action.question) : chat.title,
          updatedAt: action.now,
          // Asking again after an error replaces the failed attempt
          exchanges: [...chat.exchanges.filter((e) => !isFailedAttempt(e, action.question, chat)), exchange],
        };
      });
      return { ...next, chats: next.chats.toSorted((a, b) => b.updatedAt - a.updatedAt) };
    }
    case "events":
      return action.events.reduce(applyEvent, state);
  }
}

/** Changes only when there is something new to save, not with every piece of a streaming answer. */
export function saveKey(chat: Chat): string {
  const last = chat.exchanges.at(-1);
  return JSON.stringify([chat.title, chat.updatedAt, modelSettings(chat), last?.id, last?.status]);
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

function isFailedAttempt(exchange: Exchange, question: string, chat: Chat): boolean {
  return exchange === chat.exchanges.at(-1) && exchange.status === "error" && exchange.question === question;
}

function updateChat(state: State, chatId: string, update: (chat: Chat) => Chat): State {
  return { ...state, chats: state.chats.map((chat) => (chat.id === chatId ? update(chat) : chat)) };
}

function titleFrom(question: string): string {
  const line = question.trim().split("\n")[0]!;
  if (line.length <= 40) return line;
  const cut = line.slice(0, 40);
  return (cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut) + "...";
}
