/**
 * Feature 006 e2e helpers for editing: the column type is a searchable combobox (FR-019), so a
 * type is chosen by typing it and pressing Enter instead of `selectOption`.
 */
import { expect, type Locator } from "@playwright/test";

export async function chooseType(combobox: Locator, type: string): Promise<void> {
  // Already that type: nothing to choose (filling the same text doesn't open the list).
  if ((await combobox.inputValue()) === type) return;
  await combobox.fill(type);
  // Wait for the filtered list before choosing (a stable state, not a timing guess).
  await expect(combobox).toHaveAttribute("aria-expanded", "true");
  await expect(combobox).toBeFocused();
  await combobox.press("Enter");
  await expect(combobox).toHaveValue(type);
}
