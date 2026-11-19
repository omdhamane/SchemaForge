/**
 * Per-user values in the browser's storage (feature 006; FR-032, FR-034, data-model §2 – §3):
 * recent projects and preferences. Keys are `schemaforge:v1:<kind>:<userId>` (the token's subject,
 * never the email), or `…:local` signed out. A value that can't be read or doesn't parse falls back
 * to the default, and storage errors (private mode, a full quota) are ignored: these are
 * conveniences, never required for the app to work.
 */

export type StorageKind = "recent" | "prefs";

const EMAIL = /@/;

export function storageKey(kind: StorageKind, userId: string | null): string {
  return `schemaforge:v1:${kind}:${userId ?? "local"}`;
}

export interface UserStorage {
  /** The stored value if `parse` accepts it, otherwise `fallback`. */
  read<T>(
    kind: StorageKind,
    userId: string | null,
    parse: (value: unknown) => T | null,
    fallback: T,
  ): T;
  write(kind: StorageKind, userId: string | null, value: unknown): void;
}

export function createUserStorage(
  storage: Storage | undefined = globalThis.localStorage,
): UserStorage {
  const check = (userId: string | null) => {
    if (userId !== null && EMAIL.test(userId)) {
      throw new Error("Storage keys use the user ID, never an email address.");
    }
  };
  return {
    read(kind, userId, parse, fallback) {
      check(userId);
      try {
        const raw = storage?.getItem(storageKey(kind, userId));
        if (raw === null || raw === undefined) return fallback;
        return parse(JSON.parse(raw)) ?? fallback;
      } catch {
        return fallback;
      }
    },
    write(kind, userId, value) {
      check(userId);
      try {
        storage?.setItem(storageKey(kind, userId), JSON.stringify(value));
      } catch {
        // Unavailable or full: the value just isn't remembered.
      }
    },
  };
}
