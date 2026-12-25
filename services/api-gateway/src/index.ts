/** Entry point: reads settings from the environment (see README) and starts the gateway. */
import { buildServer } from "./server.js";

/** An optional positive integer setting; anything else keeps the documented default. */
function positiveInt<K extends string>(name: string, key: K): Partial<Record<K, number>> {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? ({ [key]: value } as Record<K, number>) : {};
}

const app = buildServer({
  engineUrl: process.env.SF_ENGINE_URL ?? "http://schema-engine:8000",
  identityFile: process.env.SF_IDENTITY_FILE ?? "/run/sf-identity/token",
  logLevel: process.env.SF_LOG_LEVEL ?? "info",
  ...positiveInt("SF_ENGINE_TIMEOUT_MS", "engineTimeoutMs"),
  ...positiveInt("SF_RATE_LIMIT_PER_MINUTE", "rateLimitPerMinute"),
  // Feature 004 (README, research R8).
  ...(process.env.SF_IDENTITY_URL ? { identityUrl: process.env.SF_IDENTITY_URL } : {}),
  ...(process.env.SF_PROJECT_URL ? { projectUrl: process.env.SF_PROJECT_URL } : {}),
  identityTokenFile: process.env.SF_IDENTITY_TOKEN_FILE ?? "/run/sf-identity-service/token",
  projectTokenFile: process.env.SF_PROJECT_TOKEN_FILE ?? "/run/sf-project-service/token",
  jwksFile: process.env.SF_JWKS_FILE ?? "/run/sf-keys/jwks.json",
  ...positiveInt("SF_AUTH_RATE_LIMIT_PER_MINUTE", "authRateLimitPerMinute"),
  ...positiveInt("SF_PROJECT_RATE_LIMIT_PER_MINUTE", "projectRateLimitPerMinute"),
  ...positiveInt("SF_UPSTREAM_TIMEOUT_MS", "upstreamTimeoutMs"),
  // Feature 005 (research R15).
  ...(process.env.SF_SANDBOX_URL ? { sandboxUrl: process.env.SF_SANDBOX_URL } : {}),
  sandboxTokenFile: process.env.SF_SANDBOX_TOKEN_FILE ?? "/run/sf-sandbox-orchestrator/token",
  ...positiveInt("SF_SANDBOX_RATE_LIMIT_PER_MINUTE", "sandboxRateLimitPerMinute"),
  ...positiveInt("SF_SANDBOX_API_RATE_LIMIT_PER_MINUTE", "sandboxApiRateLimitPerMinute"),
  // Feature 018 (ADR-0018).
  ...positiveInt("SF_SANDBOX_WORKSHEET_RATE_LIMIT_PER_MINUTE", "worksheetRateLimitPerMinute"),
});

const port = Number(process.env.PORT ?? 8081);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ host: "0.0.0.0", port });
