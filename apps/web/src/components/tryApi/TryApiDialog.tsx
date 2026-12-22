/**
 * The "Try API" playground (feature 013; US2 – US4, FR-030 – FR-036): pick an endpoint, fill the
 * key, query and JSON body, Send (or Ctrl/Cmd+Enter), and read the status, the time and the JSON.
 * The result is announced in a polite live region. Closing the dialog ends the session.
 */
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { useStore } from "zustand";
import type { TryApiStore } from "@/app/tryApi/tryApiStore";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const buttonClass = `inline-flex h-8 items-center rounded-md border border-input bg-background px-3 text-sm font-medium text-ink hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
const primaryClass = `inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-header-hover disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
const fieldClass = `w-full rounded-md border border-input bg-background px-2 py-1 text-sm text-ink ${focusRing}`;

const REASON: Record<number, string> = {
  200: "OK",
  201: "Created",
  204: "No Content",
  400: "Bad Request",
  404: "Not Found",
  409: "Conflict",
  410: "Gone",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

function useMinutesLeft(store: TryApiStore, expiresAt: string | undefined): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      store.getState().tick();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [store, expiresAt]);
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 60_000));
}

export function TryApiDialog({ store }: { store: TryApiStore }) {
  const open = useStore(store, (s) => s.open);
  const phase = useStore(store, (s) => s.phase);
  const session = useStore(store, (s) => s.session);
  const message = useStore(store, (s) => s.message);
  const endpoints = useStore(store, (s) => s.endpoints);
  const endpointId = useStore(store, (s) => s.endpointId);
  const key = useStore(store, (s) => s.key);
  const query = useStore(store, (s) => s.query);
  const body = useStore(store, (s) => s.body);
  const sending = useStore(store, (s) => s.sending);
  const formError = useStore(store, (s) => s.formError);
  const response = useStore(store, (s) => s.response);
  const projectId = useStore(store, (s) => s.projectId);
  const minutes = useMinutesLeft(store, phase === "ready" ? session?.expiresAt : undefined);
  const ids = useId();
  const endpoint = endpoints.find((e) => e.id === endpointId);
  const tables = [...new Set(endpoints.map((e) => e.table))];
  const state = store.getState();

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void state.send();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : void state.close())}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <div className="flex flex-col gap-1 pr-8">
          <DialogTitle>Try API</DialogTitle>
          <DialogDescription>
            {session && phase === "ready"
              ? `REST endpoints for revision ${session.revision} in a temporary sandbox database. Ends in ${minutes ?? 15} ${minutes === 1 ? "minute" : "minutes"}.`
              : "REST endpoints for the saved revision, in a temporary sandbox database kept for up to 15 minutes."}
          </DialogDescription>
        </div>

        <div role="status" aria-live="polite" className="text-sm">
          {phase === "starting" ? "Starting the API session…" : null}
          {phase === "failed" || phase === "ended" ? message : null}
        </div>
        {(phase === "failed" || phase === "ended") && projectId ? (
          <div>
            <button
              type="button"
              className={primaryClass}
              onClick={() => void state.openDialog(projectId)}
            >
              Start a new session
            </button>
          </div>
        ) : null}

        {phase === "ready" && session && endpoint ? (
          <form
            className="flex flex-col gap-3"
            aria-label="Request"
            onSubmit={(event) => {
              event.preventDefault();
              void state.send();
            }}
          >
            <div className="flex flex-col gap-1">
              <label htmlFor={`${ids}-endpoint`} className="text-sm font-medium">
                Endpoint
              </label>
              <select
                id={`${ids}-endpoint`}
                className={fieldClass}
                value={endpoint.id}
                onChange={(event) => state.selectEndpoint(event.target.value)}
              >
                {tables.map((table) => (
                  <optgroup key={table} label={table}>
                    {endpoints
                      .filter((e) => e.table === table)
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.label}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {endpoint.needsKey ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-key`} className="text-sm font-medium">
                  Primary key ({endpoint.primaryKey.join(", ")})
                </label>
                <input
                  id={`${ids}-key`}
                  className={fieldClass}
                  value={key}
                  autoComplete="off"
                  aria-describedby={endpoint.primaryKey.length > 1 ? `${ids}-key-hint` : undefined}
                  onChange={(event) => state.setField("key", event.target.value)}
                />
                {endpoint.primaryKey.length > 1 ? (
                  <p id={`${ids}-key-hint`} className="text-xs text-muted-foreground">
                    Separate the values with commas, in this order.
                  </p>
                ) : null}
              </div>
            ) : null}
            {endpoint.takesQuery ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-query`} className="text-sm font-medium">
                  Query parameters
                </label>
                <input
                  id={`${ids}-query`}
                  className={`${fieldClass} font-mono`}
                  value={query}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="name.ilike=a%&sort=-id&limit=10"
                  aria-describedby={`${ids}-query-hint`}
                  onChange={(event) => state.setField("query", event.target.value)}
                />
                <p id={`${ids}-query-hint`} className="text-xs text-muted-foreground">
                  Filters: column=value or column.op=value (eq, ne, gt, gte, lt, lte, like, ilike,
                  null). sort=column or -column. limit up to {session.limits.maxRows}, offset.
                </p>
              </div>
            ) : null}
            {endpoint.needsBody ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={`${ids}-body`} className="text-sm font-medium">
                  JSON body
                </label>
                <textarea
                  id={`${ids}-body`}
                  className={`${fieldClass} min-h-32 font-mono`}
                  value={body}
                  spellCheck={false}
                  onChange={(event) => state.setField("body", event.target.value)}
                  onKeyDown={onKeyDown}
                />
              </div>
            ) : null}
            {formError ? (
              <p role="alert" className="text-sm text-error">
                {formError}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" className={primaryClass} disabled={sending}>
                {sending ? "Sending…" : "Send"}
              </button>
              <span className="text-xs text-muted-foreground">Ctrl+Enter sends</span>
              <span className="ml-auto flex gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => void state.downloadOpenApi()}
                >
                  Download OpenAPI
                </button>
                <button type="button" className={buttonClass} onClick={() => void state.end()}>
                  End session
                </button>
              </span>
            </div>
          </form>
        ) : null}

        {response ? (
          <section aria-label="Response" className="flex flex-col gap-1">
            <p role="status" aria-live="polite" className="text-sm font-medium">
              <span className={response.status < 400 ? "text-success" : "text-error"}>
                {response.status} {REASON[response.status] ?? ""}
              </span>{" "}
              · {response.elapsedMs} ms · {response.bytes.toLocaleString()} bytes
            </p>
            <pre
              aria-label="Response body"
              // A scrolling region must be reachable by keyboard (axe scrollable-region-focusable).
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              className={`max-h-80 overflow-auto rounded-md bg-sf-surface-muted p-2 font-mono text-xs text-ink ${focusRing}`}
            >
              {response.body || "(empty body)"}
            </pre>
          </section>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
