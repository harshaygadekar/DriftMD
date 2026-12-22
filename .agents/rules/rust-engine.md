---
trigger: glob
globs: "src-tauri/**/*.rs"
---

# Rust Engine Rules

- Keep Tier 1 `convert_block` strictly deterministic, pure, and under `10ms` per block.
- Every heuristic rule must have paired unit tests (positive match + non-destructive negative case) in `src-tauri/src/engine/tests.rs`.
- Never panic on malformed input or missing optional fields; return typed errors across the Tauri IPC boundary.
- Keep `src/types/ipc.ts` and Rust `serde` structs synchronized with exact camelCase field names.
