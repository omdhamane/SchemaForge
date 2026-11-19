/** A session store with a fixed state, for component tests. */
import { vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { SessionState, SessionStore } from "@/app/session/sessionStore";

export function fakeSession(state: Partial<SessionState>): SessionStore {
  return createStore<SessionState>()(() => ({
    status: "signedOut",
    user: null,
    expiresAt: null,
    start: vi.fn(),
    signIn: vi.fn(),
    signUp: vi.fn(),
    signOut: vi.fn(async () => undefined),
    renew: vi.fn(),
    getToken: () => null,
    dispose: vi.fn(),
    ...state,
  }));
}

export const signedInAs = (email: string): Partial<SessionState> => ({
  status: "signedIn",
  user: { id: "user-1", email } as SessionState["user"],
});
