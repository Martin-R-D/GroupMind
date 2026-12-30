import { useEffect, useState } from "react";
import type { User } from "../../../server/src/protocol.ts";
import { session } from "./api.ts";

export type SessionState = { status: "loading" | "offline" | "signedOut" } | { status: "signedIn"; user: User };

export function useSession() {
  const [state, setState] = useState<SessionState>({ status: "loading" });

  const load = async () => {
    setState({ status: "loading" });
    try {
      const user = await session.current();
      setState(user ? { status: "signedIn", user } : { status: "signedOut" });
    } catch {
      setState({ status: "offline" });
    }
  };
  useEffect(() => void load(), []);

  return {
    state,
    retry: load,
    signedIn: (user: User) => setState({ status: "signedIn", user }),
    signOut: () => {
      void session.signOut();
      setState({ status: "signedOut" });
    },
    /** The session expired, or the account was deleted. */
    ended: () => {
      session.forget();
      setState({ status: "signedOut" });
    },
  };
}
