import { useRef, useState, type FormEvent } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog.tsx";
import { Button } from "./ui/button.tsx";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (password: string) => Promise<void>;
}

export function DeleteAccountDialog({ open, onOpenChange, onDelete }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const passwordField = useRef<HTMLInputElement>(null);

  const change = (isOpen: boolean) => {
    if (busy) return;
    setError(undefined);
    onOpenChange(isOpen);
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    setError(undefined);
    try {
      await onDelete(password);
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={change}>
      <AlertDialogContent
        className="bg-panel"
        onOpenAutoFocus={(event) => {
          event.preventDefault(); // it would focus the button that closes the dialog
          passwordField.current!.focus();
        }}
      >
        <form className="space-y-4" onSubmit={submit}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              Your account and the chats where you are alone will be deleted. In group chats, your messages and the
              answers of your AI will stay, but your name will be shown as "Unknown". You can't undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Password</span>
            <input
              required
              ref={passwordField}
              name="password"
              type="password"
              autoComplete="current-password"
              className="focus:border-primary h-10 w-full rounded-xl border-2 bg-transparent px-3"
            />
          </label>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep account</AlertDialogCancel>
            <Button type="submit" disabled={busy}>
              Delete account
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
