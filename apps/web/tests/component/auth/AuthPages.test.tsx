/**
 * T039 (FR-006; contracts/editor-ui.md §6, contracts/api.md §3): the sign-in and sign-up pages.
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthOutcome } from "@/app/session/sessionStore";
import { SignInPage, SignUpPage } from "@/components/auth/AuthPages";

afterEach(() => {
  vi.useRealTimers();
});

function setup(
  Page: typeof SignInPage,
  outcome: AuthOutcome | Promise<AuthOutcome> = { ok: true },
) {
  const onSubmit = vi.fn(async () => outcome);
  const onDone = vi.fn();
  const onSwitch = vi.fn();
  const user = userEvent.setup();
  render(<Page onSubmit={onSubmit} onDone={onDone} onSwitch={onSwitch} />);
  return { onSubmit, onDone, onSwitch, user };
}

describe.each([
  ["sign-in", SignInPage, "Sign in", "current-password"],
  ["sign-up", SignUpPage, "Create account", "new-password"],
] as const)("%s page", (_name, Page, heading, autocomplete) => {
  it("has a heading and labelled fields with the right autocomplete", () => {
    setup(Page);
    expect(screen.getByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("autocomplete", "email");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", autocomplete);
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  });

  it("uses no native form action (CSP form-action 'none')", () => {
    const { container } = render(<Page onSubmit={vi.fn()} onDone={vi.fn()} onSwitch={vi.fn()} />);
    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    expect(form).not.toHaveAttribute("action");
  });

  it("shows and hides the password", async () => {
    const { user } = setup(Page);
    const toggle = screen.getByRole("button", { name: "Show password" });
    await user.click(toggle);
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide password" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("submits with Enter and calls onDone on success", async () => {
    const { user, onSubmit, onDone } = setup(Page);
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "a long passphrase{Enter}");
    expect(onSubmit).toHaveBeenCalledWith("ana@example.com", "a long passphrase");
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("disables the submit button while the request is in flight", async () => {
    let resolve!: (value: AuthOutcome) => void;
    const { user } = setup(Page, new Promise<AuthOutcome>((r) => (resolve = r)));
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "a long passphrase");
    await user.click(screen.getByRole("button", { name: heading }));
    expect(screen.getByRole("button", { name: /…$/ })).toBeDisabled();
    await act(async () => resolve({ ok: true }));
  });

  it("asks for empty fields without calling the server", async () => {
    const { user, onSubmit } = setup(Page);
    await user.click(screen.getByRole("button", { name: heading }));
    expect(onSubmit).not.toHaveBeenCalled();
    const summary = screen.getByRole("alert");
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent("Enter your email address.");
    expect(summary).toHaveTextContent("Enter your password.");
  });
});

describe("errors from the server", () => {
  it("a field error shows under the field and in the focused summary", async () => {
    const { user } = setup(SignUpPage, {
      ok: false,
      code: "PASSWORD_LENGTH",
      message: "Use 12 to 128 characters.",
      path: "/password",
    });
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "short{Enter}");
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent("Use 12 to 128 characters.");
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("aria-invalid", "true");
    expect(password).toHaveAccessibleDescription(/Use 12 to 128 characters\./);
    expect(summary.querySelector("a")?.getAttribute("href")).toBe("#auth-password");
  });

  it("sign-up shows the password rule as the field's description", () => {
    setup(SignUpPage);
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("12 to 128 characters.");
  });

  it("the generic sign-in error is shown in the summary only", async () => {
    const { user } = setup(SignInPage, {
      ok: false,
      code: "INVALID_CREDENTIALS",
      message: "Email or password is incorrect.",
    });
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect.");
    expect(screen.getByLabelText("Email")).not.toHaveAttribute("aria-invalid", "true");
  });

  it("a lock counts down the minutes from Retry-After, once per minute", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { user } = setup(SignInPage, {
      ok: false,
      code: "SIGN_IN_LOCKED",
      message: "Too many attempts. Try again in 15 minutes.",
      retryAfterSeconds: 14 * 60 + 10,
    });
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "x{Enter}");
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Too many attempts. Try again in 15 minutes.");
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(summary).toHaveTextContent("Too many attempts. Try again in 14 minutes.");
    await act(async () => {
      vi.advanceTimersByTime(13 * 60_000);
    });
    expect(summary).toHaveTextContent("Too many attempts. Try again in 1 minute.");
  });
});

describe("links between the pages", () => {
  it("sign-in links to sign-up", async () => {
    const { user, onSwitch } = setup(SignInPage);
    await user.click(screen.getByRole("link", { name: "Create one" }));
    expect(onSwitch).toHaveBeenCalled();
  });

  it("sign-up links to sign-in", async () => {
    const { user, onSwitch } = setup(SignUpPage);
    await user.click(screen.getByRole("link", { name: "Sign in" }));
    expect(onSwitch).toHaveBeenCalled();
  });
});
