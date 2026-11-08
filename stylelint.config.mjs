// Stylelint: no color literals in app CSS (Constitution VIII.3, T019).
// Colors must come from packages/design-tokens (CSS variables / Tailwind token utilities).
export default {
  rules: {
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": [
      "rgb",
      "rgba",
      "hsl",
      "hsla",
      "hwb",
      "lab",
      "lch",
      "oklab",
      "oklch",
      "color",
    ],
  },
};
