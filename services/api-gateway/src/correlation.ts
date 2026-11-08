/**
 * Correlation IDs (FR-045, Constitution VII.2). Same rule as the web container's Caddy and the
 * schema engine: keep an incoming `X-Request-ID` of 1–64 characters from [A-Za-z0-9._-],
 * otherwise generate a UUID v4.
 */
import { randomUUID } from "node:crypto";

const VALID = /^[A-Za-z0-9._-]{1,64}$/;

export function correlationIdFrom(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && VALID.test(value) ? value : randomUUID();
}
