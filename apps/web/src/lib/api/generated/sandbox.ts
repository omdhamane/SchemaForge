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
        Error: {
            /** @enum {string} */
            code: "NOT_SIGNED_IN" | "TOKEN_EXPIRED" | "SERVICE_UNAUTHORIZED" | "PROJECT_NOT_FOUND" | "REVISION_NOT_FOUND" | "RUN_NOT_FOUND" | "RUN_EXPIRED" | "PROJECT_ARCHIVED" | "VALIDATION_FAILED" | "MODEL_INVALID" | "RUN_QUOTA" | "SANDBOX_BUSY" | "SANDBOX_UNAVAILABLE" | "RATE_LIMITED" | "REQUEST_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "ORIGIN_REFUSED" | "SERVICE_UNAVAILABLE" | "UPSTREAM_TIMEOUT" | "NOT_FOUND" | "INTERNAL_ERROR";
            message: string;
            path?: string;
            correlationId: string;
            issues?: components["schemas"]["Issue"][];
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
        /** @description RATE_LIMITED, RUN_QUOTA (429), or SANDBOX_BUSY or SANDBOX_UNAVAILABLE (503). */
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
}
