/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/canonical-schema/v1/canonical-schema.v1.json
// Regenerate with: pnpm --filter contracts generate
import type { ErrorObject } from "ajv";
import type { Model } from "./types";

/** Structural validator for canonical-schema.v1 files (FR-084). Precompiled; never uses eval. */
declare const validate: {
  (data: unknown): data is Model;
  errors?: ErrorObject[] | null;
};
export default validate;
