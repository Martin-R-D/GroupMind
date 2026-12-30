import { CircleUserRound, Ellipsis, Moon, Plus, Sun } from "lucide-react";
import { cn } from "cn";
import { useState } from "react";
import type { User } from "../../../server/src/protocol.ts";
import type { Chat, State } from "../lib/state.ts";
import { applyTheme, savedTheme } from "../lib/theme.ts";
import { DeleteAccountDialog } from "./DeleteAccountDialog.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog.tsx";
import { Button } from "./ui/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";

interface Props {
  chats: Chat[];
  list: State["list"];
  user: User;
  activeId: string;
  open: boolean;
  onClose: () => void;
  onNew: () => void;
  onOpen: (chatId: string) => void;
  onRename: (chat: Chat, title: string) => void;
  onDelete: (chat: Chat) => void;
  onRetryList: () => void;
  onSignOut: () => void;
  onDeleteAccount: (password: string) => Promise<void>;
}

export function Sidebar(props: Props) {
  const { chats, list, user, activeId, open } = props;
  const { onClose, onNew, onOpen, onRename, onDelete, onRetryList, onSignOut, onDeleteAccount } = props;
  const [renamingId, setRenamingId] = useState<string>();
  const [deleting, setDeleting] = useState<Chat>();
  const [deletingAccount, setDeletingAccount] = useState(false);

  return (
    <>
      {open && <div className="fixed inset-0 z-20 bg-black/50 sm:hidden" onClick={onClose} />}
      <aside
        className={cn(
          "bg-sidebar z-30 flex w-64 shrink-0 flex-col gap-4 p-3 max-sm:fixed max-sm:inset-y-0 max-sm:left-0",
          !open && "max-sm:hidden",
        )}
      >
        <p className="font-display px-2 pt-2 text-lg font-semibold tracking-tight">GroupMind</p>
        <Button
          variant="outline"
          className="bg-panel hover:bg-accent dark:bg-panel dark:hover:bg-accent h-10 justify-start rounded-xl shadow-none"
          title="Ctrl+N"
          onClick={() => {
            onNew();
            onClose();
          }}
        >
          <Plus /> New chat
        </Button>

        <nav aria-label="Chats" className="-mx-1 flex-1 overflow-y-auto px-1">
          {list === "loading" && <p className="text-muted-foreground px-2 text-sm">Loading chats...</p>}
          {list === "failed" && (
            <div role="alert" className="mb-2 px-2 text-sm">
              <p className="text-destructive mb-2">Your chats couldn't be loaded.</p>
              <Button size="sm" onClick={onRetryList}>
                Try again
              </Button>
            </div>
          )}
          {list === "loaded" && chats.length === 0 && (
            <p className="text-muted-foreground px-2 text-sm">Your chats will be listed here.</p>
          )}
          <ul className="space-y-0.5">
            {chats.map((chat) => (
              <li key={chat.id} className="group relative">
                {renamingId === chat.id ? (
                  <RenameField
                    title={chat.title}
                    onDone={(title) => {
                      if (title) onRename(chat, title);
                      setRenamingId(undefined);
                    }}
                  />
                ) : (
                  <>
                    <button
                      aria-current={chat.id === activeId ? "page" : undefined}
                      className={cn(
                        "hover:bg-accent/60 flex h-9 w-full items-center gap-2 rounded-lg pr-9 pl-2 text-left text-sm",
                        chat.id === activeId && "bg-accent hover:bg-accent font-medium",
                      )}
                      onClick={() => {
                        onOpen(chat.id);
                        onClose();
                      }}
                    >
                      <span className="truncate">{chat.title}</span>
                      {chat.exchanges.at(-1)?.status === "streaming" && (
                        <span className="bg-primary size-2 shrink-0 rounded-full" role="img" aria-label="Answering" />
                      )}
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Options for ${chat.title}`}
                          className="absolute top-1.5 right-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
                        >
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      {/* Focus must stay in the rename field instead of returning to the menu button */}
                      <DropdownMenuContent align="end" onCloseAutoFocus={(event) => event.preventDefault()}>
                        <DropdownMenuItem onSelect={() => setRenamingId(chat.id)}>Rename</DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(chat)}>
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-col">
          <ThemeButton />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="text-muted-foreground justify-start" title={user.email}>
                <CircleUserRound /> <span className="truncate">{user.name}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start">
              <DropdownMenuItem onSelect={onSignOut}>Sign out</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setDeletingAccount(true)}>
                Delete account
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>

      <DeleteAccountDialog open={deletingAccount} onOpenChange={setDeletingAccount} onDelete={onDeleteAccount} />

      <AlertDialog open={!!deleting} onOpenChange={(isOpen) => !isOpen && setDeleting(undefined)}>
        <AlertDialogContent className="bg-panel">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              "{deleting?.title}" will be removed from GroupMind. You can't undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep chat</AlertDialogCancel>
            <AlertDialogAction onClick={() => onDelete(deleting!)}>Delete chat</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RenameField({ title, onDone }: { title: string; onDone: (title?: string) => void }) {
  return (
    <input
      autoFocus
      aria-label="Chat name"
      defaultValue={title}
      maxLength={80}
      className="bg-panel h-9 w-full rounded-lg px-2 text-sm"
      onFocus={(event) => event.target.select()}
      onBlur={(event) => onDone(event.target.value.trim())}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") onDone();
      }}
    />
  );
}

function ThemeButton() {
  const [theme, setTheme] = useState(savedTheme);
  const other = theme === "dark" ? "light" : "dark";
  return (
    <Button
      variant="ghost"
      className="text-muted-foreground justify-start"
      onClick={() => {
        applyTheme(other);
        setTheme(other);
      }}
    >
      {other === "light" ? <Sun /> : <Moon />} Use {other} theme
    </Button>
  );
}
