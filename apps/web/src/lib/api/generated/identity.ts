/* eslint-disable */
// GENERATED FILE — DO NOT EDIT.
// Source: packages/contracts/openapi/identity.v1.yaml
// Regenerate with: pnpm --filter contracts generate

export interface paths {
    "/api/v1/auth/sign-up": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a local account and start a session. */
        post: operations["signUp"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-in": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Sign in with email and password.
         * @description Wrong password and unknown email get the same 401 INVALID_CREDENTIALS (FR-003). While an email or client is throttled, every attempt gets 429 SIGN_IN_LOCKED before the password is checked (FR-004).
         */
        post: operations["signIn"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Get a new access token with the session cookie; slides the 7-day expiry. */
        post: operations["refreshSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/sign-out": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** End the session of this browser. Idempotent. */
        post: operations["signOut"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/auth/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The signed-in user. */
        get: operations["getCurrentUser"];
        put?: never;
        post?: never;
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
        Credentials: {
            email: string;
            password: string;
        };
        User: {
            /** Format: uuid */
            id: string;
            email: string;
        };
        Session: {
            accessToken: string;
            /** Format: date-time */
            expiresAt: string;
            user: components["schemas"]["User"];
        };
        Error: {
            /** @enum {string} */
            code: "EMAIL_INVALID" | "PASSWORD_LENGTH" | "PASSWORD_COMMON" | "EMAIL_UNAVAILABLE" | "INVALID_CREDENTIALS" | "SIGN_IN_LOCKED" | "SIGN_UP_LIMITED" | "SESSION_EXPIRED" | "NOT_SIGNED_IN" | "TOKEN_EXPIRED" | "ORIGIN_REFUSED" | "UNSUPPORTED_MEDIA_TYPE" | "VALIDATION_FAILED" | "RATE_LIMITED" | "SERVICE_UNAUTHORIZED" | "SERVICE_UNAVAILABLE" | "UPSTREAM_TIMEOUT" | "NOT_FOUND" | "INTERNAL_ERROR";
            message: string;
            /** @description Request field the error refers to, e.g. /password */
            path?: string;
            correlationId: string;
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
        /** @description SIGN_IN_LOCKED, SIGN_UP_LIMITED or RATE_LIMITED. */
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
    };
    parameters: {
        /** @description Correlation ID; kept when it matches ^[A-Za-z0-9._-]{1,64}$, otherwise replaced. */
        RequestId: string;
        SessionCookie: string;
    };
    requestBodies: {
        Credentials: {
            content: {
                "application/json": components["schemas"]["Credentials"];
            };
        };
        Empty: {
            content: {
                "application/json": Record<string, never>;
            };
        };
    };
    headers: {
        /** @description The correlation ID of this request. */
        RequestId: string;
        /** @description sf_session=<token>; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800 (cleared with Max-Age=0 on sign-out). */
        SessionCookie: string;
        /** @description Seconds until the next attempt is accepted. */
        RetryAfter: number;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    signUp: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID; kept when it matches ^[A-Za-z0-9._-]{1,64}$, otherwise replaced. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["Credentials"];
        responses: {
            /** @description Account created; the user is signed in. */
            201: {
                headers: {
                    "Set-Cookie": components["headers"]["SessionCookie"];
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            403: components["responses"]["Error"];
            /** @description EMAIL_UNAVAILABLE: the email can't be used to create an account. */
            409: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            415: components["responses"]["Error"];
            /** @description EMAIL_INVALID, PASSWORD_LENGTH or PASSWORD_COMMON. */
            422: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    signIn: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID; kept when it matches ^[A-Za-z0-9._-]{1,64}$, otherwise replaced. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: components["requestBodies"]["Credentials"];
        responses: {
            /** @description Signed in. */
            200: {
                headers: {
                    "Set-Cookie": components["headers"]["SessionCookie"];
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            401: components["responses"]["Error"];
            403: components["responses"]["Error"];
            415: components["responses"]["Error"];
            422: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    refreshSession: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID; kept when it matches ^[A-Za-z0-9._-]{1,64}$, otherwise replaced. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: {
                sf_session?: components["parameters"]["SessionCookie"];
            };
        };
        requestBody?: components["requestBodies"]["Empty"];
        responses: {
            /** @description Session renewed. */
            200: {
                headers: {
                    "Set-Cookie": components["headers"]["SessionCookie"];
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Session"];
                };
            };
            /** @description SESSION_EXPIRED: no cookie, unknown, revoked or expired session. */
            401: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            403: components["responses"]["Error"];
            415: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    signOut: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID; kept when it matches ^[A-Za-z0-9._-]{1,64}$, otherwise replaced. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: {
                sf_session?: components["parameters"]["SessionCookie"];
            };
        };
        requestBody?: components["requestBodies"]["Empty"];
        responses: {
            /** @description Session revoked (or there was none); the cookie is cleared. */
            204: {
                headers: {
                    "Set-Cookie": components["headers"]["SessionCookie"];
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            403: components["responses"]["Error"];
            415: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
    getCurrentUser: {
        parameters: {
            query?: never;
            header?: {
                /** @description Correlation ID; kept when it matches ^[A-Za-z0-9._-]{1,64}$, otherwise replaced. */
                "X-Request-ID"?: components["parameters"]["RequestId"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The user of the access token. */
            200: {
                headers: {
                    "X-Request-ID": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["User"];
                };
            };
            401: components["responses"]["Error"];
            429: components["responses"]["Limited"];
            500: components["responses"]["Error"];
            503: components["responses"]["Error"];
            504: components["responses"]["Error"];
        };
    };
}
