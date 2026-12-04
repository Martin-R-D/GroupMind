import type { ErrorKind, ProviderName } from "../../../bridge/src/provider.ts";

interface ProviderText {
  label: string;
  plan: string;
  errors: Record<Exclude<ErrorKind, "cancelled" | "failed">, string>;
}

export const PROVIDERS: Record<ProviderName, ProviderText> = {
  claude: {
    label: "Claude",
    plan: "Uses your own Claude plan through Claude Code.",
    errors: {
      not_installed: "Claude Code isn't installed on this computer. Install it, then try again.",
      not_logged_in: "Claude Code isn't logged in. Run claude in a terminal, log in, then try again.",
      limit_reached: "You've reached the limit of your Claude plan.",
      session_lost: "Claude no longer remembers this chat. Try again to continue without the earlier messages.",
    },
  },
  codex: {
    label: "ChatGPT",
    plan: "Uses your own ChatGPT plan through Codex.",
    errors: {
      not_installed: "Codex isn't installed on this computer. Install it, then try again.",
      not_logged_in: "Codex isn't logged in. Run codex login in a terminal, then try again.",
      limit_reached: "You've reached the limit of your ChatGPT plan.",
      session_lost: "ChatGPT no longer remembers this chat. Try again to continue without the earlier messages.",
    },
  },
};
