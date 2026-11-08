/**
 * Fallback for browsers without the File System Access API (T075, research R8, spec Assumption
 * "Saving"): Save downloads a Blob through a temporary `<a download>`; Open uses a temporary
 * `<input type="file">`. Save cannot rewrite the same file, so every Save downloads a new file.
 */
import { ACCEPT, type FileService } from "./fileService";

export function createFallbackFileService(doc: Document): FileService {
  let currentName: string | null = null;

  return {
    kind: "fallback",
    get currentName() {
      return currentName;
    },

    open() {
      return new Promise((resolve) => {
        const input = doc.createElement("input");
        input.type = "file";
        input.accept = ACCEPT;
        input.addEventListener(
          "change",
          () => {
            const file = input.files?.[0];
            if (!file) return resolve(null);
            resolve({
              name: file.name,
              size: file.size,
              read: async () => {
                currentName = file.name;
                return new Uint8Array(await file.arrayBuffer());
              },
            });
          },
          { once: true },
        );
        input.addEventListener("cancel", () => resolve(null), { once: true });
        input.click();
      });
    },

    async save(text, options) {
      const name = options.saveAs || !currentName ? options.suggestedName : currentName;
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const link = doc.createElement("a");
      link.href = url;
      link.download = name;
      link.rel = "noopener";
      doc.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        // Revoke after the download has started.
        setTimeout(() => URL.revokeObjectURL(url), 0);
      }
      currentName = name;
      return { name };
    },

    forget() {
      currentName = null;
    },
  };
}
