/**
 * T067 and T077 — feature 005 US4 "Fair use: quotas and a busy queue" and US6 "Cancel a run"
 * against the whole stack (FR-020, FR-026, FR-030, SC-009; @stack). The worker is stopped so the
 * run stays queued: "Queued — position N", the second run refused, then cancelled while queued.
 * Cancelling a running run is covered by the worker's and the orchestrator's integration tests
 * (generated scripts finish too fast to catch them running here).
 */
import { expect, test } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { signUp } from "./support/accounts";
import { installFsAccessFake } from "./support/fsAccessFake";
import {
  importProject,
  inContainer,
  openRunHistory,
  panel,
  runButton,
  startWorker,
  stopWorker,
} from "./support/sandbox";

test.describe("US4 and US6 sandbox @stack", () => {
  test.skip(!inContainer(), "stops the worker through Compose");

  test("a queued run shows its position, a second one is refused, and Cancel run cancels it", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await installFsAccessFake(page);
    await signUp(page);
    await importProject(page, "valid", "minimal");
    stopWorker();
    try {
      await runButton(page).click();
      await expect(panel(page).getByRole("status")).toHaveText(/^Queued — position \d+$/);
      await expectNoA11yViolations(page);
      await page.keyboard.press("Escape");
      await expect(panel(page)).toBeHidden();

      // US4: one unfinished run per user (FR-030).
      await runButton(page).click();
      const refusal = page.getByRole("alertdialog", { name: "You can't start a run yet" });
      await expect(refusal).toContainText("You already have a run in progress.");
      await expectNoA11yViolations(page);
      await refusal.getByRole("button", { name: "OK" }).click();
      await expect(runButton(page)).toBeFocused();

      // US6: open it from History and cancel it while queued (FR-026).
      await openRunHistory(page);
      await panel(page)
        .getByRole("button", { name: /^Open the run of revision 1, Queued/ })
        .click();
      await expect(panel(page).getByRole("status")).toHaveText(/^Queued/);
      await panel(page).getByRole("button", { name: "Cancel run" }).click();
      await expect(panel(page).getByRole("status")).toHaveText("Cancelled");
      await expect(panel(page).getByRole("button", { name: "Cancel run" })).toHaveCount(0);
      await expectNoA11yViolations(page);
    } finally {
      startWorker();
    }

    // The quota is free again, and the worker never runs the cancelled job.
    await page.keyboard.press("Escape");
    await runButton(page).click();
    await expect(panel(page).getByRole("status")).toHaveText("Succeeded", { timeout: 60_000 });
  });
});
