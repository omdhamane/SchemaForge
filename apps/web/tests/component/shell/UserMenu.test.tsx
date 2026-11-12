/**
 * T039 (FR-006): the header shows the user's email and "Sign out" when signed in, and "Sign in"
 * and "Sign up" when signed out.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";
import type { SessionState, SessionStore } from "@/app/session/sessionStore";
import { UserMenu } from "@/components/shell/UserMenu";

function fakeSession(state: Partial<SessionState>): SessionStore {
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

describe("UserMenu", () => {
  it("signed out: Sign in and Sign up links", async () => {
    const navigate = vi.fn();
    render(<UserMenu session={fakeSession({ status: "signedOut" })} navigate={navigate} />);
    await userEvent.click(screen.getByRole("link", { name: "Sign in" }));
    expect(navigate).toHaveBeenCalledWith("/sign-in");
    await userEvent.click(screen.getByRole("link", { name: "Sign up" }));
    expect(navigate).toHaveBeenCalledWith("/sign-up");
  });

  it("signed in: a menu labelled with the email, with Projects and Sign out", async () => {
    const navigate = vi.fn();
    const session = fakeSession({
      status: "signedIn",
      user: { id: "u", email: "ana@example.com" },
    });
    const user = userEvent.setup();
    render(<UserMenu session={session} navigate={navigate} />);
    const trigger = screen.getByRole("button", { name: "Account: ana@example.com" });
    expect(trigger).toHaveTextContent("ana@example.com");
    await user.click(trigger);
    expect(await screen.findByRole("menuitem", { name: "Projects" })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(session.getState().signOut).toHaveBeenCalled();
  });

  it("while the session is being checked, nothing is shown", () => {
    const { container } = render(
      <UserMenu session={fakeSession({ status: "unknown" })} navigate={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
