/**
 * Element identifiers (FR-004, FR-045, research R3).
 *
 * IDs are `<kind>_<ULID>`: assigned once at creation, never changed (not on rename, reorder, or
 * move), and never reused. ULIDs are monotonic, so IDs created later sort later, which gives the
 * canonical file a stable, creation-ordered element order (contracts/serialization.md).
 */
import { monotonicFactory } from "ulid";

export const ID_KINDS = ["tbl", "col", "pk", "uq", "idx", "fk", "row"] as const;
export type IdKind = (typeof ID_KINDS)[number];

/** Matches any element ID (same pattern as canonical-schema.v1). */
export const ID_PATTERN = /^(tbl|col|pk|uq|idx|fk|row)_[0-9A-HJKMNP-TV-Z]{26}$/;

const ULID_BODY = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** True if `id` is a well-formed ID of the given kind. */
export function isIdOfKind(id: string, kind: IdKind): boolean {
  return id.startsWith(`${kind}_`) && ULID_BODY.test(id.slice(kind.length + 1));
}

export interface IdFactoryOptions {
  /** Clock in epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number;
  /** Uniform random number in [0, 1). Defaults to the platform's secure random source. */
  random?: () => number;
}

export interface IdFactory {
  /** Returns a new, never-before-returned ID of the given kind. */
  newId(kind: IdKind): string;
}

/**
 * Creates an ID factory. Inject `now` and `random` for deterministic tests; production code uses
 * the defaults. One factory must be shared per editor session so IDs stay monotonic and unique.
 */
export function createIdFactory(options: IdFactoryOptions = {}): IdFactory {
  const now = options.now ?? Date.now;
  const next = monotonicFactory(options.random);
  return {
    newId(kind) {
      return `${kind}_${next(now())}`;
    },
  };
}
