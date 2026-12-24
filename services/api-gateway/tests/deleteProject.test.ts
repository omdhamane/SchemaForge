/**
 * Feature 015 (FR-002, FR-003): DELETE /api/v1/projects/:id ends the caller's sandbox runs and API
 * sessions of the project at the orchestrator first (best effort), then deletes the project at
 * project-service; project-service's answer is the gateway's answer.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  PROJECT_TOKEN,
  SANDBOX_TOKEN,
  accessToken,
  startHarness,
  type Harness,
} from "./support/mvp2.js";

let h: Harness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const PROJECT = "0196f0a0-0000-7000-8000-0000000000aa";
const url = `/api/v1/projects/${PROJECT}`;

async function signedIn(harness: Harness) {
  return { authorization: `Bearer ${await accessToken(harness.key)}` };
}

describe("project delete", () => {
  it("cleans up the sandbox with the user's token, then deletes at project-service", async () => {
    h = await startHarness();
    h.sandbox.replies = [{ status: 204 }];
    h.projects.replies = [{ status: 204 }];
    const auth = await signedIn(h);
    const response = await h.gateway.inject({ method: "DELETE", url, headers: auth });
    expect(response.statusCode).toBe(204);
    const [cleanup] = h.sandbox.requests;
    expect(cleanup?.method).toBe("DELETE");
    expect(cleanup?.path).toBe(`${url}/sandbox`);
    expect(cleanup?.headers.authorization).toBe(auth.authorization);
    expect(cleanup?.headers["x-sf-service-token"]).toBe(SANDBOX_TOKEN);
    const [deleted] = h.projects.requests;
    expect(deleted?.method).toBe("DELETE");
    expect(deleted?.path).toBe(url);
    expect(deleted?.headers["x-sf-service-token"]).toBe(PROJECT_TOKEN);
  });

  it("passes project-service's 404 through (another user's or an unknown project)", async () => {
    h = await startHarness();
    h.sandbox.replies = [{ status: 204 }];
    h.projects.replies = [{ status: 404, body: '{"code":"PROJECT_NOT_FOUND"}' }];
    const response = await h.gateway.inject({ method: "DELETE", url, headers: await signedIn(h) });
    expect(response.statusCode).toBe(404);
    expect(response.json().code).toBe("PROJECT_NOT_FOUND");
  });

  it("still deletes when the orchestrator is down", async () => {
    h = await startHarness({ sandboxUrl: undefined });
    h.projects.replies = [{ status: 204 }];
    const response = await h.gateway.inject({ method: "DELETE", url, headers: await signedIn(h) });
    expect(response.statusCode).toBe(204);
    expect(h.projects.requests).toHaveLength(1);
  });

  it("needs a signed-in user and the app's Origin; nothing is forwarded otherwise", async () => {
    h = await startHarness();
    expect((await h.gateway.inject({ method: "DELETE", url })).statusCode).toBe(401);
    const foreign = await h.gateway.inject({
      method: "DELETE",
      url,
      headers: { ...(await signedIn(h)), origin: "https://evil.example" },
    });
    expect(foreign.statusCode).toBe(403);
    expect(h.sandbox.requests).toHaveLength(0);
    expect(h.projects.requests).toHaveLength(0);
  });
});
