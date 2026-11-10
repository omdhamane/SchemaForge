/**
 * T040 — US1 acceptance scenarios 1 – 5 against the whole stack (FR-001 – FR-007; tagged @stack,
 * run by playwright.container.config.ts). Every test uses fresh random emails.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";

const PASSWORD = "a long and unusual passphrase";
const newEmail = (prefix = "e2e") => `${prefix}-${crypto.randomUUID()}@example.com`;

async function signUp(page: Page, email: string, password = PASSWORD) {
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

const accountMenu = (page: Page, email: string) =>
  page.getByRole("button", { name: `Account: ${email}` });

async function signOut(page: Page, email: string) {
  await accountMenu(page, email).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
}

test.describe("US1 accounts @stack", () => {
  test("sign up lands on the projects page, signed in (AS1)", async ({ page }) => {
    const email = newEmail();
    const started = Date.now();
    await signUp(page, email);
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    // SC-001: under one minute (the form is filled by the test).
    test.info().annotations.push({ type: "sign-up-ms", description: String(Date.now() - started) });
    expect(Date.now() - started).toBeLessThan(60_000);
    await expect(page).toHaveURL(/\/$/);
    await expect(page).toHaveTitle("Projects — SchemaForge");
    await expect(accountMenu(page, email)).toBeVisible();
  });

  test("sign out, then sign in again; a reload keeps the session (AS3, AS5)", async ({ page }) => {
    const email = newEmail();
    await signUp(page, email);
    await expect(accountMenu(page, email)).toBeVisible();
    await page.reload();
    await expect(accountMenu(page, email)).toBeVisible();

    await signOut(page, email);
    // Signed out, "/" is the MVP 1 editor with Sign in / Sign up.
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("main", { name: "Schema canvas" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();

    await signIn(page, email);
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  });

  test("an existing email can't sign up again (AS2)", async ({ page }) => {
    const email = newEmail();
    await signUp(page, email);
    await expect(accountMenu(page, email)).toBeVisible();
    await signOut(page, email);
    await signUp(page, email.toUpperCase());
    await expect(page.getByRole("alert")).toContainText(
      "This email can't be used to create an account. If it's yours, sign in.",
    );
  });

  test("wrong password and unknown email get the same message; five failures lock (AS3, AS4)", async ({
    page,
  }) => {
    const email = newEmail();
    await signUp(page, email);
    await signOut(page, email);

    await signIn(page, newEmail("ghost"));
    await expect(page.getByRole("alert")).toContainText("Email or password is incorrect.");

    for (let i = 0; i < 5; i++) {
      await signIn(page, email, `wrong password ${i}`);
      await expect(page.getByRole("alert")).toContainText("Email or password is incorrect.");
    }
    await signIn(page, email);
    await expect(page.getByRole("alert")).toContainText(
      /Too many attempts\. Try again in 1[45] minutes\./,
    );
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  });

  test("signing out in one tab signs out the other at once (AS5)", async ({ context }) => {
    const email = newEmail();
    const first = await context.newPage();
    await signUp(first, email);
    await expect(accountMenu(first, email)).toBeVisible();
    const second = await context.newPage();
    await second.goto("/editor");
    await expect(accountMenu(second, email)).toBeVisible();

    await signOut(first, email);
    // No reload: the other tab hears the sign-out over BroadcastChannel.
    await expect(second.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("a project link while signed out asks to sign in first", async ({ page }) => {
    await page.goto("/projects/0196f0a0-0000-7000-8000-000000000001");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fprojects%2F/);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  });

  test("the sign-in and sign-up pages have no accessibility violations", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expectNoA11yViolations(page);
    await page.goto("/sign-up");
    await expect(page.getByRole("heading", { level: 1, name: "Create account" })).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test("records whether the Secure session cookie works on 127.0.0.1 (research R5)", async ({
    browser,
    baseURL,
  }) => {
    const loopback = baseURL!.replace("localhost", "127.0.0.1");
    const context = await browser.newContext({ baseURL: loopback });
    const page = await context.newPage();
    const email = newEmail("loopback");
    await signUp(page, email);
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    await page.reload();
    const kept = await accountMenu(page, email)
      .waitFor({ timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    test.info().annotations.push({
      type: "secure-cookie-on-127.0.0.1",
      description: kept ? "session kept after reload" : "session lost after reload",
    });
    // Either behaviour is allowed; the README says to use localhost if the session is lost.
    expect(typeof kept).toBe("boolean");
    await context.close();
  });
});
