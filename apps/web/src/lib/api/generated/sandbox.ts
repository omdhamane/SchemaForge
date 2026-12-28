/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/openapi/sandbox.v1.yaml
// Regenerate with: pnpm --filter contracts generate

export interface paths {
    "/api/v1/projects/{projectId}/sandbox-runs": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        /** The project's runs that have not expired, newest first. */
        get: operations["listSandboxRuns"];
        put?: never;
        /** Queue a run of a saved revision (latest when revision is null). */
        post: operations["requestSandboxRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/sandbox-runs/{runId}": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        /** A run with its log and, when it succeeded, its result. */
        get: operations["getSandboxRun"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/sandbox-runs/{runId}/script": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        /** The exact script the run executed (FR-024a). */
        get: operations["getSandboxRunScript"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/sandbox-runs/{runId}/cancel": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancel a queued or running run (FR-026). Cancelling a finished run changes nothing. */
        post: operations["cancelSandboxRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/sandbox": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Feature 015: called by the gateway before a project is deleted permanently. Ends the caller's worksheet sessions of the project and deletes the caller's finished runs of it; queued and running runs are cancelled and expire after their retention. Only the token subject's sessions and runs are touched, so the answer is 204 for any project ID. */
        delete: operations["forgetProjectSandbox"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/worksheet-sessions": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a read-only SQL Worksheet session for a saved revision (latest when revision is null).
         * @description Feature 018 (ADR-0018). Synchronous: answers when the session's database, cloned from the hardened worksheet template, holds the schema and its rows, and its read-only role exists (at most about 30 s). One active session per user, 10 per hour (WORKSHEET_SESSION_QUOTA).
         */
        post: operations["startWorksheetSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/worksheet-sessions/{sessionId}": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        /** The worksheet session, ready or ended. */
        get: operations["getWorksheetSession"];
        put?: never;
        post?: never;
        /** End the session now; its database and both roles are dropped. */
        delete: operations["endWorksheetSession"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/worksheet-sessions/{sessionId}/queries": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Run one read-only query in the session.
         * @description The schema engine checks the query first (one SELECT, VALUES or TABLE over the session's tables and allowed functions); a refusal is 422 SQL_SYNTAX or QUERY_NOT_ALLOWED with a reason and position, and the database isn't contacted. An allowed query runs as the session's read-only role, in a read-only transaction, as one cursor, for at most 30 s; the first 10,000 rows or 5 MB come back. Per user: 60 queries per hour (WORKSHEET_QUERY_QUOTA) and 2 at once (WORKSHEET_BUSY); per worker: 4 at once (WORKSHEET_CAPACITY, Retry-After 2). Refusals of the gate and of capacity don't count against the hour.
         */
        post: operations["runWorksheetQuery"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/projects/{projectId}/worksheet-sessions/{sessionId}/queries/{queryId}": {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
                queryId: components["parameters"]["QueryId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Cancel a running query; it answers QUERY_CANCELLED. */
        delete: operations["cancelWorksheetQuery"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** @enum {string} */
        RunStatus: "queued" | "running" | "succeeded" | "failed" | "timedOut" | "cancelled";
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
        Run: components["schemas"]["RunFields"];
        RunFields: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            projectId: string;
            revision: number;
            status: components["schemas"]["RunStatus"];
            /** @enum {string|null} */
            failureCode?: "SQL_ERROR" | "TIME_LIMIT" | "DISK_LIMIT" | "SIZE_LIMIT" | "MEMORY_LIMIT" | "SCRIPT_MISMATCH" | "WORKER_STOPPED" | "QUEUE_EXPIRED" | null;
            limitReached?: string | null;
            queuePosition?: number | null;
            scriptSha256: string;
            scriptBytes: number;
            /** Format: date-time */
            queuedAt: string;
            /** Format: date-time */
            startedAt?: string | null;
            /** Format: date-time */
            finishedAt?: string | null;
            /** Format: date-time */
            expiresAt: string;
            warnings: components["schemas"]["Issue"][];
        };
        RunDetail: components["schemas"]["RunFields"] & {
            log: components["schemas"]["LogEntry"][];
            result?: components["schemas"]["RunResult"] | null;
        };
        LogEntry: {
            /** Format: date-time */
            at: string;
            /** @enum {string} */
            kind: "timeline" | "notice" | "error";
            message: string;
            detail?: string | null;
            hint?: string | null;
            sqlState?: string | null;
            line?: number | null;
            column?: number | null;
        };
        RunResult: {
            tables: {
                schema: string;
                name: string;
                columns: {
                    name: string;
                    position: number;
                    type: string;
                    nullable: boolean;
                    default?: string | null;
                    /** @enum {string|null} */
                    identity?: "always" | "byDefault" | null;
                }[];
                constraints: {
                    name: string;
                    /** @enum {string} */
                    kind: "primaryKey" | "unique" | "foreignKey" | "check";
                    columns: string[];
                    definition: string;
                    references?: {
                        table: string;
                        columns: string[];
                        /** @enum {string} */
                        onDelete: "noAction" | "restrict" | "cascade" | "setNull" | "setDefault";
                        /** @enum {string} */
                        onUpdate: "noAction" | "restrict" | "cascade" | "setNull" | "setDefault";
                    } | null;
                }[];
                indexes: {
                    name: string;
                    columns: string[];
                    unique: boolean;
                    method: string;
                }[];
                /** @description Feature 010 (ADR-0016): up to 100 stored rows (values as text, cut at 200 characters) and the table's row count. Absent for a table without rows. */
                rows?: {
                    columns: string[];
                    values: (string | null)[][];
                    total: number;
                };
            }[];
        };
        WorksheetSession: {
            /** Format: uuid */
            id: string;
            /** Format: uuid */
            projectId: string;
            revision: number;
            /** @enum {string} */
            status: "ready" | "ended";
            /** Format: date-time */
            createdAt: string;
            /**
             * Format: date-time
             * @description 15 minutes after createdAt.
             */
            expiresAt: string;
            /** Format: date-time */
            endedAt: string | null;
            /** @enum {string|null} */
            endReason: "closed" | "expired" | "lost" | null;
            tables: components["schemas"]["WorksheetTable"][];
            limits: components["schemas"]["WorksheetLimits"];
        };
        WorksheetTable: {
            name: string;
            columns: components["schemas"]["WorksheetColumn"][];
        };
        WorksheetColumn: {
            name: string;
            /** @description PostgreSQL's type name, such as integer or character varying. */
            type: string;
        };
        WorksheetLimits: {
            timeoutMs: number;
            maxRows: number;
            maxBytes: number;
            maxQueryBytes: number;
            queriesPerHour: number;
            concurrentPerUser: number;
        };
        WorksheetQuery: {
            /**
             * Format: uuid
             * @description Chosen by the client, so it can cancel the query while it runs.
             */
            queryId: string;
            /** @description At most 102,400 bytes of UTF-8 (413 QUERY_TOO_LARGE). */
            sql: string;
        };
        WorksheetResult: {
            /** Format: uuid */
            queryId: string;
            columns: components["schemas"]["WorksheetColumn"][];
            /** @description Values as PostgreSQL's text output; null is SQL NULL. */
            rows: (string | null)[][];
            rowCount: number;
            /**
             * @description rows when only the first maxRows came back, bytes when the maxBytes limit stopped it.
             * @enum {string|null}
             */
            truncated: "rows" | "bytes" | null;
            elapsedMs: number;
        };
        WorksheetPosition: {
            /** @description 0-based, in UTF-16 code units. */
            offset: number;
            line: number;
            /** @description 1-based, in UTF-16 code units. */
            column: number;
        };
        Error: {
            /** @enum {string} */
            code: "NOT_SIGNED_IN" | "TOKEN_EXPIRED" | "SERVICE_UNAUTHORIZED" | "PROJECT_NOT_FOUND" | "REVISION_NOT_FOUND" | "RUN_NOT_FOUND" | "RUN_EXPIRED" | "PROJECT_ARCHIVED" | "VALIDATION_FAILED" | "MODEL_INVALID" | "RUN_QUOTA" | "SANDBOX_BUSY" | "SANDBOX_UNAVAILABLE" | "RATE_LIMITED" | "REQUEST_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "ORIGIN_REFUSED" | "SERVICE_UNAVAILABLE" | "UPSTREAM_TIMEOUT" | "NOT_FOUND" | "INTERNAL_ERROR" | "WORKSHEET_SESSION_NOT_FOUND" | "WORKSHEET_SESSION_ENDED" | "WORKSHEET_SESSION_FAILED" | "WORKSHEET_SESSION_QUOTA" | "WORKSHEET_QUERY_QUOTA" | "WORKSHEET_BUSY" | "WORKSHEET_CAPACITY" | "SQL_SYNTAX" | "QUERY_NOT_ALLOWED" | "QUERY_TOO_LARGE" | "QUERY_TIMEOUT" | "QUERY_RESOURCE_LIMIT" | "QUERY_ERROR" | "QUERY_CANCELLED";
            message: string;
            path?: string;
            correlationId: string;
            issues?: components["schemas"]["Issue"][];
            /**
             * @description Feature 018, with QUERY_NOT_ALLOWED and SQL_SYNTAX.
             * @enum {string}
             */
            reason?: "syntax" | "empty" | "multiple" | "not_select" | "select_into" | "locking" | "modifying_cte" | "catalog" | "unknown_relation" | "function" | "parameter";
            position?: components["schemas"]["WorksheetPosition"];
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
        /** @description RATE_LIMITED, RUN_QUOTA, WORKSHEET_SESSION_QUOTA, WORKSHEET_QUERY_QUOTA or WORKSHEET_BUSY (429), or SANDBOX_BUSY, SANDBOX_UNAVAILABLE or WORKSHEET_CAPACITY (503). */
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
        /** @description A worksheet query error (feature 018): SQL_SYNTAX or QUERY_NOT_ALLOWED (422, with reason and position), QUERY_RESOURCE_LIMIT (422), QUERY_ERROR (400, with PostgreSQL's sanitised message and position when it has one), QUERY_CANCELLED (409) or QUERY_TIMEOUT (504). */
        WorksheetError: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description VALIDATION_FAILED (request body), or MODEL_INVALID with the engine's issues (FR-004). */
        ModelInvalid: {
            headers: {
                "X-Request-ID": components["headers"]["RequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"] & {
                    issues?: components["schemas"]["Issue"][];
                };
            };
        };
    };
    parameters: {
        RequestId: string;
        ProjectId: string;
        RunId: string;
        SessionId: string;
        QueryId: string;
    };
    requestBodies: never;
    headers: {
        RequestId: string;
        /** @description Seconds until a retry can succeed. */
        RetryAfter: number;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    listSandboxRuns: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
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
                        runs: components["schemas"]["Run"][];
                    };
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            503: components["responses"]["Limited"];
        };
    };
    requestSandboxRun: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    revision?: number | null;
                };
            };
        };
        responses: {
            /** @description Queued. */
            202: {
                headers: {
                    Location?: string;
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Run"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            409: components["responses"]["Error"];
            413: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["ModelInvalid"];
            429: components["responses"]["Limited"];
            503: components["responses"]["Limited"];
        };
    };
    getSandboxRun: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The run. Poll with If-None-Match; an unchanged run is a 304. */
            200: {
                headers: {
                    ETag?: string;
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RunDetail"];
                };
            };
            /** @description Not modified since the ETag in If-None-Match. */
            304: {
                headers: {
                    ETag?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            410: components["responses"]["Error"];
        };
    };
    getSandboxRunScript: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The script, UTF-8. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "text/plain": string;
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            410: components["responses"]["Error"];
        };
    };
    cancelSandboxRun: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The run after the request. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Run"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            410: components["responses"]["Error"];
            503: components["responses"]["Limited"];
        };
    };
    forgetProjectSandbox: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Done (also when there was nothing to end or delete). */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Error"];
        };
    };
    startWorksheetSession: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    revision?: number | null;
                };
            };
        };
        responses: {
            /** @description The session is ready. */
            201: {
                headers: {
                    Location?: string;
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorksheetSession"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            409: components["responses"]["Error"];
            413: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["ModelInvalid"];
            429: components["responses"]["Limited"];
            503: components["responses"]["Limited"];
        };
    };
    getWorksheetSession: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The session. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorksheetSession"];
                };
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
        };
    };
    endWorksheetSession: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Ended (also when it had already ended). */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
        };
    };
    runWorksheetQuery: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["WorksheetQuery"];
            };
        };
        responses: {
            /** @description The query ran. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["WorksheetResult"];
                };
            };
            400: components["responses"]["WorksheetError"];
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
            409: components["responses"]["WorksheetError"];
            410: components["responses"]["Error"];
            413: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["WorksheetError"];
            429: components["responses"]["Limited"];
            503: components["responses"]["Limited"];
            504: components["responses"]["WorksheetError"];
        };
    };
    cancelWorksheetQuery: {
        parameters: {
            query?: never;
            header?: {
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path: {
                projectId: components["parameters"]["ProjectId"];
                sessionId: components["parameters"]["SessionId"];
                queryId: components["parameters"]["QueryId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The cancel was sent (also when the query had already finished). */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            401: components["responses"]["Error"];
            404: components["responses"]["Error"];
        };
    };
}
