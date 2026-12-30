import { cn } from "cn";
import { memo, useState } from "react";
import type { ProviderName } from "../../../bridge/src/provider.ts";
import { PROVIDERS } from "../lib/providers.ts";
import type { Exchange } from "../lib/state.ts";
import { Markdown } from "./Markdown.tsx";
import { Button } from "./ui/button.tsx";

interface Props {
  exchange: Exchange;
  provider: ProviderName;
  onRetry?: (question: string) => void;
}

/** A question joined with its answer, in the colour of the person who asked. */
export const ExchangeView = memo(function ExchangeView({ exchange, provider, onRetry }: Props) {
  const { question, answer, status, error } = exchange;
  const [arriving] = useState(status === "streaming"); // saved answers appear without the animation
  const { label } = PROVIDERS[provider];

  return (
    <article>
      <div className="question">{question}</div>
      <div className={cn("answer", arriving && "answer-arriving")}>
        <p className="text-muted-foreground mb-1 text-sm font-medium">{label}</p>
        {answer && <Markdown text={answer} streaming={status === "streaming"} />}
        {status === "streaming" && !answer && <span className="caret ml-0" role="img" aria-label="Thinking" />}
        {status === "done" && !answer && <p className="text-muted-foreground">{label} gave an empty answer.</p>}
        {status === "stopped" && <p className="text-muted-foreground mt-2 text-sm">Stopped</p>}
        {exchange.notSaved && (
          <p className="text-destructive mt-2 text-sm">
            This answer couldn't be saved. Copy it if you need it later.
          </p>
        )}
        {error && (
          <div role="alert" className={cn("flex flex-wrap items-center gap-x-4 gap-y-2", answer && "mt-3")}>
            <p className="text-destructive min-w-0 flex-1 basis-60 wrap-anywhere">{errorText(provider, error)}</p>
            {onRetry && (
              <Button size="sm" onClick={() => onRetry(question)}>
                Try again
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  );
});

function errorText(provider: ProviderName, { kind, message }: NonNullable<Exchange["error"]>): string {
  if (kind === "failed" || kind === "cancelled") return message;
  const text = PROVIDERS[provider].errors[kind];
  return kind === "limit_reached" ? `${text} ${message}` : text; // the message says when it resets
}
