/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/canonical-schema/v1/canonical-schema.v1.json
// Regenerate with: pnpm --filter contracts generate

/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "TableId".
 */
export type TableId = string;
/**
 * Table or column name as entered. Empty and over-63-byte names are semantic errors (SF-V002, SF-V003), not structural ones.
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "ObjectName".
 */
export type ObjectName = string;
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "ColumnId".
 */
export type ColumnId = string;
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "DataType".
 */
export type DataType =
  | "smallint"
  | "integer"
  | "bigint"
  | "numeric"
  | "decimal"
  | "real"
  | "double precision"
  | "boolean"
  | "char"
  | "varchar"
  | "text"
  | "date"
  | "time"
  | "timestamp"
  | "timestamptz"
  | "interval"
  | "uuid"
  | "json"
  | "jsonb"
  | "bytea";
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "PrimaryKeyId".
 */
export type PrimaryKeyId = string;
/**
 * Constraint, index, or foreign-key name. null means a derived default name (contracts/naming.md).
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "OptionalName".
 */
export type OptionalName = string | null;
/**
 * @minItems 1
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "ColumnIdList".
 */
export type ColumnIdList = [ColumnId, ...ColumnId[]];
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "UniqueConstraintId".
 */
export type UniqueConstraintId = string;
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "IndexId".
 */
export type IndexId = string;
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "ForeignKeyId".
 */
export type ForeignKeyId = string;
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "ReferentialAction".
 */
export type ReferentialAction = "NO ACTION" | "RESTRICT" | "CASCADE" | "SET NULL" | "SET DEFAULT";
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "RowId".
 */
export type RowId = string;
/**
 * A value in PostgreSQL's input form, or null for NULL (feature 010). A column without a key in `values` is not set: its default or identity applies.
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "CellValue".
 */
export type CellValue = string | null;

/**
 * SchemaForge canonical model file, format version 1 (PostgreSQL). Normative summary: specs/001-visual-schema-editor/contracts/canonical-schema-v1.md. Structural rules only; semantic rules (references, uniqueness, type applicability) are in contracts/validation-rules.md so work-in-progress files still open.
 */
export interface Model {
  formatVersion: 1;
  dialect: "postgresql";
  schema: Schema;
  layout: Layout;
  data?: Data;
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Schema".
 */
export interface Schema {
  tables: Table[];
  foreignKeys: ForeignKey[];
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Table".
 */
export interface Table {
  id: TableId;
  name: ObjectName;
  columns: Column[];
  primaryKey: PrimaryKey | null;
  uniqueConstraints: UniqueConstraint[];
  indexes: Index[];
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Column".
 */
export interface Column {
  id: ColumnId;
  name: ObjectName;
  dataType: DataType;
  length: number | null;
  precision: number | null;
  scale: number | null;
  nullable: boolean;
  /**
   * Default value exactly as entered. Classified against the default grammar, never evaluated (SF-V040, SF-V041).
   */
  default: string | null;
  identity: boolean;
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "PrimaryKey".
 */
export interface PrimaryKey {
  id: PrimaryKeyId;
  name: OptionalName;
  columnIds: ColumnIdList;
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "UniqueConstraint".
 */
export interface UniqueConstraint {
  id: UniqueConstraintId;
  name: OptionalName;
  columnIds: ColumnIdList;
}
/**
 * B-tree index over an ordered column list (FR-034, FR-035).
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Index".
 */
export interface Index {
  id: IndexId;
  name: OptionalName;
  columnIds: ColumnIdList;
  unique: boolean;
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "ForeignKey".
 */
export interface ForeignKey {
  id: ForeignKeyId;
  name: OptionalName;
  childTableId: TableId;
  childColumnIds: ColumnIdList;
  parentTableId: TableId;
  parentColumnIds: ColumnIdList;
  onDelete: ReferentialAction;
  onUpdate: ReferentialAction;
}
/**
 * Canvas positions and view state only; carries no schema meaning (FR-063).
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Layout".
 */
export interface Layout {
  tables: {
    [k: string]: TablePosition | undefined;
  };
  viewport: Viewport;
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "TablePosition".
 */
export interface TablePosition {
  x: number;
  y: number;
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Viewport".
 */
export interface Viewport {
  x: number;
  y: number;
  zoomPercent: number;
}
/**
 * Table rows (feature 010, additive). Written only when a table has rows; semantic rules SF-V100 - SF-V108.
 *
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Data".
 */
export interface Data {
  tables: {
    [k: string]: TableData | undefined;
  };
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "TableData".
 */
export interface TableData {
  /**
   * @minItems 1
   * @maxItems 1000
   */
  rows: [Row, ...Row[]];
}
/**
 * This interface was referenced by `Model`'s JSON-Schema
 * via the `definition` "Row".
 */
export interface Row {
  id: RowId;
  values: {
    [k: string]: CellValue | undefined;
  };
}
