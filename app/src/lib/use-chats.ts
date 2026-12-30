import { useEffect, useReducer, useRef, useState } from "react";
import type { ErrorKind, ModelSettings, ProviderEvent, ProviderName } from "../../../bridge/src/provider.ts";
import type { ChatSettings, User } from "../../../server/src/protocol.ts";
import { api, ApiError } from "./api.ts";
import { listenToBridge, sendToBridge } from "./bridge.ts";
import {
  chatSettings,
  earliestSequence,
  failedAttempt,
  initialState,
  modelSettings,
  reducer,
  titleFrom,
  type Chat,
  type Exchange,
} from "./state.ts";

const newId = () => crypto.randomUUID();

// Pieces of an answer are shown together, so fast streams do not render for every word
const RENDER_INTERVAL_MS = 30;

const LONGEST_RETRY_DELAY_MS = 16_000;

/** For answers, which cannot be asked for again. */
async function withRetries(task: () => Promise<unknown>): Promise<void> {
  for (let delay = 1000; ; delay *= 2) {
    try {
      await task();
      return;
    } catch (error) {
      if (!(error instanceof ApiError && error.retryable) || delay > LONGEST_RETRY_DELAY_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export function useChats(user: User, onSessionEnded: () => void) {
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState(newId()));
  const [listening, setListening] = useState(false);
  /** The last change that could not be saved. */
  const [notice, setNotice] = useState<string>();
  /** Settings of each chat as the server has them. */
  const savedSettings = useRef(new Map<string, string>());
  /** Requests of one chat run one after another, so a chat exists before its first message. */
  const queues = useRef(new Map<string, Promise<void>>());
  /** Exchanges whose question is on its way to the server. */
  const submitting = useRef(new Set<string>());
  /** Exchanges with a saved question and an answer that is not saved yet, with the ID of the question. */
  const unsavedAnswers = useRef(new Map<string, string>());

  /** False after signing out, when nothing may be sent in the name of the next person. */
  const signedIn = useRef(true);

  const post = (command: Parameters<typeof sendToBridge>[0]) =>
    sendToBridge(command).catch((error) => {
      console.error(error);
      dispatch({ type: "disconnected" });
    });

  const failed = (error: unknown) => {
    console.error(error);
    if (error instanceof ApiError && error.code === "unauthorized" && signedIn.current) onSessionEnded();
  };

  const enqueue = (chatId: string, task: () => Promise<void>) => {
    const next = (queues.current.get(chatId) ?? Promise.resolve())
      .then(() => (signedIn.current ? task() : undefined))
      .catch(failed);
    queues.current.set(chatId, next);
  };

  const saveSettings = async (chatId: string, settings: ChatSettings) => {
    const key = JSON.stringify(settings);
    if (savedSettings.current.get(chatId) === key) return;
    await api.saveChat(chatId, settings);
    savedSettings.current.set(chatId, key);
  };

  const changeSettings = (chat: Chat, changes: Partial<ChatSettings>) => {
    if (chat.draft) return; // saved with the first question
    const settings = { ...chatSettings(chat), ...changes };
    enqueue(chat.id, async () => {
      try {
        await saveSettings(chat.id, settings);
        setNotice(undefined);
      } catch (error) {
        setNotice(`"${settings.title}" was changed only here, because the server can't be reached.`);
        throw error;
      }
    });
  };

  const endWith = (exchangeId: string, kind: ErrorKind, message: string) =>
    dispatch({ type: "events", events: [{ requestId: exchangeId, event: { type: "error", kind, message } }] });

  const listChats = async () => {
    dispatch({ type: "listing" });
    try {
      const chats = await api.listChats();
      for (const chat of chats) savedSettings.current.set(chat.id, JSON.stringify(chatSettings(chat)));
      dispatch({ type: "listed", chats });
    } catch (error) {
      dispatch({ type: "listFailed" });
      failed(error);
    }
  };

  const loadHistory = async (chat: Chat) => {
    const before = earliestSequence(chat);
    dispatch({ type: "historyLoading", chatId: chat.id });
    try {
      dispatch({ type: "history", chatId: chat.id, page: await api.history(chat.id, before) });
    } catch (error) {
      dispatch({ type: "historyFailed", chatId: chat.id });
      failed(error);
    }
  };

  useEffect(() => {
    let pending: { requestId: string; event: ProviderEvent }[] = [];
    let timer: number | undefined;
    const flush = () => {
      const events = pending;
      pending = [];
      timer = undefined;
      dispatch({ type: "events", events });
    };

    const subscription = listenToBridge(
      (message) => {
        if (message.type === "models") {
          dispatch(message);
        } else if (message.type === "event") {
          pending.push(message);
          timer ??= window.setTimeout(flush, RENDER_INTERVAL_MS);
        } else {
          console.error(message.message);
        }
      },
      () => dispatch({ type: "disconnected" }),
    );
    void subscription.then(() => setListening(true));
    void listChats();

    return () => {
      signedIn.current = false;
      clearTimeout(timer);
      void subscription.then((stop) => stop());
    };
  }, []);

  const active = state.chats.find((chat) => chat.id === state.activeId)!;

  // Asked again for every opened chat until it works, in case the CLI gets installed meanwhile
  const { provider } = active;
  const modelsKnown = state.models[provider].length > 0;
  useEffect(() => {
    if (listening && !modelsKnown) void post({ type: "listModels", provider });
  }, [listening, modelsKnown, provider, state.activeId]);

  useEffect(() => {
    if (active.history === "unloaded") void loadHistory(active);
  }, [active.id, active.history]);

  // Saves every answer when it ends
  useEffect(() => {
    for (const { id: chatId, provider, exchanges } of state.chats) {
      const exchange = exchanges.at(-1);
      if (!exchange || exchange.status === "streaming") continue;
      const questionId = unsavedAnswers.current.get(exchange.id);
      if (!questionId) continue;
      unsavedAnswers.current.delete(exchange.id);
      const { answer: text, status, error } = exchange;
      enqueue(chatId, async () => {
        try {
          await withRetries(() => api.saveAnswer(questionId, { provider, status, text, errorKind: error?.kind }));
        } catch (error) {
          dispatch({ type: "answerNotSaved", chatId, exchangeId: exchange.id });
          throw error;
        }
      });
    }
  }, [state.chats]);

  const ask = (chat: Chat, question: string) => {
    const { id: chatId, provider } = chat;
    // Trying again keeps the ID, so the server does not save the question twice
    const exchangeId = failedAttempt(chat, question)?.id ?? newId();
    const now = new Date();
    const settings = { ...chatSettings(chat), ...(chat.draft && { title: titleFrom(question) }) };
    dispatch({ type: "ask", chatId, exchangeId, question, now: now.getTime() });
    submitting.current.add(exchangeId);

    enqueue(chatId, async () => {
      try {
        await saveSettings(chatId, settings);
        const { messageId } = await api.submit({
          schemaVersion: 1,
          clientMessageId: exchangeId,
          chatId,
          clientSentAt: now.toISOString(),
          mode: "ask_ai",
          content: { type: "text", text: question },
          context: { strategy: "full" },
        });
        if (!submitting.current.has(exchangeId)) return; // stopped meanwhile
        unsavedAnswers.current.set(exchangeId, messageId);
      } catch (error) {
        const refused = error instanceof ApiError && error.code === "invalid";
        endWith(exchangeId, "failed", refused ? "The server refused this message. It may be too long." : errorMessage(error));
        throw error;
      } finally {
        submitting.current.delete(exchangeId);
      }
      await post({
        type: "send", requestId: exchangeId, userId: user.id, chatId, provider, prompt: question,
        settings: modelSettings(chat),
      });
    });
  };

  const stop = (exchangeId: string) => {
    if (submitting.current.delete(exchangeId)) endWith(exchangeId, "cancelled", "Cancelled");
    else void post({ type: "cancel", requestId: exchangeId });
  };

  return {
    ...state,
    notice,
    retryList: listChats,
    loadHistory,
    ask,
    stop,
    stopAll: () => {
      const isRunning = (exchange?: Exchange) => exchange?.status === "streaming";
      for (const { exchanges } of state.chats) if (isRunning(exchanges.at(-1))) stop(exchanges.at(-1)!.id);
    },
    newChat: () => dispatch({ type: "newChat", id: newId() }),
    openChat: (chatId: string) => dispatch({ type: "open", chatId }),
    setProvider: (chatId: string, provider: ProviderName) => dispatch({ type: "setProvider", chatId, provider }),
    setModelSettings: (chat: Chat, settings: ModelSettings) => {
      dispatch({ type: "setModelSettings", chatId: chat.id, settings });
      changeSettings(chat, modelSettings(settings));
    },
    renameChat: (chat: Chat, title: string) => {
      dispatch({ type: "rename", chatId: chat.id, title });
      changeSettings(chat, { title });
    },
    deleteChat: (chat: Chat) =>
      enqueue(chat.id, async () => {
        try {
          // A chat that never reached the server is only removed here
          if (savedSettings.current.has(chat.id)) await api.deleteChat(chat.id);
        } catch (error) {
          if (!(error instanceof ApiError && error.code === "not_found")) {
            setNotice(`"${chat.title}" wasn't deleted. ${errorMessage(error)}`);
            throw error;
          }
        }
        setNotice(undefined);
        dispatch({ type: "delete", chatId: chat.id, draftId: newId() });
        void post({ type: "deleteChat", userId: user.id, chatId: chat.id });
      }),
    /** Fails with a message for the person, for example if the password is wrong. */
    deleteAccount: async (password: string) => {
      const chats = await api.listChats(); // includes chats this window has not loaded
      await api.deleteAccount(password);
      for (const { id: chatId } of chats) void post({ type: "deleteChat", userId: user.id, chatId });
      onSessionEnded();
    },
  };
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
