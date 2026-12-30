import { useEffect, useState } from "react";
import { ChatView } from "./components/ChatView.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { useChats } from "./lib/use-chats.ts";

export function App() {
  const chats = useChats();
  const [sidebarOpen, setSidebarOpen] = useState(false); // only matters in narrow windows
  const active = chats.chats.find((chat) => chat.id === chats.activeId)!;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.code === "KeyN") {
        event.preventDefault();
        chats.newChat();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div className="flex h-full">
      <Sidebar
        chats={chats.chats.filter((chat) => chat.exchanges.length > 0)}
        loaded={chats.loaded}
        activeId={chats.activeId}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNew={chats.newChat}
        onOpen={chats.openChat}
        onRename={chats.renameChat}
        onDelete={chats.deleteChat}
      />
      <ChatView
        key={active.id}
        chat={active}
        disconnected={chats.disconnected}
        onOpenSidebar={() => setSidebarOpen(true)}
        onSetProvider={(provider) => chats.setProvider(active.id, provider)}
        models={chats.models[active.provider]}
        limits={chats.limits[active.provider]}
        onSetModelSettings={(settings) => chats.setModelSettings(active.id, settings)}
        onAsk={(question) => chats.ask(active, question)}
        onStop={chats.stop}
      />
    </div>
  );
}
