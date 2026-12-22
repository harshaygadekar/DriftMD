---
trigger: glob
globs: "src/editor/**/*.ts"
---

# Editor Core Rules

- Never mutate CodeMirror document state while the user is actively typing (`RAW_ACTIVE`).
- Every auto-conversion must record a single reversible transaction so `Ctrl+Z` restores exact raw input without deleting typed characters.
- Maintain 60fps scrolling; memoize Shiki syntax highlights per code block hash and load languages lazily.
- Respect the idle countdown grace window (`0–1000ms` silent) and cancel settling immediately on any keystroke, paste, or selection change.
