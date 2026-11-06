/**
 * Saving and opening model files (T075, FR-080, research R8). Two implementations:
 * - File System Access API (Chromium): keeps the file handle, so Save rewrites the same file;
 * - fallback (Firefox, Safari): Save downloads a new file, Open uses a file input.
 * The implementation is chosen by feature detection at runtime.
 */
import { createFallbackFileService } from "./fallback";
import { createFsAccessFileService } from "./fsAccess";

export const FILE_EXTENSION = ".schemaforge.json";
export const DEFAULT_FILE_NAME = `untitled${FILE_EXTENSION}`;

/** Picker file types and input `accept` value. */
export const FILE_TYPES = [
  { description: "SchemaForge model", accept: { "application/json": [FILE_EXTENSION, ".json"] } },
];
export const ACCEPT = `${FILE_EXTENSION},.json,application/json`;

export interface OpenedFile {
  name: string;
  /** Size in bytes, known before reading (lets callers refuse huge files without reading them). */
  size: number;
  read(): Promise<Uint8Array>;
}

export interface SaveOptions {
  /** Always ask for a location (Save As), even if a file is already open. */
  saveAs: boolean;
  suggestedName: string;
}

export interface FileService {
  readonly kind: "fs-access" | "fallback";
  /** Name of the file Save writes to, if known. */
  readonly currentName: string | null;
  /** Asks the user for a file; null if cancelled. */
  open(): Promise<OpenedFile | null>;
  /** Writes `text`; null if cancelled. */
  save(text: string, options: SaveOptions): Promise<{ name: string } | null>;
  /** Forgets the current file (after "New model"), so the next Save asks for a location. */
  forget(): void;
}

export function supportsFileSystemAccess(win: Window): boolean {
  const w = win as unknown as Record<string, unknown>;
  return typeof w.showOpenFilePicker === "function" && typeof w.showSaveFilePicker === "function";
}

export function createFileService(win: Window = window): FileService {
  return supportsFileSystemAccess(win)
    ? createFsAccessFileService(win)
    : createFallbackFileService(win.document);
}

/** True for the error a picker throws when the user cancels it. */
export function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
