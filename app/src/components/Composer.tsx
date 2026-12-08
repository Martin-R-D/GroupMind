import { ArrowUp, Square } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "./ui/button.tsx";

// Unsent text of each chat, kept while switching between them
const drafts = new Map<string, string>();

interface Props {
  chatId: string;
  placeholder: string;
  answering: boolean;
  disabled: boolean;
  onAsk: (question: string) => void;
  onStop: () => void;
}

export function Composer({ chatId, placeholder, answering, disabled, onAsk, onStop }: Props) {
  const [text, setText] = useState(drafts.get(chatId) ?? "");
  const field = useRef<HTMLTextAreaElement>(null);
  const canAsk = !answering && !disabled && text.trim() !== "";

  useLayoutEffect(() => {
    field.current!.style.height = "auto";
    field.current!.style.height = `${field.current!.scrollHeight}px`;
  }, [text]);

  const change = (value: string) => {
    drafts.set(chatId, value);
    setText(value);
  };
  const ask = () => {
    if (!canAsk) return;
    onAsk(text.trim());
    change("");
  };

  return (
    <form
      className="bg-panel focus-within:border-primary flex items-end gap-2 rounded-3xl border-2 p-2 pl-5"
      onSubmit={(event) => {
        event.preventDefault();
        ask();
      }}
    >
      <textarea
        ref={field}
        autoFocus
        rows={1}
        value={text}
        aria-label={placeholder}
        placeholder={placeholder}
        className="placeholder:text-muted-foreground max-h-48 flex-1 resize-none bg-transparent py-2 outline-none"
        onChange={(event) => change(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            ask();
          }
        }}
      />
      {answering ? (
        <Button type="button" variant="outline" className="h-10 rounded-full" title="Esc" onClick={onStop}>
          <Square className="fill-current" /> Stop
        </Button>
      ) : (
        <Button
          type="submit"
          className="disabled:bg-accent disabled:text-muted-foreground h-10 rounded-full disabled:opacity-100"
          disabled={!canAsk}
        >
          <ArrowUp /> Ask
        </Button>
      )}
    </form>
  );
}
