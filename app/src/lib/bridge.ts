import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { BridgeCommand, BridgeMessage } from "../../../bridge/src/protocol.ts";

export function sendToBridge(command: BridgeCommand): Promise<void> {
  return invoke("bridge_send", { command });
}

export async function listenToBridge(
  onMessage: (message: BridgeMessage) => void,
  onClosed: () => void,
): Promise<() => void> {
  const stopMessages = await listen<string>("bridge-message", (event) => onMessage(JSON.parse(event.payload)));
  const stopClosed = await listen("bridge-closed", onClosed);
  return () => {
    stopMessages();
    stopClosed();
  };
}
