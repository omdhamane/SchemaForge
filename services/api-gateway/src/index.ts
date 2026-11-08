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
});

const port = Number(process.env.PORT ?? 8081);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ host: "0.0.0.0", port });
