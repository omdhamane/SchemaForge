/**
 * T010 (feature 006; FR-032, FR-034, data-model §2 – §3): the per-user browser storage of recents
 * and preferences. Keys name the user by ID (never the email); unreadable values fall back to the
 * default; one user never reads another user's values.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createUserStorage, storageKey } from "@/app/dashboard/userStorage";

const parse = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "sort" in value
    ? (value as { sort: string })
    : null;

beforeEach(() => localStorage.clear());

describe("user storage", () => {
  it("keys values by kind and user ID, versioned", () => {
    expect(storageKey("recent", "user-1")).toBe("schemaforge:v1:recent:user-1");
    expect(storageKey("prefs", null)).toBe("schemaforge:v1:prefs:local");
  });

  it("round-trips a value for one user", () => {
    const store = createUserStorage(localStorage);
    store.write("prefs", "user-1", { sort: "name" });
    expect(store.read("prefs", "user-1", parse, { sort: "lastEdited" })).toEqual({ sort: "name" });
  });

  it("never returns another user's value", () => {
    const store = createUserStorage(localStorage);
    store.write("prefs", "user-1", { sort: "name" });
    expect(store.read("prefs", "user-2", parse, { sort: "lastEdited" })).toEqual({
      sort: "lastEdited",
    });
  });

  it("falls back to the default for unreadable or invalid values", () => {
    const store = createUserStorage(localStorage);
    localStorage.setItem(storageKey("prefs", "user-1"), "{not json");
    expect(store.read("prefs", "user-1", parse, { sort: "lastEdited" })).toEqual({
      sort: "lastEdited",
    });
    localStorage.setItem(storageKey("prefs", "user-1"), JSON.stringify(["wrong shape"]));
    expect(store.read("prefs", "user-1", parse, { sort: "lastEdited" })).toEqual({
      sort: "lastEdited",
    });
  });

  it("never puts an email in a key", () => {
    const store = createUserStorage(localStorage);
    expect(() => store.write("prefs", "ana@example.com", {})).toThrow(/user ID/);
  });

  it("keeps working when storage is unavailable (private mode, quota)", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => undefined,
    } as unknown as Storage;
    const store = createUserStorage(broken);
    expect(() => store.write("prefs", "user-1", { sort: "name" })).not.toThrow();
    expect(store.read("prefs", "user-1", parse, { sort: "lastEdited" })).toEqual({
      sort: "lastEdited",
    });
  });
});
