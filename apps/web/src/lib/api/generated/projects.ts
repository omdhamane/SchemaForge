/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/openapi/projects.v1.yaml
// Regenerate with: pnpm --filter contracts generate

export interface paths {
    "/api/v1/projects": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The signed-in user's projects, most recently modified first. */
        get: operations["listProjects"];
        put?: never;
        /** Create a project whose revision 1 is the request body (empty model or imported file). */
        post: operations["createProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/overview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Manage schemas (feature 015): every project of the signed-in user, active and archived, with its revision count, the total size of its stored revisions and the table and row counts of its latest revision. Most recently modified first. */
        get: operations["projectsOverview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        /** One project's metadata (latest revision number included). */
        get: operations["getProject"];
        put?: never;
        post?: never;
        /** Permanently delete a project and all its revisions (feature 015). Through the gateway, the caller's sandbox runs and worksheet sessions of the project are ended first. Owner only: another user's project is answered exactly like an unknown one. */
        delete: operations["deleteProject"];
        options?: never;
        head?: never;
        /** Rename, archive or restore to the list. Creates no revision. */
        patch: operations["updateProject"];
        trace?: never;
    };
    "/api/v1/projects/{projectId}/duplicate": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** New project "<name> (copy)" whose revision 1 is this project's latest revision. */
        post: operations["duplicateProject"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/revisions": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        /** Revisions, newest first, 50 per page. */
        get: operations["listRevisions"];
        put?: never;
        /** Store the body as revision baseRevision + 1 if baseRevision is still the latest. */
        post: operations["saveRevision"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/revisions/{number}/document": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
                number: components["parameters"]["RevisionNumber"];
            };
            cookie?: never;
        };
        /** The stored model document of one revision, byte for byte. */
        get: operations["getRevisionDocument"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/revisions/{number}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
                number: components["parameters"]["RevisionNumber"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Store revision {number}'s document as a new latest revision (kind restore). */
        post: operations["restoreRevision"];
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
        Project: {
            /** Format: uuid */
            id: string;
            name: string;
            archived: boolean;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            updatedAt: string;
            latestRevision: number;
        };
        ProjectOverview: {
            /** Format: uuid */
            id: string;
            name: string;
            archived: boolean;
            /** Format: date-time */
            createdAt: string;
            /** Format: date-time */
            updatedAt: string;
            latestRevision: number;
            revisions: number;
            /** @description Total UTF-8 size of the stored revision documents (approximate storage). */
            storageBytes: number;
            /** @description Tables in the latest revision. */
            tables: number;
            /** @description Rows in the latest revision. */
            rows: number;
        };
        Revision: {
            number: number;
            /** @enum {string} */
            kind: "create" | "import" | "duplicate" | "manual" | "autosave" | "restore";
            restoredFrom?: number;
            /** Format: date-time */
            createdAt: string;
            sizeBytes: number;
        };
        SaveResult: {
            unchanged: boolean;
            revision?: components["schemas"]["Revision"];
            project: components["schemas"]["Project"];
        };
        Error: {
            /** @enum {string} */
            code: "PROJECT_NOT_FOUND" | "REVISION_NOT_FOUND" | "NAME_INVALID" | "DOCUMENT_REFUSED" | "DOCUMENT_TOO_LARGE" | "REVISION_CONFLICT" | "PROJECT_ARCHIVED" | "NOT_SIGNED_IN" | "TOKEN_EXPIRED" | "ORIGIN_REFUSED" | "UNSUPPORTED_MEDIA_TYPE" | "VALIDATION_FAILED" | "RATE_LIMITED" | "SERVICE_UNAUTHORIZED" | "CALLER_NOT_ALLOWED" | "SERVICE_UNAVAILABLE" | "UPSTREAM_TIMEOUT" | "NOT_FOUND" | "INTERNAL_ERROR";
            message: string;
            /** @description JSON Pointer (DOCUMENT_REFUSED) or request field */
            path?: string;
            /**
             * @description DOCUMENT_REFUSED only; the stage of contracts/document-checks.md.
             * @enum {string}
             */
            reason?: "INVALID_UTF8" | "INVALID_JSON" | "INVALID_UNICODE" | "NOT_A_MODEL" | "UNSUPPORTED_FORMAT_VERSION" | "SCHEMA_VIOLATION";
            /** @description REVISION_CONFLICT only. */
            latestRevision?: number;
            correlationId: string;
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
        /** @description Error envelope (Constitution III.6). */
        Error: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description RATE_LIMITED. */
        Limited: {
            headers: {
                "Retry-After": components["headers"]["RetryAfter"];
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description REVISION_CONFLICT (latestRevision given) or PROJECT_ARCHIVED; nothing changed. */
        Conflict: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description DOCUMENT_REFUSED (reason, path) or NAME_INVALID; nothing stored. */
        Refused: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
    };
    parameters: {
        RequestId: string;
        /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
        ProjectId: string;
        RevisionNumber: number;
    };
    requestBodies: {
        /** @description Raw canonical-schema v1 document, at most 10,485,760 bytes (FR-026). */
        ModelDocument: {
            content: {
                "application/json": components["schemas"]["canonical-schema.v1"];
            };
        };
    };
    headers: {
        RequestId: string;
        RetryAfter: number;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listProjects: {
        parameters: {
            query?: {
                /** @description false (default) lists active projects, true lists archived ones. */
                archived?: boolean;
            };
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The list (possibly empty). */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        projects: components["schemas"]["Project"][];
                    };
                };
            };
            401: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    createProject: {
        parameters: {
            query: {
                name: string;
                kind: "create" | "import";
            };
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ModelDocument"];
        responses: {
            /** @description Project created. */
            201: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            401: components["responses"]["Error"];
            413: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["Refused"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    projectsOverview: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The overview (possibly empty). */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        projects: components["schemas"]["ProjectOverview"][];
                    };
                };
            };
            401: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    getProject: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The project. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    deleteProject: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    updateProject: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    name?: string;
                    archived?: boolean;
                };
            };
        };
        responses: {
            /** @description The updated project. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    duplicateProject: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The copy. */
            201: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Project"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    listRevisions: {
        parameters: {
            query?: {
                /** @description Only revisions with a lower number (next page). */
                before?: number;
            };
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description One page. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        revisions: components["schemas"]["Revision"][];
                        /** @description Pass as `before` for the next page; absent on the last page. */
                        nextBefore?: number;
                    };
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    saveRevision: {
        parameters: {
            query: {
                baseRevision: number;
                kind: "manual" | "autosave";
            };
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["ModelDocument"];
        responses: {
            /** @description The document equals the latest revision; nothing was stored. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaveResult"];
                };
            };
            /** @description New revision stored. */
            201: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaveResult"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            409: components["responses"]["Conflict"];
            413: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["Refused"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    getRevisionDocument: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
                number: components["parameters"]["RevisionNumber"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Canonical-schema v1 document. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["canonical-schema.v1"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    restoreRevision: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                /** @description Not a UUID → 404 PROJECT_NOT_FOUND, like an unknown project. */
                projectId: components["parameters"]["ProjectId"];
                number: components["parameters"]["RevisionNumber"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    baseRevision: number;
                };
            };
        };
        responses: {
            /** @description New revision stored. */
            201: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaveResult"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            409: components["responses"]["Conflict"];
            415: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
}
