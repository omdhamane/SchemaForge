# Design tokens (`packages/design-tokens`)

The SchemaForge color system (Constitution VIII.3, research R10). `tokens.json` is the source of
truth; `pnpm --filter design-tokens build` turns it into `dist/tokens.css` (CSS variables plus a
Tailwind v4 `@theme` block), which `apps/web` imports. The web app must not hard-code colors:
ESLint and stylelint reject color literals and arbitrary Tailwind color values in `apps/web/src`.

## Brand colors and text-safe variants

| Token | Value | Use |
|---|---|---|
| `brand.navy` | #06234B | Header, primary text, focus ring on light surfaces |
| `brand.gold` | #F0B323 | Accents and focus ring **on navy only**; button fill with navy text |
| `brand.blue` | #0078A8 | Non-text UI on white; links use `text-safe.blue-text` |
| `brand.teal` | #078B87 | Non-text UI only (below 4.5:1 for text); text uses `text-safe.teal-text` |
| `brand.amber` | #A36B00 | Not for text; warnings use `text-safe.amber-text` |
| `brand.background` | #F4F5F7 | Canvas and page background |
| `text-safe.blue-text` | #006A94 | Links on white and on the background |
| `text-safe.teal-text` | #067A76 | Teal text |
| `text-safe.amber-text` | #8F5E00 | Warning text |

**Never** put gold on a light surface (1.88:1 on white).

## Allowed color pairs

Only these foreground/background pairs are used. `tests/contrast.test.ts` checks every pair listed
in `tokens.json` (`pairs.text` at least 4.5:1, WCAG 1.4.3; `pairs.nonText` at least 3:1, WCAG
1.4.11) and that gold never sits on a light surface. The ratios below are computed from
`tokens.json`.

### Text (at least 4.5:1)

| Foreground | Background | Ratio |
|---|---|---|
| `semantic.ink` (#06234B) | `semantic.surface` (#FFFFFF) | 15.56 |
| `semantic.ink` (#06234B) | `semantic.canvas` (#F4F5F7) | 14.26 |
| `semantic.ink` (#06234B) | `neutral.surface-muted` (#EAECF0) | 13.15 |
| `semantic.header-foreground` (#FFFFFF) | `semantic.header` (#06234B) | 15.56 |
| `semantic.header-foreground` (#FFFFFF) | `semantic.header-hover` (#0B3A73) | 11.25 |
| `semantic.header-accent` (#F0B323) | `semantic.header` (#06234B) | 8.28 |
| `semantic.header-accent` (#F0B323) | `semantic.header-hover` (#0B3A73) | 5.99 |
| `brand.navy` (#06234B) | `brand.gold` (#F0B323) | 8.28 |
| `brand.white` (#FFFFFF) | `brand.navy` (#06234B) | 15.56 |
| `neutral.muted-text` (#475467) | `semantic.surface` (#FFFFFF) | 7.69 |
| `neutral.muted-text` (#475467) | `semantic.canvas` (#F4F5F7) | 7.05 |
| `neutral.muted-text` (#475467) | `neutral.surface-muted` (#EAECF0) | 6.50 |
| `semantic.link` (#006A94) | `semantic.surface` (#FFFFFF) | 6.02 |
| `semantic.link` (#006A94) | `semantic.canvas` (#F4F5F7) | 5.52 |
| `text-safe.teal-text` (#067A76) | `semantic.surface` (#FFFFFF) | 5.18 |
| `text-safe.teal-text` (#067A76) | `semantic.canvas` (#F4F5F7) | 4.75 |
| `semantic.error` (#B42318) | `semantic.surface` (#FFFFFF) | 6.57 |
| `semantic.error` (#B42318) | `semantic.canvas` (#F4F5F7) | 6.03 |
| `semantic.error` (#B42318) | `neutral.surface-muted` (#EAECF0) | 5.56 |
| `brand.white` (#FFFFFF) | `semantic.error` (#B42318) | 6.57 |
| `semantic.warning` (#8F5E00) | `semantic.surface` (#FFFFFF) | 5.57 |
| `semantic.warning` (#8F5E00) | `semantic.canvas` (#F4F5F7) | 5.11 |
| `semantic.success` (#067647) | `semantic.surface` (#FFFFFF) | 5.69 |
| `semantic.success` (#067647) | `semantic.canvas` (#F4F5F7) | 5.22 |

### Non-text: borders, focus rings, icons (at least 3:1)

| Foreground | Background | Ratio |
|---|---|---|
| `neutral.input-border` (#7A8699) | `semantic.surface` (#FFFFFF) | 3.69 |
| `neutral.input-border` (#7A8699) | `semantic.canvas` (#F4F5F7) | 3.38 |
| `neutral.input-border` (#7A8699) | `neutral.surface-muted` (#EAECF0) | 3.12 |
| `semantic.focus-ring` (#06234B) | `semantic.surface` (#FFFFFF) | 15.56 |
| `semantic.focus-ring` (#06234B) | `semantic.canvas` (#F4F5F7) | 14.26 |
| `semantic.focus-ring-on-dark` (#F0B323) | `semantic.header` (#06234B) | 8.28 |
| `brand.teal` (#078B87) | `brand.white` (#FFFFFF) | 4.16 |
| `brand.blue` (#0078A8) | `semantic.surface` (#FFFFFF) | 4.94 |

## Adding or changing a color

1. Edit `tokens.json`. Prefer a semantic token (`semantic.*`) that points at a brand or text-safe
   value, so components use roles rather than raw colors.
2. Add every new foreground/background combination to `pairs.text` or `pairs.nonText`.
3. Run `pnpm --filter design-tokens test` (contrast) and `pnpm --filter design-tokens build`, then
   regenerate the tables above.
