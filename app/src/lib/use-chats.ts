import { useEffect, useReducer, useRef } from "react";
import type { ProviderEvent, ProviderName } from "../../../bridge/src/provider.ts";
import { listenToBridge, sendToBridge } from "./bridge.ts";
import { initialState, reducer, saveKey } from "./state.ts";

const newId = () => crypto.randomUUID();

// Pieces of an answer are shown together, so fast streams do not render for every word
const RENDER_INTERVAL_MS = 30;

export function useChats() {
  const [state, dispatch] = useReducer(reducer, undefined, () => initialState(newId()));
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

    const listening = listenToBridge(
      (message) => {
        if (message.type === "chats") {
          for (const chat of message.chats) savedKeys.current.set(chat.id, saveKey(chat));
          dispatch({ type: "loaded", chats: message.chats });
        } else if (message.type === "event") {
          pending.push(message);
          timer ??= window.setTimeout(flush, RENDER_INTERVAL_MS);
        } else {
          console.error(message.message);
        }
      },
      () => dispatch({ type: "disconnected" }),
    );
    void listening.then(() => post({ type: "listChats" }));

    return () => {
      clearTimeout(timer);
      void listening.then((stop) => stop());
    };
  }, []);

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
    renameChat: (chatId: string, title: string) => dispatch({ type: "rename", chatId, title }),
    deleteChat: (chatId: string) => {
      dispatch({ type: "delete", chatId, draftId: newId() });
      void post({ type: "deleteChat", chatId });
    },
    ask: (chatId: string, provider: ProviderName, question: string) => {
      const exchangeId = newId();
      dispatch({ type: "ask", chatId, exchangeId, question, now: Date.now() });
      void post({ type: "send", requestId: exchangeId, chatId, provider, prompt: question });
    },
    stop: (exchangeId: string) => void post({ type: "cancel", requestId: exchangeId }),
  };
}
