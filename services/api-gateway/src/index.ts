/** Entry point: reads settings from the environment (see README) and starts the gateway. */
import { buildServer } from "./server.js";

const app = buildServer({
  engineUrl: process.env.SF_ENGINE_URL ?? "http://schema-engine:8000",
  identityFile: process.env.SF_IDENTITY_FILE ?? "/run/sf-identity/token",
  logLevel: process.env.SF_LOG_LEVEL ?? "info",
});

const port = Number(process.env.PORT ?? 8081);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ host: "0.0.0.0", port });
