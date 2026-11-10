/**
 * Chrome's rule for accept extensions in `showOpenFilePicker` / `showSaveFilePicker` `types`
 * (bug picker-extension-too-long): a leading dot, at most 16 characters in total, and only
 * `[A-Za-z0-9+.]`. Chrome rejects the whole picker call with a TypeError when any extension
 * breaks it, so ".schemaforge.json" (17 characters) made Save and Open fail.
 *
 * No imports: the e2e File System Access fake runs this rule inside the page.
 */
export const PICKER_EXTENSION_PATTERN = "^\\.[A-Za-z0-9+.]{1,15}$";

const PICKER_EXTENSION = new RegExp(PICKER_EXTENSION_PATTERN);

export function isValidPickerExtension(extension: string): boolean {
  return PICKER_EXTENSION.test(extension);
}
