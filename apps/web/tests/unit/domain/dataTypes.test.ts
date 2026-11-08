/** T022 — PostgreSQL data-type catalog (FR-021–FR-023, FR-042, Assumptions "Data types offered"). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DATA_TYPES,
  acceptsLength,
  acceptsPrecisionScale,
  baseTypeOf,
  formatDataType,
  isDateTimeType,
  isIntegerType,
} from "@/domain/dataTypes";
import { CANONICAL_SCHEMA_PATH } from "../../support/paths";

const schema = JSON.parse(readFileSync(CANONICAL_SCHEMA_PATH, "utf8")) as {
  $defs: { DataType: { enum: string[] } };
};

describe("data-type catalog", () => {
  it("offers exactly the 20 types of canonical-schema.v1, in contract order", () => {
    expect(DATA_TYPES).toHaveLength(20);
    expect([...DATA_TYPES]).toEqual(schema.$defs.DataType.enum);
  });

  it("accepts a length only for char and varchar", () => {
    expect(DATA_TYPES.filter(acceptsLength)).toEqual(["char", "varchar"]);
  });

  it("accepts precision/scale only for numeric and decimal", () => {
    expect(DATA_TYPES.filter(acceptsPrecisionScale)).toEqual(["numeric", "decimal"]);
  });

  it("treats smallint, integer, bigint as integer types (identity-capable)", () => {
    expect(DATA_TYPES.filter(isIntegerType)).toEqual(["smallint", "integer", "bigint"]);
  });

  it("treats date, time, timestamp, timestamptz as date/time types", () => {
    expect(DATA_TYPES.filter(isDateTimeType)).toEqual(["date", "time", "timestamp", "timestamptz"]);
  });

  it("maps numeric and decimal to the same base type; others map to themselves", () => {
    expect(baseTypeOf("decimal")).toBe("numeric");
    expect(baseTypeOf("numeric")).toBe("numeric");
    expect(baseTypeOf("integer")).toBe("integer");
    expect(baseTypeOf("bigint")).not.toBe(baseTypeOf("integer"));
  });
});

describe("formatDataType", () => {
  const base = { length: null, precision: null, scale: null };
  it("formats length, precision, and scale only where the type takes them", () => {
    expect(formatDataType({ ...base, dataType: "varchar", length: 255 })).toBe("varchar(255)");
    expect(formatDataType({ ...base, dataType: "numeric", precision: 10, scale: 2 })).toBe(
      "numeric(10,2)",
    );
    expect(formatDataType({ ...base, dataType: "decimal", precision: 8 })).toBe("decimal(8)");
    expect(formatDataType({ ...base, dataType: "text", length: 9 })).toBe("text");
    expect(formatDataType({ ...base, dataType: "double precision" })).toBe("double precision");
  });
});
