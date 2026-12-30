import { useState, type FormEvent } from "react";
import type { User } from "../../../server/src/protocol.ts";
import { session } from "../lib/api.ts";
import { Button } from "./ui/button.tsx";

const MIN_PASSWORD_LENGTH = 8; // the server has the same rule

export function SignIn({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name));
    setBusy(true);
    setError(undefined);
    try {
      const email = value("email").trim();
      onSignedIn(
        isNew
          ? await session.signUp(value("name").trim(), email, value("password"))
          : await session.signIn(email, value("password")),
      );
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="flex h-full items-center justify-center overflow-y-auto p-6">
      <form className="w-full max-w-sm space-y-4" onSubmit={submit}>
        <p className="font-display text-lg font-semibold tracking-tight">GroupMind</p>
        <h1 className="font-display text-2xl leading-tight font-medium tracking-tight">
          {isNew ? "Create an account" : "Sign in"}
        </h1>
        {isNew && <Field label="Name" name="name" autoComplete="name" maxLength={80} pattern=".*\S.*" />}
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete={isNew ? "new-password" : "current-password"}
          minLength={isNew ? MIN_PASSWORD_LENGTH : undefined}
          hint={isNew ? `At least ${MIN_PASSWORD_LENGTH} characters` : undefined}
        />
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button type="submit" className="h-10 w-full rounded-full" disabled={busy}>
          {isNew ? "Create account" : "Sign in"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground w-full"
          onClick={() => {
            setIsNew(!isNew);
            setError(undefined);
          }}
        >
          {isNew ? "I already have an account" : "I'm new here"}
        </Button>
      </form>
    </main>
  );
}

function Field({ label, hint, ...input }: { label: string; hint?: string } & React.ComponentProps<"input">) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      <input required className="bg-panel focus:border-primary h-10 w-full rounded-xl border-2 px-3" {...input} />
      {hint && <span className="text-muted-foreground block text-sm">{hint}</span>}
    </label>
  );
}
