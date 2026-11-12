/**
 * Typed client for the projects API (feature 004, FR-044; Constitution III.4). Types come only
 * from the generated file; requests go to the page's own origin with the access token.
 */
import createClient, { type Client } from "openapi-fetch";
import { createAuthedFetch, type AuthedFetchOptions } from "./authedClient";
import type { paths } from "./generated/projects";

export type ProjectsClient = Client<paths>;

export function createProjectsClient(options: AuthedFetchOptions): ProjectsClient {
  return createClient<paths>({
    baseUrl: window.location.origin,
    fetch: createAuthedFetch(options),
  });
}
