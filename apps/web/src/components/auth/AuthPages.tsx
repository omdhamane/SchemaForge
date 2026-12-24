/**
 * Sign-in and sign-up pages (feature 004, T047; FR-006, contracts/editor-ui.md §6).
 *
 * One centred card with an h1 and labelled fields. Errors show under their field and in a summary
 * at the top, which receives focus. A sign-in lock counts down the minutes from `Retry-After`,
 * updated once per minute. The form submits through `fetch` (no `action`: the CSP has
 * `form-action 'none'`). Design tokens only.
 */
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { AuthOutcome } from "@/app/session/sessionStore";
import { appNavigation } from "@/app/navigation";
import { appSession } from "@/app/session/sessionStore";
import { AppHeader } from "@/components/shell/AppHeader";
import { PAGE_COLUMN, PAGE_MAIN } from "@/components/shell/PageScroll";

const navigateTo = (path: string) => appNavigation.getState().navigate(path);

interface AuthPageProps {
  onSubmit: (email: string, password: string) => Promise<AuthOutcome>;
  /** After a successful sign-in or sign-up. */
  onDone: () => void;
  /** The link to the other page. */
  onSwitch: () => void;
}

type Field = "email" | "password";

interface Problem {
  field: Field | null;
  message: string;
}

const inputClass = [
  "h-10 w-full rounded-md border bg-background px-3 text-sm text-foreground",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
].join(" ");

function minutesMessage(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

function AuthPage({
  mode,
  onSubmit,
  onDone,
  onSwitch,
}: AuthPageProps & { mode: "signIn" | "signUp" }) {
  const signUp = mode === "signUp";
  const title = signUp ? "Create account" : "Sign in";
  const ids = useId();
  const id = (part: string) => `auth-${part}`;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  // The time the countdown was last updated: set when the lock starts and once per minute.
  const [clock, setClock] = useState(0);
  const summary = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (problems.length > 0) summary.current?.focus();
  }, [problems]);
  useEffect(() => {
    if (lockedUntil === null) return;
    const interval = setInterval(() => setClock(Date.now()), 60_000);
    return () => clearInterval(interval);
  }, [lockedUntil]);

  const shown =
    lockedUntil === null
      ? problems
      : [{ field: null, message: minutesMessage((lockedUntil - clock) / 1000) }];
  const fieldProblem = (field: Field) => shown.find((p) => p.field === field)?.message;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const missing: Problem[] = [];
    if (email.trim() === "") missing.push({ field: "email", message: "Enter your email address." });
    if (password === "") missing.push({ field: "password", message: "Enter your password." });
    if (missing.length > 0) {
      setLockedUntil(null);
      setProblems(missing);
      return;
    }
    setBusy(true);
    const outcome = await onSubmit(email, password);
    setBusy(false);
    if (outcome.ok) {
      onDone();
      return;
    }
    const field =
      outcome.path === "/email" ? "email" : outcome.path === "/password" ? "password" : null;
    if (outcome.code === "SIGN_IN_LOCKED" && outcome.retryAfterSeconds) {
      const started = Date.now();
      setClock(started);
      setLockedUntil(started + outcome.retryAfterSeconds * 1000);
    } else {
      setLockedUntil(null);
    }
    setProblems([{ field, message: outcome.message }]);
  }

  const describedBy = (field: Field, extra?: string) =>
    [fieldProblem(field) ? id(`${field}-error`) : null, extra].filter(Boolean).join(" ") ||
    undefined;

  return (
    <div className={PAGE_COLUMN}>
      <AppHeader variant="auth" session={appSession} navigate={navigateTo} />
      <main className={PAGE_MAIN}>
        <div className="flex min-h-full items-start justify-center p-6 sm:items-center">
          <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-8">
            <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold focus:outline-none">
              {title}
            </h1>

            {shown.length > 0 && (
              <div
                ref={summary}
                role="alert"
                tabIndex={-1}
                aria-labelledby={`${ids}-summary`}
                className="mt-4 rounded-md border border-destructive p-3 text-sm focus:outline-2 focus:outline-ring"
              >
                <p id={`${ids}-summary`} className="font-medium">
                  There is a problem
                </p>
                <ul className="mt-1 list-disc pl-5">
                  {shown.map((problem) => (
                    <li key={problem.message}>
                      {problem.field ? (
                        <a
                          href={`#${id(problem.field)}`}
                          // WCAG 2.2 target size: at least 24 px tall.
                          className="inline-flex min-h-6 items-center underline"
                        >
                          {problem.message}
                        </a>
                      ) : (
                        problem.message
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <form noValidate onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
              <div>
                <label htmlFor={id("email")} className="block text-sm font-medium">
                  Email
                </label>
                <input
                  id={id("email")}
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-invalid={fieldProblem("email") ? true : undefined}
                  aria-describedby={describedBy("email")}
                  className={`mt-1 ${inputClass} ${fieldProblem("email") ? "border-destructive" : "border-input"}`}
                />
                {fieldProblem("email") && (
                  <p id={id("email-error")} className="mt-1 text-sm text-destructive">
                    {fieldProblem("email")}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={id("password")} className="block text-sm font-medium">
                  Password
                </label>
                {signUp && (
                  <p id={id("password-rule")} className="text-sm text-muted-foreground">
                    12 to 128 characters.
                  </p>
                )}
                <div className="relative mt-1">
                  <input
                    id={id("password")}
                    type={visible ? "text" : "password"}
                    autoComplete={signUp ? "new-password" : "current-password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    aria-invalid={fieldProblem("password") ? true : undefined}
                    aria-describedby={describedBy(
                      "password",
                      signUp ? id("password-rule") : undefined,
                    )}
                    className={`${inputClass} pr-10 ${fieldProblem("password") ? "border-destructive" : "border-input"}`}
                  />
                  <button
                    type="button"
                    aria-pressed={visible}
                    aria-label={visible ? "Hide password" : "Show password"}
                    onClick={() => setVisible((v) => !v)}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {visible ? (
                      <EyeOff aria-hidden="true" className="size-4" />
                    ) : (
                      <Eye aria-hidden="true" className="size-4" />
                    )}
                  </button>
                </div>
                {fieldProblem("password") && (
                  <p id={id("password-error")} className="mt-1 text-sm text-destructive">
                    {fieldProblem("password")}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-10 w-full items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? (signUp ? "Creating account…" : "Signing in…") : title}
              </button>
            </form>

            <p className="mt-6 text-sm text-muted-foreground">
              {signUp ? "Already have an account? " : "No account? "}
              <a
                href={signUp ? "/sign-in" : "/sign-up"}
                onClick={(event) => {
                  event.preventDefault();
                  onSwitch();
                }}
                className="font-medium text-primary underline"
              >
                {signUp ? "Sign in" : "Create one"}
              </a>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}

export function SignInPage(props: AuthPageProps) {
  return <AuthPage mode="signIn" {...props} />;
}

export function SignUpPage(props: AuthPageProps) {
  return <AuthPage mode="signUp" {...props} />;
}
