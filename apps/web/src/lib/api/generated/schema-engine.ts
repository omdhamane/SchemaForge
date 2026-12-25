/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/openapi/schema-engine.v1.yaml
// Regenerate with: pnpm --filter contracts generate

export interface paths {
    "/api/v1/validate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Validate a model document and return its issues. */
        post: operations["validateModel"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/generate-sql": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Generate a PostgreSQL 17 DDL script, or refuse with every issue. */
        post: operations["generateSql"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/import-sql": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Read a PostgreSQL or SQL Server script and return the model it defines, with a report.
         * @description Features 007 and 012. The script is read as text and never executed. Statements and clauses the model can't represent are listed in the report with their line numbers (codes SF-I001 - SF-I015); nothing is dropped silently. With `dialect=auto` (the default) a SQL Server (T-SQL) script is read with the SQL Server rules; with `dialect=postgresql` it is recognized (SF-I015) and every statement is listed as skipped. Limits: 1,048,576 bytes, 10,000 statements, 3 seconds of parse time.
         */
        post: operations["importSql"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/sql/analyze": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Classify one SQL Worksheet query against a session's tables.
         * @description Feature 018 (ADR-0018). The query is parsed with PostgreSQL 17's grammar (libpg_query) and never executed. It is allowed when it is exactly one SELECT, VALUES or TABLE statement that reads only the given tables (schema public) and CTE names, calls only allowlisted immutable or stable functions, and has no data-modifying CTE, SELECT INTO, row-locking clause or parameter. A refusal is a 200 answer with `allowed: false` and its issues, sorted by position. Positions count lines and columns from 1, in UTF-16 code units. The query is at most 102,400 bytes of UTF-8.
         */
        post: operations["analyzeSql"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Error: {
            /** @enum {string} */
            code: "DOCUMENT_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "RATE_LIMITED" | "ENGINE_UNAVAILABLE" | "ENGINE_TIMEOUT" | "INTERNAL_ERROR" | "NOT_FOUND" | "METHOD_NOT_ALLOWED" | "UNAUTHENTICATED" | "REQUEST_TOO_LARGE" | "SQL_REFUSED" | "IMPORT_TIMEOUT" | "QUERY_TOO_LARGE" | "REQUEST_INVALID";
            message: string;
            path?: string;
            correlationId: string;
        };
        DocumentRefusedError: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            code: "DOCUMENT_REFUSED";
            message: string;
            /** @description JSON Pointer of the first schema violation. */
            path?: string;
            correlationId: string;
            /** @enum {string} */
            reason: "INVALID_UTF8" | "INVALID_JSON" | "INVALID_UNICODE" | "NOT_A_MODEL" | "UNSUPPORTED_FORMAT_VERSION" | "SCHEMA_VIOLATION";
        };
        ModelInvalidError: {
            /**
             * @description discriminator enum property added by openapi-typescript
             * @enum {string}
             */
            code: "MODEL_INVALID";
            message: string;
            correlationId: string;
            issues: components["schemas"]["Issue"][];
            summary: components["schemas"]["Summary"];
        };
        Issue: {
            code: string;
            /** @enum {string} */
            severity: "error" | "warning";
            /** @enum {string} */
            targetKind: "table" | "column" | "primaryKey" | "uniqueConstraint" | "index" | "foreignKey" | "row";
            targetId: string;
            tableId: string | null;
            /** @description Feature 010. For data issues (targetKind row): the cell's column, or null for a whole-row issue. Absent for schema issues. */
            columnId?: string | null;
            message: string;
        };
        Summary: {
            errors: number;
            warnings: number;
        };
        ValidationResult: {
            issues: components["schemas"]["Issue"][];
            summary: components["schemas"]["Summary"];
        };
        GenerationScript: {
            /** @description UTF-8 PostgreSQL 17 DDL, LF line endings, final newline. Deterministic. */
            sql: string;
            warnings: components["schemas"]["Issue"][];
        };
        ImportResult: {
            /** @description A canonical model document (format version 1) without table positions. */
            document: components["schemas"]["canonical-schema.v1"];
            summary: components["schemas"]["ImportSummary"];
            report: components["schemas"]["ImportReportItem"][];
            /**
             * @description The rules the script was read with (feature 012).
             * @enum {string}
             */
            dialect: "postgresql" | "sqlserver";
            /** @description The rows of the script's INSERT ... VALUES statements, as read (feature 014). Not matched to tables: the editor matches them to the model or the open schema and checks them. */
            inserts: components["schemas"]["ImportInsert"][];
        };
        ImportInsert: {
            /** @description The table name as written (folded in PostgreSQL). */
            table: string;
            line: number;
            column: number;
            /** @description The column list, or null when it was left out (then the table's column order). */
            columns: string[] | null;
            rows: components["schemas"]["ImportInsertRow"][];
        };
        ImportInsertRow: {
            line: number;
            values: (string | null | {
                /** @enum {boolean} */
                default: true;
            })[];
        };
        ImportSummary: {
            /** @description Rows read from INSERT statements (feature 014); absent from older engines. */
            rows?: number;
            tables: number;
            columns: number;
            primaryKeys: number;
            uniqueConstraints: number;
            indexes: number;
            relationships: number;
            statements: number;
            skipped: number;
            changed: number;
            errors: number;
        };
        ImportReportItem: {
            code: string;
            /** @enum {string} */
            severity: "skipped" | "changed" | "error";
            line: number;
            column?: number;
            element?: string;
            message: string;
        };
        SqlAnalysisRequest: {
            /** @description The query text, at most 102,400 bytes of UTF-8. */
            sql: string;
            /** @description The session's table names in schema public. */
            tables: string[];
        };
        SqlAnalysis: {
            allowed: boolean;
            issues: components["schemas"]["SqlIssue"][];
        };
        SqlIssue: {
            /** @enum {string} */
            reason: "syntax" | "empty" | "multiple" | "not_select" | "select_into" | "locking" | "modifying_cte" | "catalog" | "unknown_relation" | "function" | "parameter";
            message: string;
            position?: components["schemas"]["SqlPosition"];
        };
        SqlPosition: {
            /** @description 0-based, in UTF-16 code units. */
            offset: number;
            line: number;
            /** @description 1-based, in UTF-16 code units. */
            column: number;
        };
        /** ColumnId */
        ColumnId: string;
        /**
         * ObjectName
         * @description Table or column name as entered. Empty and over-63-byte names are semantic errors (SF-V002, SF-V003), not structural ones.
         */
        ObjectName: string;
        /**
         * DataType
         * @enum {string}
         */
        DataType: "smallint" | "integer" | "bigint" | "numeric" | "decimal" | "real" | "double precision" | "boolean" | "char" | "varchar" | "text" | "date" | "time" | "timestamp" | "timestamptz" | "interval" | "uuid" | "json" | "jsonb" | "bytea";
        /** PrimaryKeyId */
        PrimaryKeyId: string;
        /**
         * OptionalName
         * @description Constraint, index, or foreign-key name. null means a derived default name (contracts/naming.md).
         */
        OptionalName: string | null;
        /** ColumnIdList */
        ColumnIdList: components["schemas"]["ColumnId"][];
        /** UniqueConstraintId */
        UniqueConstraintId: string;
        /** IndexId */
        IndexId: string;
        /** TableId */
        TableId: string;
        /** Column */
        Column: {
            id: components["schemas"]["ColumnId"];
            name: components["schemas"]["ObjectName"];
            dataType: components["schemas"]["DataType"];
            length: number | null;
            precision: number | null;
            scale: number | null;
            nullable: boolean;
            /** @description Default value exactly as entered. Classified against the default grammar, never evaluated (SF-V040, SF-V041). */
            default: string | null;
            identity: boolean;
        };
        /** PrimaryKey */
        PrimaryKey: {
            id: components["schemas"]["PrimaryKeyId"];
            name: components["schemas"]["OptionalName"];
            columnIds: components["schemas"]["ColumnIdList"];
        };
        /** UniqueConstraint */
        UniqueConstraint: {
            id: components["schemas"]["UniqueConstraintId"];
            name: components["schemas"]["OptionalName"];
            columnIds: components["schemas"]["ColumnIdList"];
        };
        /**
         * Index
         * @description B-tree index over an ordered column list (FR-034, FR-035).
         */
        Index: {
            id: components["schemas"]["IndexId"];
            name: components["schemas"]["OptionalName"];
            columnIds: components["schemas"]["ColumnIdList"];
            unique: boolean;
        };
        /** ForeignKeyId */
        ForeignKeyId: string;
        /**
         * ReferentialAction
         * @enum {string}
         */
        ReferentialAction: "NO ACTION" | "RESTRICT" | "CASCADE" | "SET NULL" | "SET DEFAULT";
        /** Table */
        Table: {
            id: components["schemas"]["TableId"];
            name: components["schemas"]["ObjectName"];
            columns: components["schemas"]["Column"][];
            primaryKey: components["schemas"]["PrimaryKey"] | null;
            uniqueConstraints: components["schemas"]["UniqueConstraint"][];
            indexes: components["schemas"]["Index"][];
        };
        /** ForeignKey */
        ForeignKey: {
            id: components["schemas"]["ForeignKeyId"];
            name: components["schemas"]["OptionalName"];
            childTableId: components["schemas"]["TableId"];
            childColumnIds: components["schemas"]["ColumnIdList"];
            parentTableId: components["schemas"]["TableId"];
            parentColumnIds: components["schemas"]["ColumnIdList"];
            onDelete: components["schemas"]["ReferentialAction"];
            onUpdate: components["schemas"]["ReferentialAction"];
        };
        /** TablePosition */
        TablePosition: {
            x: number;
            y: number;
        };
        /** Viewport */
        Viewport: {
            x: number;
            y: number;
            zoomPercent: number;
        };
        /** RowId */
        RowId: string;
        /**
         * CellValue
         * @description A value in PostgreSQL's input form, or null for NULL (feature 010). A column without a key in `values` is not set: its default or identity applies.
         */
        CellValue: string | null;
        /** Row */
        Row: {
            id: components["schemas"]["RowId"];
            values: {
                [key: string]: components["schemas"]["CellValue"];
            };
        };
        /** TableData */
        TableData: {
            rows: components["schemas"]["Row"][];
        };
        /** Schema */
        Schema: {
            tables: components["schemas"]["Table"][];
            foreignKeys: components["schemas"]["ForeignKey"][];
        };
        /**
         * Layout
         * @description Canvas positions and view state only; carries no schema meaning (FR-063).
         */
        Layout: {
            tables: {
                [key: string]: components["schemas"]["TablePosition"];
            };
            viewport: components["schemas"]["Viewport"];
        };
        /**
         * Data
         * @description Table rows (feature 010, additive). Written only when a table has rows; semantic rules SF-V100 - SF-V108.
         */
        Data: {
            tables: {
                [key: string]: components["schemas"]["TableData"];
            };
        };
        /**
         * Model
         * @description SchemaForge canonical model file, format version 1 (PostgreSQL). Normative summary: specs/001-visual-schema-editor/contracts/canonical-schema-v1.md. Structural rules only; semantic rules (references, uniqueness, type applicability) are in contracts/validation-rules.md so work-in-progress files still open.
         */
        "canonical-schema.v1": {
            /** @constant */
            formatVersion: 1;
            /** @constant */
            dialect: "postgresql";
            schema: components["schemas"]["Schema"];
            layout: components["schemas"]["Layout"];
            data?: components["schemas"]["Data"];
            $defs: {
                /** TableId */
                TableId: string;
                /** ColumnId */
                ColumnId: string;
                /** PrimaryKeyId */
                PrimaryKeyId: string;
                /** UniqueConstraintId */
                UniqueConstraintId: string;
                /** IndexId */
                IndexId: string;
                /** ForeignKeyId */
                ForeignKeyId: string;
                /** ColumnIdList */
                ColumnIdList: components["schemas"]["ColumnId"][];
                /**
                 * ObjectName
                 * @description Table or column name as entered. Empty and over-63-byte names are semantic errors (SF-V002, SF-V003), not structural ones.
                 */
                ObjectName: string;
                /**
                 * OptionalName
                 * @description Constraint, index, or foreign-key name. null means a derived default name (contracts/naming.md).
                 */
                OptionalName: string | null;
                /**
                 * DataType
                 * @enum {string}
                 */
                DataType: "smallint" | "integer" | "bigint" | "numeric" | "decimal" | "real" | "double precision" | "boolean" | "char" | "varchar" | "text" | "date" | "time" | "timestamp" | "timestamptz" | "interval" | "uuid" | "json" | "jsonb" | "bytea";
                /**
                 * ReferentialAction
                 * @enum {string}
                 */
                ReferentialAction: "NO ACTION" | "RESTRICT" | "CASCADE" | "SET NULL" | "SET DEFAULT";
                /** Column */
                Column: {
                    id: components["schemas"]["ColumnId"];
                    name: components["schemas"]["ObjectName"];
                    dataType: components["schemas"]["DataType"];
                    length: number | null;
                    precision: number | null;
                    scale: number | null;
                    nullable: boolean;
                    /** @description Default value exactly as entered. Classified against the default grammar, never evaluated (SF-V040, SF-V041). */
                    default: string | null;
                    identity: boolean;
                };
                /** PrimaryKey */
                PrimaryKey: {
                    id: components["schemas"]["PrimaryKeyId"];
                    name: components["schemas"]["OptionalName"];
                    columnIds: components["schemas"]["ColumnIdList"];
                };
                /** UniqueConstraint */
                UniqueConstraint: {
                    id: components["schemas"]["UniqueConstraintId"];
                    name: components["schemas"]["OptionalName"];
                    columnIds: components["schemas"]["ColumnIdList"];
                };
                /**
                 * Index
                 * @description B-tree index over an ordered column list (FR-034, FR-035).
                 */
                Index: {
                    id: components["schemas"]["IndexId"];
                    name: components["schemas"]["OptionalName"];
                    columnIds: components["schemas"]["ColumnIdList"];
                    unique: boolean;
                };
                /** Table */
                Table: {
                    id: components["schemas"]["TableId"];
                    name: components["schemas"]["ObjectName"];
                    columns: components["schemas"]["Column"][];
                    primaryKey: components["schemas"]["PrimaryKey"] | null;
                    uniqueConstraints: components["schemas"]["UniqueConstraint"][];
                    indexes: components["schemas"]["Index"][];
                };
                /** ForeignKey */
                ForeignKey: {
                    id: components["schemas"]["ForeignKeyId"];
                    name: components["schemas"]["OptionalName"];
                    childTableId: components["schemas"]["TableId"];
                    childColumnIds: components["schemas"]["ColumnIdList"];
                    parentTableId: components["schemas"]["TableId"];
                    parentColumnIds: components["schemas"]["ColumnIdList"];
                    onDelete: components["schemas"]["ReferentialAction"];
                    onUpdate: components["schemas"]["ReferentialAction"];
                };
                /** Schema */
                Schema: {
                    tables: components["schemas"]["Table"][];
                    foreignKeys: components["schemas"]["ForeignKey"][];
                };
                /** TablePosition */
                TablePosition: {
                    x: number;
                    y: number;
                };
                /** Viewport */
                Viewport: {
                    x: number;
                    y: number;
                    zoomPercent: number;
                };
                /**
                 * Layout
                 * @description Canvas positions and view state only; carries no schema meaning (FR-063).
                 */
                Layout: {
                    tables: {
                        [key: string]: components["schemas"]["TablePosition"];
                    };
                    viewport: components["schemas"]["Viewport"];
                };
                /** RowId */
                RowId: string;
                /**
                 * CellValue
                 * @description A value in PostgreSQL's input form, or null for NULL (feature 010). A column without a key in `values` is not set: its default or identity applies.
                 */
                CellValue: string | null;
                /** Row */
                Row: {
                    id: components["schemas"]["RowId"];
                    values: {
                        [key: string]: components["schemas"]["CellValue"];
                    };
                };
                /** TableData */
                TableData: {
                    rows: components["schemas"]["Row"][];
                };
                /**
                 * Data
                 * @description Table rows (feature 010, additive). Written only when a table has rows; semantic rules SF-V100 - SF-V108.
                 */
                Data: {
                    tables: {
                        [key: string]: components["schemas"]["TableData"];
                    };
                };
            };
        };
    };
    responses: {
        /** @description Error envelope. */
        Error: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Document larger than 10 MB. */
        TooLarge: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Too many requests from this client. */
        RateLimited: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                "Retry-After"?: number;
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Document refused by the parsing rules. */
        DocumentRefused: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["DocumentRefusedError"];
            };
        };
    };
    parameters: {
        /** @description Correlation ID. Replaced with a UUID if absent or not matching the pattern. */
        RequestId: string;
    };
    requestBodies: {
        /** @description The canonical model document (canonical-schema.v1), at most 10 MB. Sent as raw JSON; the engine applies the editor's parsing rules to the bytes. */
        ModelDocument: {
            content: {
                "application/json": components["schemas"]["canonical-schema.v1"];
            };
        };
    };
    headers: {
        /** @description The correlation ID used for this request. */
        RequestId: string;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    validateModel: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID. Replaced with a UUID if absent or not matching the pattern. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ModelDocument"];
        responses: {
            /** @description Validation ran. The model may still have errors. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ValidationResult"];
                };
            };
            413: components["responses"]["TooLarge"];
            415: components["responses"]["Error"];
            422: components["responses"]["DocumentRefused"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    generateSql: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID. Replaced with a UUID if absent or not matching the pattern. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ModelDocument"];
        responses: {
            /** @description Script generated. Warnings, if any, are listed. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["GenerationScript"];
                };
            };
            413: components["responses"]["TooLarge"];
            415: components["responses"]["Error"];
            /** @description Document refused, or model has validation errors. */
            422: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DocumentRefusedError"] | components["schemas"]["ModelInvalidError"];
                };
            };
            429: components["responses"]["RateLimited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    importSql: {
        parameters: {
            query?: {
                /** @description The rules to read the script with: `auto` (detect SQL Server, otherwise PostgreSQL), `postgresql` or `sqlserver`. Another value is refused (422, SQL_REFUSED). */
                dialect?: "auto" | "postgresql" | "sqlserver";
            };
            header?: {
                /** @description Correlation ID. Replaced with a UUID if absent or not matching the pattern. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        /** @description The PostgreSQL 17 or SQL Server script, UTF-8, at most 1,048,576 bytes. */
        requestBody: {
            content: {
                "text/plain": string;
            };
        };
        responses: {
            /** @description The script was read. The report may contain errors. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ImportResult"];
                };
            };
            413: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["Error"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    analyzeSql: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID. Replaced with a UUID if absent or not matching the pattern. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SqlAnalysisRequest"];
            };
        };
        responses: {
            /** @description The query was classified. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SqlAnalysis"];
                };
            };
            413: components["responses"]["Error"];
            422: components["responses"]["Error"];
            429: components["responses"]["RateLimited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
        };
    };
}
