/**
 * The signed-in session (feature 004, T046; FR-005, research R5, R12, analysis H4).
 *
 * - The access token is held in this module's closure only: never in localStorage,
 *   sessionStorage or the store's state. The renewal credential is the HttpOnly `sf_session`
 *   cookie, which page scripts can't read.
 * - On start the store tries one `refresh` (the cookie); a valid session signs the user in.
 * - The token is renewed 60 s before it expires, but only if the user pressed a key, clicked or
 *   touched the app in the last 15 minutes. Otherwise it lapses, and the next request the user
 *   causes renews it (`renew()`, called by the API wrapper after a 401). So a forgotten tab
 *   doesn't keep a session alive.
 * - Sign-out revokes the session and tells the other tabs over `BroadcastChannel("sf-session")`,
 *   which drop their token at once.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import { createIdentityClient } from "@/lib/api/identityClient";

export type SessionStatus = "unknown" | "signedOut" | "signedIn";

export interface SessionUser {
  id: string;
  email: string;
}

export type AuthOutcome =
  | { ok: true }
  | { ok: false; code: string; message: string; path?: string; retryAfterSeconds?: number };

export interface SessionState {
  status: SessionStatus;
  user: SessionUser | null;
  /** When the current access token expires (ms since epoch). */
  expiresAt: number | null;
  start(): Promise<void>;
  signIn(email: string, password: string): Promise<AuthOutcome>;
  signUp(email: string, password: string): Promise<AuthOutcome>;
  signOut(): Promise<void>;
  /** A new access token with the session cookie; one at a time. True when renewed. */
  renew(): Promise<boolean>;
  /** The current access token, or null. */
  getToken(): string | null;
  dispose(): void;
}

export type SessionStore = StoreApi<SessionState>;

export interface SessionStoreOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  channel?: BroadcastChannel | null;
  window?: Window;
}

const RENEW_BEFORE_MS = 60_000;
const ACTIVE_WITHIN_MS = 15 * 60_000;
const CHANNEL = "sf-session";
const NETWORK_MESSAGE = "SchemaForge can't be reached. Check your connection and try again.";

interface SessionBody {
  accessToken: string;
  expiresAt: string;
  user: SessionUser;
}

export function createSessionStore(options: SessionStoreOptions = {}): SessionStore {
  const now = options.now ?? (() => Date.now());
  const win = options.window ?? window;
  const channel =
    options.channel !== undefined
      ? options.channel
      : typeof BroadcastChannel === "function"
        ? new BroadcastChannel(CHANNEL)
        : null;

  let token: string | null = null;
  let lastActivity = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: Promise<boolean> | null = null;

  // Session calls carry no bearer token and never trigger a renewal themselves.
  const identity = createIdentityClient({
    getToken: () => null,
    renew: async () => false,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  const onActivity = () => {
    lastActivity = now();
  };
  const activityEvents = ["keydown", "pointerdown", "touchstart"] as const;
  for (const type of activityEvents) win.addEventListener(type, onActivity, { passive: true });

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const store = createStore<SessionState>()((set, get) => {
    const signedOut = () => {
      token = null;
      clearTimer();
      set({ status: "signedOut", user: null, expiresAt: null });
    };

    const schedule = (expiresAt: number) => {
      clearTimer();
      const delay = Math.max(0, expiresAt - RENEW_BEFORE_MS - now());
      timer = setTimeout(() => {
        timer = null;
        // Renew only for a user who is actually using the app (FR-005).
        if (now() - lastActivity <= ACTIVE_WITHIN_MS) void get().renew();
      }, delay);
    };

    const accept = (body: SessionBody) => {
      token = body.accessToken;
      const expiresAt = Date.parse(body.expiresAt);
      set({ status: "signedIn", user: body.user, expiresAt });
      schedule(expiresAt);
    };

    const submit = async (
      path: "/api/v1/auth/sign-in" | "/api/v1/auth/sign-up",
      email: string,
      password: string,
    ) => {
      try {
        const { data, error, response } = await identity.POST(path, { body: { email, password } });
        if (data) {
          accept(data);
          return { ok: true } as const;
        }
        const retryAfter = Number(response.headers.get("retry-after"));
        const failure = error as { code?: string; message?: string; path?: string } | undefined;
        return {
          ok: false,
          code: failure?.code ?? "INTERNAL_ERROR",
          message: failure?.message ?? "Something went wrong. Try again later.",
          ...(failure?.path ? { path: failure.path } : {}),
          ...(Number.isFinite(retryAfter) && retryAfter > 0
            ? { retryAfterSeconds: retryAfter }
            : {}),
        } satisfies AuthOutcome;
      } catch {
        return { ok: false, code: "NETWORK", message: NETWORK_MESSAGE } satisfies AuthOutcome;
      }
    };

    return {
      status: "unknown",
      user: null,
      expiresAt: null,
      async start() {
        if (!(await get().renew())) signedOut();
      },
      signIn: (email, password) => submit("/api/v1/auth/sign-in", email, password),
      signUp: (email, password) => submit("/api/v1/auth/sign-up", email, password),
      async signOut() {
        try {
          await identity.POST("/api/v1/auth/sign-out", { body: {} });
        } catch {
          // The server may be unreachable; this tab is signed out regardless.
        }
        signedOut();
        channel?.postMessage({ type: "signed-out" });
      },
      renew() {
        if (pending) return pending;
        pending = (async () => {
          try {
            const { data } = await identity.POST("/api/v1/auth/refresh", { body: {} });
            if (data) {
              accept(data);
              return true;
            }
            signedOut();
            return false;
          } catch {
            if (get().status === "unknown") signedOut();
            return false;
          } finally {
            pending = null;
          }
        })();
        return pending;
      },
      getToken: () => token,
      dispose() {
        clearTimer();
        for (const type of activityEvents) win.removeEventListener(type, onActivity);
        if (channel) channel.onmessage = null;
      },
    };
  });

  if (channel) {
    channel.onmessage = (event: MessageEvent) => {
      if ((event.data as { type?: unknown } | null)?.type === "signed-out") {
        token = null;
        clearTimer();
        store.setState({ status: "signedOut", user: null, expiresAt: null });
      }
    };
  }

  return store;
}

/** The app's session. */
export const appSession: SessionStore = createSessionStore();
