/** File System Access API implementation (T075, research R8). */
import { FILE_TYPES, isAbort, type FileService } from "./fileService";

interface WritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}
interface FileHandleLike {
  name: string;
  getFile(): Promise<{ name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }>;
  createWritable(): Promise<WritableLike>;
}
interface PickerWindow {
  showOpenFilePicker(options: unknown): Promise<FileHandleLike[]>;
  showSaveFilePicker(options: unknown): Promise<FileHandleLike>;
}

export function createFsAccessFileService(win: Window): FileService {
  const pickers = win as unknown as PickerWindow;
  let handle: FileHandleLike | null = null;

  return {
    kind: "fs-access",
    get currentName() {
      return handle?.name ?? null;
    },

    async open() {
      let picked: FileHandleLike | undefined;
      try {
        [picked] = await pickers.showOpenFilePicker({
          types: FILE_TYPES,
          multiple: false,
          excludeAcceptAllOption: false,
        });
      } catch (error) {
        if (isAbort(error)) return null;
        throw error;
      }
      if (!picked) return null;
      const file = await picked.getFile();
      const chosen = picked;
      return {
        name: file.name,
        size: file.size,
        read: async () => {
          const bytes = new Uint8Array(await file.arrayBuffer());
          handle = chosen; // remember only once the caller actually reads (i.e. accepts) the file
          return bytes;
        },
      };
    },

    async save(text, options) {
      let target = handle;
      if (!target || options.saveAs) {
        try {
          target = await pickers.showSaveFilePicker({
            suggestedName: options.suggestedName,
            types: FILE_TYPES,
          });
        } catch (error) {
          if (isAbort(error)) return null;
          throw error;
        }
      }
      const writable = await target.createWritable();
      await writable.write(text);
      await writable.close();
      handle = target;
      return { name: target.name };
    },

    forget() {
      handle = null;
    },
  };
}
