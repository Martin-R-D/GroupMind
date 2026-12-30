import { useEffect, useState } from "react";
import type { User } from "../../server/src/protocol.ts";
import { ChatView } from "./components/ChatView.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { SignIn } from "./components/SignIn.tsx";
import { Button } from "./components/ui/button.tsx";
import { useChats } from "./lib/use-chats.ts";
import { useSession } from "./lib/use-session.ts";

export function App() {
  const { state, retry, signedIn, signOut, ended } = useSession();

  if (state.status === "signedIn") {
    return <Chats key={state.user.id} user={state.user} onSignOut={signOut} onSessionEnded={ended} />;
  }
  if (state.status === "signedOut") return <SignIn onSignedIn={signedIn} />;
  if (state.status === "loading") return null;
  return (
    <main role="alert" className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
      <p>Can't reach the GroupMind server.</p>
      <Button onClick={retry}>Try again</Button>
    </main>
  );
}

interface ChatsProps {
  user: User;
  onSignOut: () => void;
  onSessionEnded: () => void;
}

function Chats({ user, onSignOut, onSessionEnded }: ChatsProps) {
  const chats = useChats(user, onSessionEnded);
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
        chats={chats.chats.filter((chat) => !chat.draft)}
        list={chats.list}
        user={user}
        activeId={chats.activeId}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNew={chats.newChat}
        onOpen={chats.openChat}
        onRename={chats.renameChat}
        onDelete={chats.deleteChat}
        onRetryList={chats.retryList}
        onSignOut={() => {
          chats.stopAll();
          onSignOut();
        }}
        onDeleteAccount={chats.deleteAccount}
      />
      <ChatView
        key={active.id}
        chat={active}
        disconnected={chats.disconnected}
        notice={chats.notice}
        onOpenSidebar={() => setSidebarOpen(true)}
        onSetProvider={(provider) => chats.setProvider(active.id, provider)}
        models={chats.models[active.provider]}
        limits={chats.limits[active.provider]}
        onSetModelSettings={(settings) => chats.setModelSettings(active, settings)}
        onLoadHistory={() => chats.loadHistory(active)}
        onAsk={(question) => chats.ask(active, question)}
        onStop={chats.stop}
      />
    </div>
  );
}
