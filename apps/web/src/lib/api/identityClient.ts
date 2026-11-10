/**
 * Typed client for the identity API (feature 004, FR-044; Constitution III.4). Types come only
 * from the generated file. Sign-up, sign-in, refresh and sign-out carry the HttpOnly session
 * cookie (same origin, `credentials: "same-origin"`); `/me` also carries the access token.
 */
import createClient, { type Client } from "openapi-fetch";
import { createAuthedFetch, type AuthedFetchOptions } from "./authedClient";
import type { paths } from "./generated/identity";

export type IdentityClient = Client<paths>;

export function createIdentityClient(options: AuthedFetchOptions): IdentityClient {
  return createClient<paths>({
    baseUrl: window.location.origin,
    credentials: "same-origin",
    fetch: createAuthedFetch(options),
  });
}
