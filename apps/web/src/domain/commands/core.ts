/**
 * Command core (T025). Every change to the model is a named command applied to an immutable
 * model. Applying a command yields a new document (model + revision).
 *
 * Revisions drive dirty tracking (FR-085): the revision increments only when a command that is
 * not view-only actually changes the model. View-only commands (pan, zoom) still produce a new
 * model, because the viewport is saved with the file, but they never make the model "unsaved"
 * (FR-087).
 */
import type { IdFactory } from "../ids";
import { deepFreeze, type Model } from "../model";

/** A model plus its revision counter. */
export interface Document {
  readonly model: Model;
  readonly revision: number;
}

/** Services available to commands. Injected so commands stay pure and testable. */
export interface CommandContext {
  readonly ids: IdFactory;
}

export type CommandOutcome = { ok: true; model: Model } | { ok: false; reason: string };

export interface Command {
  /** Stable type name, e.g. "table.rename". */
  readonly type: string;
  /** True for changes that only affect the view (pan/zoom) and never mark the model dirty. */
  readonly viewOnly: boolean;
  /**
   * Computes the new model. Must not mutate `model` (it is frozen, so attempts throw).
   * Returns `{ ok: false, reason }` to reject the change with a user-facing reason.
   */
  execute(model: Model, ctx: CommandContext): CommandOutcome;
}

export function defineCommand(
  type: string,
  execute: Command["execute"],
  options: { viewOnly?: boolean } = {},
): Command {
  return { type, viewOnly: options.viewOnly ?? false, execute };
}

export type ApplyResult =
  | { ok: true; model: Model; revision: number; viewOnly: boolean }
  | { ok: false; reason: string; model: Model; revision: number; viewOnly: boolean };

/**
 * Applies `command` to `doc`. On rejection the original model and revision are returned unchanged.
 * The resulting model is deep-frozen (unchanged subtrees are already frozen and skipped).
 */
export function apply(doc: Document, command: Command, ctx: CommandContext): ApplyResult {
  const outcome = command.execute(doc.model, ctx);
  if (!outcome.ok) {
    return {
      ok: false,
      reason: outcome.reason,
      model: doc.model,
      revision: doc.revision,
      viewOnly: command.viewOnly,
    };
  }
  const changed = outcome.model !== doc.model;
  return {
    ok: true,
    model: deepFreeze(outcome.model),
    revision: changed && !command.viewOnly ? doc.revision + 1 : doc.revision,
    viewOnly: command.viewOnly,
  };
}
