/**
 * "Sign in to keep saving" (feature 004, T079; spec edge case "session expiry while editing",
 * contracts/editor-ui.md §4). Opens over the editor when a save found the session ended; the edits
 * stay in the editor. After signing in, the pending save resumes on the same base revision; Cancel
 * keeps the editor with the status "Not saved".
 */
import { useId, useState, type FormEvent } from "react";
import { useStore } from "zustand";
import type { Autosave } from "@/app/projects/autosaveController";
import type { SessionStore } from "@/app/session/sessionStore";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export function SignInDialog({ autosave, session }: { autosave: Autosave; session: SessionStore }) {
  const saveState = useStore(autosave, (s) => s.state);
  const signedOut = saveState.kind === "signedOut";
  const knownEmail = useStore(session, (s) => s.user?.email ?? "");
  // Dismissed for this particular "signed out" state; a later one opens the dialog again.
  const [dismissedFor, setDismissedFor] = useState<object | null>(null);
  const [email, setEmail] = useState(knownEmail);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const outcome = await session.getState().signIn(email, password);
    setBusy(false);
    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    setPassword("");
    setError(null);
    await autosave.getState().resume();
  }

  return (
    <Dialog
      open={signedOut && dismissedFor !== saveState}
      onOpenChange={(next) => (next ? undefined : setDismissedFor(saveState))}
    >
      <DialogContent>
        <form noValidate onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>Sign in to keep saving</DialogTitle>
            <DialogDescription>
              Your session ended. Your changes are still here and are saved as soon as you sign in.
            </DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-3">
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div>
              <label htmlFor={`${ids}-email`} className="block text-sm font-medium">
                Email
              </label>
              <input
                id={`${ids}-email`}
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={`mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm ${focusRing}`}
              />
            </div>
            <div>
              <label htmlFor={`${ids}-password`} className="block text-sm font-medium">
                Password
              </label>
              <input
                id={`${ids}-password`}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={`mt-1 h-10 w-full rounded-md border border-input bg-background px-3 text-sm ${focusRing}`}
              />
            </div>
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setDismissedFor(saveState)}
              className={`inline-flex h-9 items-center rounded-md border border-input bg-background px-4 text-sm font-medium ${focusRing}`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60 ${focusRing}`}
            >
              Sign in
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
