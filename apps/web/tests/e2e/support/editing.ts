/**
 * Feature 006 e2e helpers for editing: the column type is a searchable combobox (FR-019), so a
 * type is chosen by typing it and pressing Enter instead of `selectOption`.
 */
import { expect, type Locator } from "@playwright/test";

export async function chooseType(combobox: Locator, type: string): Promise<void> {
  await combobox.fill(type);
  await combobox.press("Enter");
  await expect(combobox).toHaveValue(type);
}
