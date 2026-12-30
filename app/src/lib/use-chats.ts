import { useEffect, useReducer, useRef, useState } from "react";
import type { Chat } from "../../../bridge/src/protocol.ts";
import type { ModelSettings, ProviderEvent, ProviderName } from "../../../bridge/src/provider.ts";
import { listenToBridge, sendToBridge } from "./bridge.ts";
import { initialState, modelSettings, reducer, saveKey } from "./state.ts";

const newId = () => crypto.randomUUID();

// Pieces of an answer are shown together, so fast streams do not render for every word
const RENDER_INTERVAL_MS = 30;

export function useChats() {
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState(newId()));
  const [listening, setListening] = useState(false);
  const savedKeys = useRef(new Map<string, string>());

  const post = (command: Parameters<typeof sendToBridge>[0]) =>
    sendToBridge(command).catch((error) => {
      console.error(error);
      dispatch({ type: "disconnected" });
    });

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
        if (message.type === "chats") {
          for (const chat of message.chats) savedKeys.current.set(chat.id, saveKey(chat));
          dispatch({ type: "loaded", chats: message.chats });
        } else if (message.type === "models") {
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
    void subscription.then(() => {
      setListening(true);
      return post({ type: "listChats" });
    });

    return () => {
      clearTimeout(timer);
      void subscription.then((stop) => stop());
    };
  }, []);

  // Asked again for every opened chat until it works, in case the CLI gets installed meanwhile
  const { provider } = state.chats.find((chat) => chat.id === state.activeId)!;
  const modelsKnown = state.models[provider].length > 0;
  useEffect(() => {
    if (listening && !modelsKnown) void post({ type: "listModels", provider });
  }, [listening, modelsKnown, provider, state.activeId]);

  useEffect(() => {
    for (const chat of state.chats) {
      const key = saveKey(chat);
      if (chat.exchanges.length === 0 || savedKeys.current.get(chat.id) === key) continue;
      savedKeys.current.set(chat.id, key);
      void post({ type: "saveChat", chat });
    }
  }, [state.chats]);

  return {
    ...state,
    newChat: () => dispatch({ type: "newChat", id: newId() }),
    openChat: (chatId: string) => dispatch({ type: "open", chatId }),
    setProvider: (chatId: string, provider: ProviderName) => dispatch({ type: "setProvider", chatId, provider }),
    setModelSettings: (chatId: string, settings: ModelSettings) =>
      dispatch({ type: "setModelSettings", chatId, settings }),
    renameChat: (chatId: string, title: string) => dispatch({ type: "rename", chatId, title }),
    deleteChat: (chatId: string) => {
      dispatch({ type: "delete", chatId, draftId: newId() });
      void post({ type: "deleteChat", chatId });
    },
    ask: (chat: Chat, question: string) => {
      const { id: chatId, provider } = chat;
      const exchangeId = newId();
      dispatch({ type: "ask", chatId, exchangeId, question, now: Date.now() });
      const settings = modelSettings(chat);
      void post({ type: "send", requestId: exchangeId, chatId, provider, prompt: question, settings });
    },
    stop: (exchangeId: string) => void post({ type: "cancel", requestId: exchangeId }),
  };
}
