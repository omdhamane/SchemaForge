/**
 * Checks the user's access token before a protected request is forwarded (FR-041, FR-042;
 * research R4, ADR-0011). The receiving service checks it again; the gateway only refuses early
 * and forwards the token unchanged.
 *
 * Tokens are ES256 JWTs signed by identity-service with a key it creates at every start and
 * publishes as a JWKS file on a read-only volume. On an unknown `kid` the file is re-read, at most
 * once per `reloadMs`. A missing or unreadable file means every token is refused, never accepted.
 */
import { readFile } from "node:fs/promises";
import {
  createLocalJWKSet,
  errors,
  jwtVerify,
  type JSONWebKeySet,
  type JWTVerifyResult,
} from "jose";

export const ISSUER = "schemaforge-identity";
export const AUDIENCE = "schemaforge-api";
export const DEFAULT_JWKS_RELOAD_MS = 5000;

export type TokenCheck =
  { ok: true; subject: string } | { ok: false; code: "NOT_SIGNED_IN" | "TOKEN_EXPIRED" };

export interface UserAuth {
  check(authorization: string | undefined): Promise<TokenCheck>;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;

export function createUserAuth(
  jwksFile: string | undefined,
  reloadMs = DEFAULT_JWKS_RELOAD_MS,
): UserAuth {
  let keySet: ReturnType<typeof createLocalJWKSet> | null = null;
  let loadedAt = Number.NEGATIVE_INFINITY;

  const due = () => Date.now() - loadedAt >= reloadMs;

  async function load(): Promise<void> {
    loadedAt = Date.now();
    keySet = null;
    if (!jwksFile) return;
    try {
      keySet = createLocalJWKSet(JSON.parse(await readFile(jwksFile, "utf8")) as JSONWebKeySet);
    } catch {
      // Missing, unreadable or malformed: refuse every token until a good file appears.
      keySet = null;
    }
  }

  const verifyWith = (token: string, keys: ReturnType<typeof createLocalJWKSet>) =>
    jwtVerify(token, keys, {
      algorithms: ["ES256"],
      issuer: ISSUER,
      audience: AUDIENCE,
      clockTolerance: 30,
    });

  async function verify(token: string): Promise<JWTVerifyResult> {
    if (keySet === null && due()) await load();
    if (keySet === null) throw new errors.JWKSNoMatchingKey();
    try {
      return await verifyWith(token, keySet);
    } catch (error) {
      // identity-service restarted with a new key: read the file again (rate-limited).
      if (error instanceof errors.JWKSNoMatchingKey && due()) {
        await load();
        if (keySet !== null) return verifyWith(token, keySet);
      }
      throw error;
    }
  }

  return {
    async check(authorization) {
      const token = BEARER.exec(authorization ?? "")?.[1];
      if (!token) return { ok: false, code: "NOT_SIGNED_IN" };
      try {
        const { payload } = await verify(token);
        return typeof payload.sub === "string" && payload.sub !== ""
          ? { ok: true, subject: payload.sub }
          : { ok: false, code: "NOT_SIGNED_IN" };
      } catch (error) {
        return {
          ok: false,
          code: error instanceof errors.JWTExpired ? "TOKEN_EXPIRED" : "NOT_SIGNED_IN",
        };
      }
    },
  };
}
