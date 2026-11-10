/**
 * In-page fake of the File System Access API for e2e tests (T072, T098a). Native save/open dialogs
 * cannot be driven by Playwright, so this installs both `showSaveFilePicker` and
 * `showOpenFilePicker` (the app needs both to choose the File System Access path, see
 * `supportsFileSystemAccess`) and keeps files in memory on `window.__sf`. Firefox has neither API
 * natively, so faking only one of them would silently switch the app to the download fallback.
 *
 * Like Chrome, both pickers validate the `types` option and throw a TypeError for an accept
 * extension that breaks Chrome's rule (bug picker-extension-too-long: the fake used to ignore
 * `types`, so ".schemaforge.json" passed every e2e run while real Chrome refused it).
 */
import type { Page } from "@playwright/test";
import { PICKER_EXTENSION_PATTERN } from "../../../src/app/fileService/pickerExtension";

interface FakeState {
  files: Record<string, string>;
  /** Name the next save picker returns; defaults to the suggested name. */
  saveAs: string | null;
  /** Name the next open picker returns; null means the user cancels. */
  open: string | null;
}

/** Installs the fake before any page script runs; call before `page.goto`. */
export async function installFsAccessFake(page: Page): Promise<void> {
  await page.addInitScript((extensionPattern: string) => {
    const validExtension = new RegExp(extensionPattern);
    /** Chrome's check of `types`: every accept extension must match the rule, or the call throws. */
    const checkTypes = (types: unknown) => {
      for (const type of (types ?? []) as Array<{ accept?: Record<string, string[]> }>) {
        for (const extension of Object.values(type.accept ?? {}).flat()) {
          if (!validExtension.test(extension)) {
            throw new TypeError(
              `Extension '${extension}' is not valid (Chrome allows a leading dot, at most 16 ` +
                "characters, [A-Za-z0-9+.] only).",
            );
          }
        }
      }
    };
    const w = window as unknown as Record<string, unknown> & { __sf: FakeState };
    w.__sf = { files: {}, saveAs: null, open: null };
    const handle = (name: string) => ({
      kind: "file",
      name,
      async getFile() {
        return new File([w.__sf.files[name] ?? ""], name, { type: "application/json" });
      },
      async createWritable() {
        let buffer = "";
        return {
          async write(chunk: string | Blob) {
            buffer += typeof chunk === "string" ? chunk : await chunk.text();
          },
          async close() {
            w.__sf.files[name] = buffer;
          },
        };
      },
    });
    w.showSaveFilePicker = async (options: { suggestedName: string; types?: unknown }) => {
      checkTypes(options.types);
      return handle(w.__sf.saveAs ?? options.suggestedName);
    };
    w.showOpenFilePicker = async (options: { types?: unknown } = {}) => {
      checkTypes(options.types);
      if (!w.__sf.open) throw new DOMException("The user aborted a request.", "AbortError");
      return [handle(w.__sf.open)];
    };
  }, PICKER_EXTENSION_PATTERN);
}

/** Every file written through the fake, by name. */
export function savedFiles(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => (window as unknown as { __sf: FakeState }).__sf.files);
}

/** Puts a file in the fake and makes the next open picker return it. */
export function stageFile(page: Page, name: string, text: string): Promise<void> {
  return page.evaluate(
    ([n, t]) => {
      const sf = (window as unknown as { __sf: FakeState }).__sf;
      sf.files[n as string] = t as string;
      sf.open = n as string;
    },
    [name, text],
  );
}

/** Makes the next save picker return `name` instead of the suggested name. */
export function setSaveAs(page: Page, name: string): Promise<void> {
  return page.evaluate((n) => {
    (window as unknown as { __sf: FakeState }).__sf.saveAs = n;
  }, name);
}
