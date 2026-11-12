/**
 * A stand-in schema engine on a random local port. Records every request it receives and answers
 * with whatever the current test configures.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface RecordedRequest {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export interface StubReply {
  status: number;
  body?: string | Buffer;
  contentType?: string;
  delayMs?: number;
  /** Extra response headers (feature 004: Set-Cookie, Retry-After). */
  headers?: Record<string, string | string[]>;
}

export interface StubEngine {
  url: string;
  requests: RecordedRequest[];
  /** Replies for /api/v1/*, used in order; the last one repeats. */
  replies: StubReply[];
  readyStatus: number;
  close(): Promise<void>;
}

export async function startStubEngine(): Promise<StubEngine> {
  const state = {
    requests: [] as RecordedRequest[],
    replies: [{ status: 200, body: '{"ok":true}' }] as StubReply[],
    readyStatus: 200,
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      if (path === "/health/ready") {
        res.writeHead(state.readyStatus, { "content-type": "application/json" });
        res.end('{"status":"ok"}');
        return;
      }
      state.requests.push({
        method: req.method ?? "",
        path,
        headers: req.headers,
        body: Buffer.concat(chunks),
      });
      const reply =
        state.replies.length > 1 ? (state.replies.shift() as StubReply) : state.replies[0]!;
      const send = () => {
        res.writeHead(reply.status, {
          "content-type": reply.contentType ?? "application/json",
          ...reply.headers,
        });
        res.end(reply.body ?? "");
      };
      if (reply.delayMs) setTimeout(send, reply.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    get requests() {
      return state.requests;
    },
    get replies() {
      return state.replies;
    },
    set replies(value: StubReply[]) {
      state.replies = value;
    },
    get readyStatus() {
      return state.readyStatus;
    },
    set readyStatus(value: number) {
      state.readyStatus = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A temporary identity file holding `token`, like the engine writes at its start. */
export function identityFile(token: string): string {
  const dir = mkdtempSync(join(tmpdir(), "sf-identity-"));
  const path = join(dir, "token");
  writeFileSync(path, token);
  return path;
}

export const TOKEN_A = "A".repeat(43);
export const TOKEN_B = "B".repeat(43);
