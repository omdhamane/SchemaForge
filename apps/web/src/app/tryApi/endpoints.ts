/**
 * The playground's endpoints (feature 013, FR-020 – FR-026): five per table with a primary key
 * (list, get, create, update, delete), list and create for a table without one. Pure functions,
 * so the store and the dialog share them.
 */
import type { ApiSession, ApiTable } from "./tryApiApi";

export type ApiMethod = "GET" | "POST" | "PATCH" | "DELETE";

export interface Endpoint {
  id: string;
  table: string;
  path: string;
  method: ApiMethod;
  kind: "list" | "get" | "create" | "update" | "delete";
  label: string;
  needsKey: boolean;
  needsBody: boolean;
  takesQuery: boolean;
  primaryKey: string[];
}

export function endpointsOf(session: Pick<ApiSession, "tables">): Endpoint[] {
  return session.tables.flatMap((table) => {
    const hasKey = table.primaryKey.length > 0;
    const keyPath = `/rest/${table.path}/{${table.primaryKey.join(",")}}`;
    const make = (
      kind: Endpoint["kind"],
      method: ApiMethod,
      withKey: boolean,
      label: string,
    ): Endpoint => ({
      id: `${table.path}:${kind}`,
      table: table.name,
      path: table.path,
      method,
      kind,
      label: `${method} ${withKey ? keyPath : `/rest/${table.path}`} — ${label}`,
      needsKey: withKey,
      needsBody: method === "POST" || method === "PATCH",
      takesQuery: kind === "list",
      primaryKey: table.primaryKey,
    });
    return [
      make("list", "GET", false, `list ${table.name}`),
      ...(hasKey ? [make("get", "GET", true, `get one ${table.name}`)] : []),
      make("create", "POST", false, `create ${table.name}`),
      ...(hasKey
        ? [
            make("update", "PATCH", true, `update ${table.name}`),
            make("delete", "DELETE", true, `delete ${table.name}`),
          ]
        : []),
    ];
  });
}

function example(type: string): unknown {
  if (/^(smallint|integer|bigint|numeric|real|double)/.test(type)) return 0;
  if (type === "boolean") return false;
  if (/^(json|jsonb)$/.test(type)) return {};
  return "";
}

/** A starting JSON body: every column the user must or can set, with a placeholder value. */
export function bodyTemplate(table: ApiTable | undefined, kind: Endpoint["kind"]): string {
  if (!table) return "{}";
  const columns =
    kind === "create"
      ? table.columns.filter((c) => !c.generated)
      : kind === "update"
        ? table.columns.filter((c) => !table.primaryKey.includes(c.name)).slice(0, 1)
        : [];
  const value: Record<string, unknown> = {};
  for (const column of columns) value[column.name] = example(column.type);
  return JSON.stringify(value, null, 2);
}

export type BuiltRequest =
  | { ok: true; method: ApiMethod; path: string; body: string | null }
  | { ok: false; message: string };

/** Checks the form and builds the session-relative path. The server validates everything again. */
export function buildRequest(
  endpoint: Endpoint,
  form: { key: string; query: string; body: string },
): BuiltRequest {
  let path = `rest/${encodeURIComponent(endpoint.path)}`;
  if (endpoint.needsKey) {
    const key = form.key.trim();
    if (!key)
      return {
        ok: false,
        message: `Enter the primary key (${endpoint.primaryKey.join(", ")}).`,
      };
    path += `/${encodeURIComponent(key)}`;
  }
  if (endpoint.takesQuery) {
    const query = new URLSearchParams(form.query.trim().replace(/^\?/, "")).toString();
    if (query) path += `?${query}`;
  }
  let body: string | null = null;
  if (endpoint.needsBody) {
    try {
      const parsed: unknown = JSON.parse(form.body);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
        return { ok: false, message: "The JSON body must be an object." };
    } catch {
      return { ok: false, message: "The JSON body isn't valid JSON." };
    }
    body = form.body;
  }
  return { ok: true, method: endpoint.method, path, body };
}

/** Pretty JSON when the text is JSON, else the text as it is. */
export function pretty(text: string): string {
  if (!text) return "";
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
