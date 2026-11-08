/**
 * The service credential towards the schema engine (FR-044; ADR-0007).
 *
 * The engine writes a new token at each start to a file the gateway mounts read-only. The gateway
 * caches it and re-reads the file when the engine answers 401 (the engine restarted). The token
 * is never logged.
 */
import { readFile } from "node:fs/promises";

export class ServiceIdentity {
  private cached: string | null = null;

  constructor(private readonly path: string) {}

  /** The current token, read from the file on first use. */
  async token(): Promise<string> {
    if (this.cached === null) this.cached = await this.read();
    return this.cached;
  }

  /** Reads the file again, e.g. after the engine rejected the cached token. */
  async refresh(): Promise<string> {
    this.cached = await this.read();
    return this.cached;
  }

  /** True when the file can be read and holds a token (readiness). */
  async available(): Promise<boolean> {
    try {
      return (await this.read()).length > 0;
    } catch {
      return false;
    }
  }

  private async read(): Promise<string> {
    return (await readFile(this.path, "utf8")).trim();
  }
}
