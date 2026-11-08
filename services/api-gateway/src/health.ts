/**
 * `/health/live` and `/health/ready` (Constitution VII.1, FR-053). The gateway is ready only when
 * it can read the service credential and the engine reports ready within 1 second.
 */
import type { FastifyInstance } from "fastify";
import type { ServiceIdentity } from "./identity.js";

export const SERVICE = "schemaforge-api-gateway";
const ENGINE_READY_TIMEOUT_MS = 1000;

async function engineReady(engineUrl: string): Promise<boolean> {
  try {
    const response = await fetch(new URL("/health/ready", engineUrl), {
      signal: AbortSignal.timeout(ENGINE_READY_TIMEOUT_MS),
    });
    await response.arrayBuffer();
    return response.status === 200;
  } catch {
    return false;
  }
}

export function registerHealth(
  app: FastifyInstance,
  engineUrl: string,
  identity: ServiceIdentity,
): void {
  app.get("/health/live", async () => ({ status: "ok", service: SERVICE }));

  app.get("/health/ready", async (_request, reply) => {
    const [credential, engine] = await Promise.all([identity.available(), engineReady(engineUrl)]);
    const ready = credential && engine;
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? "ok" : "unavailable", service: SERVICE });
  });
}
