# DriftMD | Agent handoff | 26 December 2026

**Start with note safety, not AI. Use only disposable copies of notes.** The Linux desktop app can silently replace a handwritten note when a same-named code file is saved, and it can discard another editor's changes on the next keystroke. Neither fix is on the checked remote. The Windows installers build, but Windows runtime behavior is unverified.

## Paste this into the next coding agent

> Work in `harshaygadekar/DriftMD`. Verify the remote and read this handoff and `.agents/rules/` first. Create a separate branch from current `origin/main`. Own track A only. Reproduce both overwrites below with temporary real files, research how the current Tauri and OS APIs handle saves and conflicts, then write failing regressions before fixing them. Preserve the user's words, code, line endings and unsaved edits. Do not treat the recovered helper as a fix. Run automated checks and real desktop QA, including failure and restart. Return the branch, commit, PR, test counts, before/after disk evidence and remaining risks. Do not publish, merge, change the AI default or train a model. Leave the next agent a short status update here.

## What to pull

Snapshot of [GitHub](https://github.com/harshaygadekar/DriftMD) at handoff. Recheck for newer work before editing. No new handoff commit was pushed: the workspaces stopped before the release changes reached GitHub.

| Ref | Verified remote tip | Meaning |
|---|---|---|
| [`main`](https://github.com/harshaygadekar/DriftMD/tree/419d125c08da11585a39a2ebf5222c2770972458) | `419d125c08da11585a39a2ebf5222c2770972458` | App baseline. Use this line for release work. |
| [PR 10](https://github.com/harshaygadekar/DriftMD/pull/10), `devin/1798262200-hybrid` | `beda7dcc3f88db4ebd1186653454621c3e408baf` | Open, frozen hybrid experiment only. |
| [PR 11](https://github.com/harshaygadekar/DriftMD/pull/11), `devin/1798263042-heading-test` | `af8e050039c376f2cc3c17a7c335bf3a144675eb` | Open, separate evaluation set and scorer. Neither PR is needed to build the app. |

```sh
git clone https://github.com/harshaygadekar/DriftMD.git
cd DriftMD
git fetch origin --prune
git status --short --branch
git rev-parse origin/main
git switch -c fix/note-safety origin/main
```

Skip the clone if already in a checkout. If dirty, preserve the work and use a clean worktree. If `main` moved, compare with `419d125` before assuming these bugs still exist. No force pushes. To **save this handoff in the repo first**, use a separate `docs/agent-handoff` branch from `origin/main`, copy this document into the root, stage only `DRIFTMD_HANDOFF.md`, check the staged diff, commit and push that branch. Keep the drafts separate.

### What survived off GitHub

The accompanying ZIP contains **three unverified source drafts**, recovered from the original file-writing commands, not a snapshot of the machines or a tested patch. Extract outside your checkout. The path after `unverified/` is the intended repository path. Review each independently; do not copy the whole directory over `main`.

| Draft | Use and limits |
|---|---|
| `src/utils/syncSection.ts` | Proposed Markdown comment markers and edit detection for linked code. No wiring or tests. It trims text, and its greedy match can span multiple sections. Never let a match or hash alone authorize a write. Reject ambiguous markers, duplicate sections, mismatched sources and markers in code. |
| `src-tauri/icons/icon.svg` | 1024px vector icon concept. No final installer icon set. Generate into a temporary folder and inspect at 16, 32, 48 and 256px before replacing assets. |
| `src-tauri/src/engine/coding_notes/cased/cased.py` | Experimental cased DistilBERT training, prediction and scoring script. **Not runnable as delivered** without its inputs. Training started, but no finished score or checkpoint was verified. |

Not recovered: the cased experiment's generated `train.json`, `dev.json`, `LICENSES`, model files or training environment. Do not substitute the holdout. If the original workspace becomes available, inspect `git status -sb`, untracked files and `git diff` before doing anything else. Preserve the data with provenance and licenses after review, not caches, private notes, credentials or weights. No editor implementation was found in the available work history. No completed safety, editor, navigation or packaging branch was found on the remote.

## Product constraints and code map

DriftMD is a Tauri 2 desktop Markdown editor with React, Vite, Zustand, CodeMirror and a Rust backend. Keep the calm Astryx UI, DM Sans prose and JetBrains Mono code. Read `.agents/rules/astryx-ui.md`, `editor-core.md` and `rust-engine.md` in that directory. Research each bug before choosing a fix.

| Area | Start here |
|---|---|
| File lifecycle | `src/store/workspaceStore.ts`, `src/utils/tauriIpc.ts`, `src/types/ipc.ts`, `src-tauri/src/commands.rs`, `src-tauri/src/watcher.rs`, `src-tauri/src/lib.rs` |
| Editing and rendering | `src/editor/DriftCodeMirror.tsx`, `driftExtension.ts`, `idleStateMachine.ts`, `markdownWidgets.ts`; `src/components/MainCanvas.tsx`, `SplitWatchView.tsx` |
| Workspace and shortcuts | `src/App.tsx`, `src/components/Sidebar.tsx`, `CommandPalette.tsx`, `SettingsDrawer.tsx`, `src/store/uiStore.ts` |
| Conversion | `src-tauri/src/engine/` including `mod.rs`, `structure.rs`, `code_detect.rs`, `comments.rs`, `ollama.rs` |
| Tests and delivery | `e2e/`, `e2e/helpers/tauriMock.ts`, `src/editor/__tests__/`, Rust tests, `.github/workflows/ci.yml`, `src-tauri/tauri.conf.json` |

**Keep working:** Flow renders Markdown and lets the active block be edited. Raw preserves the source and fences. Split keeps source and preview together. Verify multiline prose, comments, regex and adjacent JavaScript in all three. Preserve paste without an extra keystroke, undo after formatting, fast switching, immediate close after typing, save-error retry and first-note rendering on folder open.

**Local Instant stays the offline default.** Ollama is optional, normally `http://localhost:11434`, model `qwen2.5:3b`. The model may choose KEEP or HEADING, never replacement prose. DriftMD applies a prefix to unchanged text after preview and acceptance, only if the source revision still matches. Check reject, undo, stale responses, protected code and visible offline fallback. No grammar rewrites. See [the bounded AI change](https://github.com/harshaygadekar/DriftMD/pull/7) and [the earlier benchmark](https://github.com/harshaygadekar/DriftMD/pull/9).

## Work order and acceptance tests

Target: Windows candidate by January 7, 2027, with time for corrections before January 12. This is a target, not a verified delivery date. A can start immediately. B and C can use separate branches if their owners agree on shared interfaces. D depends on A. E checks the combined result. Put the heading experiments last.

### A. Block release until real notes are safe

1. **Same stem.** In an isolated folder create `closures.md` containing `HANDWRITTEN KEEP ME` and `closures.js` containing `const value = 1;`. Open the folder and note, use Split, change the JS to `const value = 2;` externally, wait for watching and autosave, then reopen the Markdown file outside the app. The audit saw the whole note replaced. Expected: without explicit linking, Markdown bytes never change. With linking, only an approved region can change, and manual edits, unrelated prose and undo survive. Start near `workspaceStore.ts:659` on the snapshot.
2. **External change.** Open `todo.md`, append `EXTERNAL` from a second editor, then type `LOCAL` in DriftMD. Compare the buffer and actual file after autosave, switching, closing and reopening. Repeat with unsaved local edits before the external edit. The audit lost the external line. Expected: clean buffers reload safely; conflicting saves stop with both versions recoverable. Offer reload, save a copy or explicit overwrite. Test stale resolutions, external deletion, replacement by rename and rapid edits. A watcher alone is insufficient; verify the expected disk revision on every write path. Start near `commands.rs:532`.
3. **Recoverable deletion.** Current deletion bypasses trash (`commands.rs:347`). Verify cancellation, restore from trash and failure when trash is unavailable. No silent permanent fallback.
4. **Interrupted saves.** Replace direct truncating writes with a safe same-directory temporary write and platform-appropriate atomic replacement. Preserve permissions and line endings where supported. Inject write and replace failures: the previous file must remain intact, the local buffer dirty and retry usable. Test on Windows too.
5. **Two launches.** Attempt to open the same folder twice. Focus the existing app or prove competing writes cannot clobber each other. Keep external conflict checks even with single-instance behavior.

Coordinate the Rust response, TypeScript IPC types, mock backend and UI first. Add real temporary-file Rust tests plus Playwright tests for the conflict choices and stale saves. Record native before/after file contents; a green mock is not disk evidence.

### B. Editor and visible behavior

Add in-note find with Ctrl+F, next/previous, Escape and focus return. Focus a new note immediately. Open approved web links in the system browser; block unsafe schemes. Show workspace-local images and footnotes in Flow, with readable source fallback if unsupported. Keep adjacent code together, including this previously split example:

```js
const mid = Math.floor((lo + hi) / 2);
if (arr[mid] === target) return mid;
```

Check all three modes, undo, paste and theme contrast. Fix the clipped Delete dialog title and Tab indentation without trapping keyboard users.

### C. Windows packaging

Add a disposable Windows install, launch and uninstall smoke test, a versioned release workflow and short installation README. The existing build produces unsigned MSI and setup EXE artifacts on `main` pushes or manual runs, not ordinary PRs; artifacts expire after 14 days. Keep release publishing gated. Signing, license selection, publishing and distribution need separate owner decisions. In-app updates can wait.

### D. Workspace after A

Restore the last folder and note; handle first launch, missing folders and lost access without overwriting anything. Make Ctrl+S flush safely; guard F5, Ctrl+R and browser reload menus. Add nested folders and full-text folder search, distinct from the existing sidebar filter. Test duplicate names in different subfolders, path boundaries, broken links and restart.

### E. Independent release check

Run against the combined revision, then fix confirmed failures and rerun affected checks. Use Node 22, pnpm 12, stable Rust and [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). From the root:

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm exec astryx doctor --built dist
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
cargo test --manifest-path src-tauri/Cargo.toml
```

[Audited CI run](https://github.com/harshaygadekar/DriftMD/actions/runs/51900949410): 33 frontend unit tests, 119 browser tests and 35 Rust tests passed; 3 Rust tests skipped. Historical results only. The Playwright backend is simulated.

**Linux desktop:** use a disposable profile and a separate test folder, never a personal vault. In a graphical shell with Node on PATH:

```sh
qa="$(mktemp -d)"
mkdir -p "$qa/data" "$qa/config" "$qa/notes"
XDG_DATA_HOME="$qa/data" XDG_CONFIG_HOME="$qa/config" WEBKIT_DISABLE_DMABUF_RENDERER=1 pnpm tauri dev
```

Select the temporary `notes` directory. Reuse the same profile on restart. Use real keyboard input, maximize, edit, induce a failed save, retry, close and reopen. Compare bytes on disk. Test Ollama separately, both running and offline.

**Harsha's Windows check:** install a trusted candidate, record version and warnings, open a disposable folder, edit and reopen, repeat A, test Ctrl+F/S/R/P and F5, open a link, rename `todo.md` to `Todo.md`, check mixed-DPI screens, then upgrade and uninstall. Notes must remain. Record Windows version, installer, SHA, observed behavior and failures. Building installers does not verify any of this.

**Other audit findings:** CRLF becomes LF on edit; non-UTF-8 errors lack detail; window size, mode and sidebar width reset. Test large notes: the audit observed about two seconds per key at 80,000 words, but 16,000 was usable. Print/export are missing. Prioritize data integrity over polish.

## Optional research handoff

Do not merge experiments into the app or bundle weights. The original uncased model missed 17 titles and made 3 false suggestions on 72 public lines. The 15% target has not been demonstrated. Do not interpret scores on different datasets as a trend.

* [Hybrid instructions](https://github.com/harshaygadekar/DriftMD/blob/beda7dcc3f88db4ebd1186653454621c3e408baf/src-tauri/src/engine/coding_notes/README.md): 35/300 errors with context, 65/300 without, **development only**. All file starts were titles, a likely shortcut.
* [Frozen evaluation](https://github.com/harshaygadekar/DriftMD/blob/af8e050039c376f2cc3c17a7c335bf3a144675eb/src-tauri/src/engine/coding_notes/heading_test/README.md): 60 authors, 500 titles and 500 negatives. Local Instant made 497 errors, title case 386 and the existing guarded classifier 420. Each made one false suggestion. This is not a score for the hybrid or the cased model. Labels are not independently human-reviewed.
* Use separate worktrees for PRs 10 and 11. In the latter's `src-tauri/src/engine/coding_notes/heading_test`, run `python score.py python existing.py trained` to reproduce the existing baseline. Follow the hybrid README to reproduce its model, freeze the candidate, then pass its absolute predictor and model paths to `score.py`. Report totals with and without context. Keep the 60 authors, their documents and paraphrases out of training and tuning. Do not inspect individual holdout errors to choose a variant.
* If restarting cased training, recreate only licensed, author-disjoint training and development inputs with attributions and deduplication. The recovered script expects a local cased base, neighboring lines and the original example files. Freeze on development data before scoring. Weight-space editing remains an untested idea, not a release requirement.

## Leave this record for the next agent

`Track | base and head SHA | PR | changed paths | behavior and rationale | tests passed/failed/skipped | native OS and disk evidence | unverified cases | next owner and action`
