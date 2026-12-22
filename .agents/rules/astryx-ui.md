---
trigger: glob
globs: "src/components/**/*.tsx, src/theme/**/*.ts"
---

# Astryx UI Rules

- Always inspect Astryx component APIs via `pnpm exec astryx component <Name>` before writing JSX.
- Never hardcode raw hex values inside components; consume CSS variables defined in `src/theme/driftTheme.ts` and `design.md`.
- Keep all chrome quiet: zero formatting toolbars, 1px translucent hairline borders, no gradients in light mode (`Warm Stone Paper` is strictly flat `#F7F5F0` canvas and `#EFECE4` shell).
- Style with Astryx component props and semantic tokens first; do not use raw `<div>`/`<span>` where an Astryx component fits, and never fight the Astryx theme cascade.
- Maintain accessible contrast (`>= 4.5:1` for primary prose) and visible `2px solid var(--accent-sage)` keyboard focus rings.
