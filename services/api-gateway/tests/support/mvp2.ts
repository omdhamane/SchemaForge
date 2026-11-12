/**
 * Feature 004 test harness: a gateway with stub engine, identity and projects upstreams, their
 * credential files, and an ES256 test key published as a JWKS file (research R4, R8, R9).
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from "jose";
import { buildServer, type GatewayOptions } from "../../src/server.js";
import { TOKEN_A, identityFile, startStubEngine, type StubEngine } from "./stubEngine.js";

export const IDENTITY_TOKEN = "I".repeat(43);
export const PROJECT_TOKEN = "P".repeat(43);
export const SANDBOX_TOKEN = "S".repeat(43);
export const ISSUER = "schemaforge-identity";
export const AUDIENCE = "schemaforge-api";

export interface SigningKey {
  kid: string;
  privateKey: CryptoKey;
  jwk: JWK;
}

export async function newSigningKey(
  kid = `kid-${Math.random().toString(36).slice(2)}`,
): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" };
  return { kid, privateKey, jwk };
}

export function writeJwks(path: string, keys: SigningKey[]): void {
  writeFileSync(path, JSON.stringify({ keys: keys.map((k) => k.jwk) }));
}

/** A valid access token by default; override claims or the expiry to make it invalid. */
export async function accessToken(
  key: SigningKey,
  options: { sub?: string; issuer?: string; audience?: string; expiresIn?: string | number } = {},
): Promise<string> {
  return new SignJWT({ sid: "session-1" })
    .setProtectedHeader({ alg: "ES256", kid: key.kid })
    .setSubject(options.sub ?? "0196f0a0-0000-7000-8000-000000000001")
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE)
    .setIssuedAt()
    .setJti(crypto.randomUUID())
    .setExpirationTime(options.expiresIn ?? "15m")
    .sign(key.privateKey);
}

export interface Harness {
  gateway: FastifyInstance;
  engine: StubEngine;
  identity: StubEngine;
  projects: StubEngine;
  sandbox: StubEngine;
  key: SigningKey;
  jwksFile: string;
  identityTokenFile: string;
  projectTokenFile: string;
  close(): Promise<void>;
}

export async function startHarness(options: Partial<GatewayOptions> = {}): Promise<Harness> {
  const [engine, identity, projects, sandbox] = await Promise.all([
    startStubEngine(),
    startStubEngine(),
    startStubEngine(),
    startStubEngine(),
  ]);
  const dir = mkdtempSync(join(tmpdir(), "sf-gateway-mvp2-"));
  const key = await newSigningKey("kid-1");
  const jwksFile = join(dir, "jwks.json");
  writeJwks(jwksFile, [key]);
  const identityTokenFile = join(dir, "identity-token");
  const projectTokenFile = join(dir, "project-token");
  writeFileSync(identityTokenFile, IDENTITY_TOKEN);
  writeFileSync(projectTokenFile, PROJECT_TOKEN);
  const sandboxTokenFile = join(dir, "sandbox-token");
  writeFileSync(sandboxTokenFile, SANDBOX_TOKEN);
  const gateway = buildServer({
    engineUrl: engine.url,
    identityFile: identityFile(TOKEN_A),
    identityUrl: identity.url,
    projectUrl: projects.url,
    identityTokenFile,
    projectTokenFile,
    sandboxUrl: sandbox.url,
    sandboxTokenFile,
    jwksFile,
    logLevel: "silent",
    ...options,
  });
  return {
    gateway,
    engine,
    identity,
    projects,
    sandbox,
    key,
    jwksFile,
    identityTokenFile,
    projectTokenFile,
    async close() {
      await gateway.close();
      await Promise.all([engine.close(), identity.close(), projects.close(), sandbox.close()]);
    },
  };
}
