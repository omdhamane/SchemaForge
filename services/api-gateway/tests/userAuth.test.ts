/**
 * T028 (FR-041, FR-042; research R4): the gateway checks the user's access token before it
 * forwards /api/v1/auth/me and /api/v1/projects/**, and forwards a valid token unchanged.
 */
import { rmSync } from "node:fs";
import { SignJWT, UnsecuredJWT } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import {
  AUDIENCE,
  ISSUER,
  accessToken,
  newSigningKey,
  startHarness,
  writeJwks,
  type Harness,
} from "./support/mvp2.js";

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const get = (url: string, token?: string) =>
  h!.gateway.inject({
    method: "GET",
    url,
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });

async function expectRefused(url: string, token: string | undefined, code: string) {
  const response = await get(url, token);
  expect(response.statusCode).toBe(401);
  expect(response.json().code).toBe(code);
  expect(h!.projects.requests).toHaveLength(0);
  expect(h!.identity.requests).toHaveLength(0);
}

describe.each(["/api/v1/projects", "/api/v1/auth/me"])("%s", (url) => {
  it("without a token → 401 NOT_SIGNED_IN, nothing forwarded", async () => {
    h = await startHarness();
    await expectRefused(url, undefined, "NOT_SIGNED_IN");
  });

  it.each(["", "not-a-jwt", "a.b.c"])(
    "with a malformed token %j → 401 NOT_SIGNED_IN",
    async (token) => {
      h = await startHarness();
      await expectRefused(url, token, "NOT_SIGNED_IN");
    },
  );

  it("with an expired token → 401 TOKEN_EXPIRED", async () => {
    h = await startHarness();
    const token = await accessToken(h.key, { expiresIn: Math.floor(Date.now() / 1000) - 120 });
    await expectRefused(url, token, "TOKEN_EXPIRED");
  });

  it("with alg none → 401 NOT_SIGNED_IN", async () => {
    h = await startHarness();
    const token = new UnsecuredJWT({ sid: "s" })
      .setSubject("u")
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime("15m")
      .encode();
    await expectRefused(url, token, "NOT_SIGNED_IN");
  });

  it("with HS256 (the public key's x as a shared secret) → 401 NOT_SIGNED_IN", async () => {
    h = await startHarness();
    const token = await new SignJWT({ sid: "s" })
      .setProtectedHeader({ alg: "HS256", kid: h.key.kid })
      .setSubject("u")
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime("15m")
      .sign(new TextEncoder().encode(String(h.key.jwk.x)));
    await expectRefused(url, token, "NOT_SIGNED_IN");
  });

  it.each([
    ["issuer", { issuer: "someone-else" }],
    ["audience", { audience: "another-api" }],
  ])("with a wrong %s → 401 NOT_SIGNED_IN", async (_name, claims) => {
    h = await startHarness();
    await expectRefused(url, await accessToken(h.key, claims), "NOT_SIGNED_IN");
  });

  it("with a token from an unknown key → 401 NOT_SIGNED_IN", async () => {
    h = await startHarness();
    const stranger = await newSigningKey("kid-stranger");
    await expectRefused(url, await accessToken(stranger), "NOT_SIGNED_IN");
  });

  it("with a valid token → forwarded with Authorization unchanged", async () => {
    h = await startHarness();
    const token = await accessToken(h.key);
    const response = await get(url, token);
    expect(response.statusCode).toBe(200);
    const upstream = url.startsWith("/api/v1/auth") ? h.identity : h.projects;
    expect(upstream.requests[0]!.headers.authorization).toBe(`Bearer ${token}`);
  });
});

describe("JWKS file", () => {
  it("reloads the file on an unknown kid (identity-service restarted with a new key)", async () => {
    h = await startHarness({ jwksReloadMs: 0 });
    const next = await newSigningKey("kid-2");
    writeJwks(h.jwksFile, [next]);
    const response = await get("/api/v1/projects", await accessToken(next));
    expect(response.statusCode).toBe(200);
  });

  it("reloads at most once per interval", async () => {
    h = await startHarness({ jwksReloadMs: 60_000 });
    // The first request loads the file; the new key appears afterwards.
    expect((await get("/api/v1/projects", await accessToken(h.key))).statusCode).toBe(200);
    const next = await newSigningKey("kid-3");
    writeJwks(h.jwksFile, [h.key, next]);
    const first = await get("/api/v1/projects", await accessToken(next));
    expect(first.statusCode).toBe(401);
  });

  it("missing file: protected routes refuse every token, engine routes keep working", async () => {
    h = await startHarness({ jwksReloadMs: 0 });
    rmSync(h.jwksFile);
    const token = await accessToken(h.key);
    const refused = await get("/api/v1/projects", token);
    expect(refused.statusCode).toBe(401);
    expect(refused.json().code).toBe("NOT_SIGNED_IN");
    expect(h.projects.requests).toHaveLength(0);
    const sql = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/validate",
      payload: "{}",
      headers: { "content-type": "application/json" },
    });
    expect(sql.statusCode).toBe(200);
    // The file appears again: tokens are accepted.
    writeJwks(h.jwksFile, [h.key]);
    expect((await get("/api/v1/projects", token)).statusCode).toBe(200);
  });

  it("sign-in and the other session endpoints need no access token", async () => {
    h = await startHarness();
    const response = await h.gateway.inject({
      method: "POST",
      url: "/api/v1/auth/sign-in",
      payload: "{}",
      headers: { "content-type": "application/json" },
    });
    expect(response.statusCode).toBe(200);
  });
});
