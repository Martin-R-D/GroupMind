import { ArrowDown, Menu } from "lucide-react";
import { cn } from "cn";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LimitWindow } from "../../../bridge/src/limits.ts";
import type { ModelOption, ModelSettings, ProviderName } from "../../../bridge/src/provider.ts";
import { PROVIDERS } from "../lib/providers.ts";
import type { Chat } from "../lib/state.ts";
import { Composer } from "./Composer.tsx";
import { ExchangeView } from "./ExchangeView.tsx";
import { ModelSettingsBar } from "./ModelSettingsBar.tsx";
import { Button } from "./ui/button.tsx";

interface Props {
  chat: Chat;
  disconnected: boolean;
  /** The last change that could not be saved. */
  notice?: string;
  models: ModelOption[];
  limits: LimitWindow[];
  onOpenSidebar: () => void;
  onSetProvider: (provider: ProviderName) => void;
  onSetModelSettings: (settings: ModelSettings) => void;
  onLoadHistory: () => void;
  onAsk: (question: string) => void;
  onStop: (exchangeId: string) => void;
}

export function ChatView(props: Props) {
  const { chat, disconnected, notice, models, limits } = props;
  const { onOpenSidebar, onSetProvider, onSetModelSettings, onLoadHistory, onAsk, onStop } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const last = chat.exchanges.at(-1);
  const answering = last?.status === "streaming";
  const { label } = PROVIDERS[chat.provider];

  useLayoutEffect(() => {
    if (following) scroller.current?.scrollTo(0, scroller.current.scrollHeight);
  }, [chat.exchanges, following]);

  // Earlier messages are added above, so the text being read has to stay in place
  const first = chat.exchanges[0]?.id;
  const distanceToEnd = useRef(0);
  useLayoutEffect(() => {
    const element = scroller.current!;
    if (!following && distanceToEnd.current) element.scrollTop = element.scrollHeight - distanceToEnd.current;
    distanceToEnd.current = 0;
  }, [first]);
  const loadEarlier = () => {
    distanceToEnd.current = scroller.current!.scrollHeight - scroller.current!.scrollTop;
    setFollowing(false);
    onLoadHistory();
  };

  // Resizing the window or the input must not push the newest text out of view
  useEffect(() => {
    if (!following) return;
    const element = scroller.current!;
    const observer = new ResizeObserver(() => element.scrollTo(0, element.scrollHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [following]);

  useEffect(() => {
    if (!answering) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Open menus and dialogs handle Escape themselves
      if (event.key === "Escape" && !event.defaultPrevented) onStop(last.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [answering, last?.id]);

  const ask = (question: string) => {
    setFollowing(true);
    onAsk(question);
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="mx-auto flex h-16 w-full max-w-3xl shrink-0 items-center gap-3 px-4 sm:px-8 lg:px-0">
        <Button variant="ghost" size="icon" className="sm:hidden" aria-label="Show chats" onClick={onOpenSidebar}>
          <Menu />
        </Button>
        {!chat.draft && (
          <>
            <h1 className="font-display min-w-0 truncate text-[15px] font-medium">{chat.title}</h1>
            <span className="text-muted-foreground ml-auto shrink-0 text-sm">{label}</span>
          </>
        )}
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          className="h-full overflow-y-auto px-1.5 [scrollbar-gutter:stable_both-edges] sm:px-5"
          onScroll={(event) => {
            const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
            setFollowing(scrollHeight - scrollTop - clientHeight < 40);
          }}
        >
          {!chat.draft ? (
            <div role="log" aria-label="Messages" className="mx-auto max-w-3xl space-y-8 py-4">
              <HistoryStatus chat={chat} onLoad={last ? loadEarlier : onLoadHistory} />
              {chat.exchanges.map((exchange) => (
                <ExchangeView
                  key={exchange.id}
                  exchange={exchange}
                  provider={chat.provider}
                  onRetry={exchange === last && !disconnected ? ask : undefined}
                />
              ))}
            </div>
          ) : (
            <EmptyChat provider={chat.provider} onSetProvider={onSetProvider} />
          )}
        </div>
        {!following && (
          <Button
            size="sm"
            variant="secondary"
            className="bg-panel hover:bg-accent absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border"
            onClick={() => setFollowing(true)}
          >
            <ArrowDown /> Latest
          </Button>
        )}
      </div>

      <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-3 sm:px-8 lg:px-0">
        {disconnected && (
          <p role="alert" className="text-destructive mb-3 text-sm">
            GroupMind can't reach your AI. Check that Node.js 22.18 or newer is installed, then restart the app.
          </p>
        )}
        {notice && (
          <p role="alert" className="text-destructive mb-3 text-sm">
            {notice}
          </p>
        )}
        <Composer
          chatId={chat.id}
          placeholder={`Ask ${label}`}
          answering={answering}
          disabled={disconnected || (!last && chat.history !== "loaded")}
          onAsk={ask}
          onStop={() => onStop(last!.id)}
        />
        <ModelSettingsBar models={models} limits={limits} settings={chat} onChange={onSetModelSettings} />
      </div>
    </main>
  );
}

/** Above the messages: loading, a failure, or a button for the earlier ones. */
function HistoryStatus({ chat, onLoad }: { chat: Chat; onLoad: () => void }) {
  if (chat.history === "loaded" && !chat.hasEarlier) return null;
  if (chat.history === "failed") {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-center gap-4">
        <p className="text-destructive">These messages couldn't be loaded.</p>
        <Button size="sm" onClick={onLoad}>
          Try again
        </Button>
      </div>
    );
  }
  if (chat.history === "loaded") {
    return (
      <div className="text-center">
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={onLoad}>
          Show earlier messages
        </Button>
      </div>
    );
  }
  return <p className="text-muted-foreground text-center text-sm">Loading messages...</p>;
}

function EmptyChat({ provider, onSetProvider }: Pick<Props, "onSetProvider"> & { provider: ProviderName }) {
  return (
    <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-end pb-6">
      <h1 className="font-display text-3xl leading-tight font-medium tracking-tight text-balance sm:text-4xl">
        Who do you want to ask?
      </h1>
      <div role="radiogroup" aria-label="AI" className="mt-6 flex flex-wrap gap-2">
        {(Object.keys(PROVIDERS) as ProviderName[]).map((name) => (
          <button
            key={name}
            role="radio"
            aria-checked={name === provider}
            className={cn(
              "h-11 rounded-full border-2 px-6 font-medium",
              name === provider
                ? "border-primary bg-primary text-primary-foreground"
                : "hover:border-muted-foreground",
            )}
            onClick={() => onSetProvider(name)}
          >
            {PROVIDERS[name].label}
          </button>
        ))}
      </div>
      <p className="text-muted-foreground mt-4">{PROVIDERS[provider].plan}</p>
    </div>
  );
}
