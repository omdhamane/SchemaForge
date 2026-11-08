# Contract: Security policy source

**File**: `apps/web/security/policy.json`, the single source of truth for the
Content-Security-Policy and the other security headers (FR-006, FR-007). Nothing else may define
these values; every place that sends them is generated from, or tested against, this file.

## Shape

```json
{
  "contentSecurityPolicy": {
    "default-src": ["'self'"],
    "script-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
    "style-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'none'"],
    "frame-ancestors": ["'none'"]
  },
  "headerOnlyDirectives": ["frame-ancestors"],
  "headers": {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()"
  }
}
```

The directives above are today's production policy (`apps/web/vite.config.ts`) plus
`frame-ancestors 'none'`.

## Rules

1. Directive order in the file is the order in the serialized policy: `name value value; …`
   joined with `"; "`.
2. `headerOnlyDirectives` are left out of the `<meta>` form, because browsers ignore them there
   and log a console warning.
3. The policy MUST NOT contain `'unsafe-inline'` or `'unsafe-eval'` (Constitution IV.8, feature
   001 ADR-0002); a unit test enforces this.
4. Header names are case-sensitive as written; values are sent exactly.

## Module API (`apps/web/security/policy.ts`)

| Function                                  | Returns                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `contentSecurityPolicy("meta" \| "header")` | The serialized policy; `"meta"` omits `headerOnlyDirectives`                               |
| `securityHeaders()`                       | `Record<string, string>`: `Content-Security-Policy` (header form) plus every entry of `headers` |
| `renderCaddySnippet()`                    | The text of `security-headers.caddy`: a `(security_headers)` snippet that removes `Server` and sets every header from `securityHeaders()` (deferred, so it also applies to error responses) |

## Consumers

| Place                          | How it gets the policy                                                          |
| ------------------------------ | ------------------------------------------------------------------------------- |
| Production build `<meta>` tag  | `vite.config.ts` → `contentSecurityPolicy("meta")`                              |
| Preview server headers         | `vite.config.ts` → `securityHeaders()`                                          |
| Container headers              | Image build runs the renderer → `security-headers.caddy`, imported by the Caddyfile in the site block and in `handle_errors` |

## Drift checks (SC-004)

| Check                                                                           | Where                                        |
| ------------------------------------------------------------------------------- | -------------------------------------------- |
| Meta form = header form minus header-only directives; no unsafe keywords        | `apps/web/tests/unit/security/policy.test.ts` |
| Rendered snippet sets exactly `securityHeaders()` and removes `Server`; the Caddyfile imports it in both places | same file |
| Served page's meta tag = `contentSecurityPolicy("meta")`                         | `apps/web/tests/e2e/csp.spec.ts`             |
| Response headers (preview and container) = `securityHeaders()`                   | `apps/web/tests/e2e/security-headers.spec.ts` |
