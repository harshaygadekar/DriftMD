Stop iterating in Stitch—the visual DNA is already locked. Notice in this latest screen that Stitch kept the bottom status bar out and slightly clipped the popover edge, which is a common canvas boundary quirk on dense desktop prompts. Fixing a 28px bottom bar and an anchored popover takes 10 lines of CSS in code, so it is faster and cleaner to transition straight into **Google Antigravity** now.

---


# Part 1: DriftMD — Master Product, Design & Engineering Blueprint (`SPEC.md`)

Save the blueprint below as `SPEC.md` at the root of your repository. It contains the full product context, MVP scope, conversion grammar, UI/UX design rules, Tauri + Astryx architecture, and Antigravity multi-agent execution plan.

---

## 1. Product Context & Core Philosophy

### 1.1 Problem Statement

Developers frequently take study, debugging, and algorithm notes inside code files (e.g., `/* ... */` blocks inside `.js` files in VS Code) because switching to a Markdown editor and manually typing syntax (`##`, backticks, fenced code blocks, tables) interrupts coding flow. As a result, valuable technical notes stay trapped inside flat, hard-to-scan comment blocks.

### 1.2 Product Vision

**DriftMD** is a local-first, ultra-fast Windows desktop writing and note-taking application for developers. Users write raw, unstructured shorthand notes with **zero Markdown syntax**. When the user pauses typing for a configurable duration (default: `5.0s`), DriftMD automatically upgrades only the modified block into clean, styled Markdown—detecting headings, inline code, syntax-highlighted code blocks, and arrow-delimited tables—while keeping the writing experience serene, reversible, and non-intrusive.

### 1.3 Non-Negotiable Product Principles

* **Write Messy, Read Clean:** Zero syntax required while typing; clean standard `.md` files stored on disk.
* **Never Steal the Cursor:** Auto-conversion triggers *only* after the configured idle timer expires and *only* on dirty (modified) blocks. Any keystroke immediately resets the countdown.
* **Calm Over Clever:** Auto-formatting should feel like *ink settling on paper*, never like a ticking timer or aggressive autocorrect.
* **100% Reversible & Local-First:** Every auto-conversion pushes an atomic formatting entry onto the undo stack (`Ctrl+Z` reverts *only* the formatting pass back to exact raw text). All notes are plain `.md` files in user-owned folders—zero lock-in.
* **Native Windows Speed:** Sub-200ms cold start, <5ms typing latency, <10ms deterministic local conversion, minimal memory footprint.

---

## 2. MVP Feature Specification

### 2.1 Core Interaction Loop: The Idle State Machine

Each logical block (paragraph, list group, comment block, or code snippet separated by blank lines) tracks an explicit lifecycle state:

| State | Visual Appearance | Trigger / Transition |
| --- | --- | --- |
| **`RAW_ACTIVE`** | Recessed stone surface, monospace font, cursor active. | User is actively typing or editing the block. |
| **`PENDING_SETTLE`** | Same raw surface + 2px vertical sage hairline in the left gutter smoothly filling from `0% → 100%` + quiet micro-label `Settling in Xs…` at top-right of block. | Begins immediately on keystroke stop; resets to `0%` on any keystroke, paste, or selection change. |
| **`CONVERTING`** | Brief 150ms height/opacity cross-fade. | Fires when idle duration reaches `idleTimeoutMs` (unless Pause Lock is active). |
| **`SETTLED`** | Clean editorial Markdown (sans-serif prose, inline code pills, Shiki code cards, hairline tables). | Conversion complete; standard Markdown written to document buffer and undo snapshot saved. |
| **`UNFOLDED_RAW`** | Reverts visual block to raw Markdown/original source for direct editing. | Triggered when user clicks into a settled block, navigates into it via arrow keys, or clicks the hover `Edit Raw` pill. |

**Safety & Control Mechanics:**

* **Configurable Idle Timer:** Slider from `1.0s` to `30.0s` (500ms increments) with quick presets (`2s`, `5s`, `10s`, `Manual`).
* **Pause Lock (`Ctrl+Shift+P`):** Freezes all auto-conversion globally until toggled off; displays a quiet locked indicator in the titlebar and status bar.
* **Manual Trigger (`Ctrl+Shift+Enter`):** Forces immediate conversion of the active block (essential in `Manual` mode).
* **Atomic Format Undo (`Ctrl+Z`):** Pressing `Ctrl+Z` immediately after an auto-conversion restores the exact pre-conversion raw text without deleting typed characters. A subtle ghost chip appears in the bottom-right status bar for 4 seconds: `Formatted 1 block · Ctrl+Z`.

### 2.2 Tier 1: Deterministic Local Conversion Engine (Rust — Default, <10ms, Offline)

Runs on a Rust worker thread via Tauri IPC. Receives a raw text block + active configuration rules and returns structured Markdown + detected language metadata.

**Required MVP Heuristic Rules:**

1. **Comment Unwrapper (`stripCodeComments: true`):**
* Strips surrounding `/* ... */`, leading JSDoc `* ` prefixes, or uniform leading `// ` / `# ` markers when the block is written in comment style, while preserving literal `//` when it appears as a token before `->` (e.g., `// -> defines a regex`).


2. **Heading & Hierarchy Detection:**
* `Layer N: Title`, `Part N: Title`, `Section N: Title`, or standalone Title-Case lines ending with `:` followed by a blank line → `## Title`.
* Single-letter/roman sub-sections like `A. Removing unnecessary spaces` or `I. Setup` → `### A. Removing unnecessary spaces`.


3. **Arrow Key-Value Table & Definition Detection (`arrowsToTables: true`):**
* **2+ consecutive lines** matching `<token> -> <description>` (or `→`) → Converts into a clean 2-column Markdown table (`| Token | Meaning |` or `| Concept | Details |`, auto-wrapping code-like left tokens in backticks).
* **Single numbered item** matching `1. Clean -> problem is asking to...` → Converts into bold-lead ordered list item: `1. **Clean** — problem is asking to...`.


4. **Method / Keyword Callout Lists:**
* Lines starting with `methods:`, `tools:`, `note:`, `tip:`, `warn:` → Converts label to bold/callout prefix and automatically wraps comma-separated code tokens inside backticks (e.g., `**Methods:** `.trim()`, `.replace()`, `.toUpperCase()`, `.split()``).


5. **Inline Code Auto-Wrapping:**
* Automatically wraps tokens matching:
* Dot-method chains: `.trim()`, `str.trim()`, `.replace(/\s+/g, " ")`, `arr.map()`
* Function calls: `setTimeout()`, `console.log()`
* Regex literals: `/\s+/g`, `\s`, `\d+`
* Quoted example strings inside technical prose: `" Rahul sharma"`, `"john   doe"`
* Language keywords/constructs when used as code identifiers: `async/await`, `try...catch`, `if/else if`, `Promise`


* Never double-wrap text already inside backticks.


6. **Multi-Line & Standalone Code Block Classifier:**
* Detects code lines/blocks using syntax density heuristics + lightweight Tree-sitter / lexical scoring for MVP languages: **JavaScript, TypeScript, Python, SQL, HTML, CSS, Bash/Shell, JSON**.
* Wraps detected snippets in fenced code blocks (````js`) with inferred language tag and extracts preceding prose cleanly (e.g., `"use: .trim().replace(/\s+/g, \" \") to collapse..."` or standalone snippet lines).



**Golden Acceptance Test Case (Must Pass 100% Deterministically):**

* *Input:* Raw comment block from `patterns.js` containing `Layer 1: String cleaning...`, `A. Removing unnecessary spaces`, `use str.trim() which turns " Rahul sharma" to "Rahul sharma"`, `.trim().replace(/\s+/g," ")`, and consecutive `// -> defines a regex` / `\s -> matches any whitespace character`.
* *Expected Output:* Clean `##` heading, `###` subheading, prose with properly wrapped inline code pills (zero awkward extra spaces before periods), fenced ````js` block, and a 2-column Markdown table for `//` and `\s`.

### 2.3 Tier 2: Optional Local AI Polish (Ollama Bridge — MVP Stretch/Secondary Engine)

* Configurable via the **Auto-Format Rhythm** popover (`Local Instant (<10ms)` vs `Local AI (Ollama)`).
* Connects to user's local Ollama endpoint (`http://localhost:11434`, configurable model e.g. `qwen2.5:3b` / `gemma` / custom model name).
* Runs strictly on-demand (`Ctrl+Shift+A`) or as a secondary polish pass—never blocks typing and gracefully falls back to Tier 1 if Ollama is offline.
* Uses a strict system prompt enforcing: *preserve 100% of user facts and code logic, fix structure/grammar only, output pure Markdown with zero conversational filler.*

### 2.4 Three View Modes & VS Code Watch Mode

1. **Flow Mode (Default):** Centered `720px` single-column writing canvas with inline settling (settled Markdown blocks above/below the recessed active raw block).
2. **Split Mode (Linked File Watch Mode):**
* User can link any workspace folder (e.g., `practice-problems/`) and associate a source file (`patterns.js`, `.ts`, `.py`) with its companion note (`patterns.md`).
* **Left Pane (48%):** Read-only or editable source view with line numbers (`patterns.js · Linked`), watched via Rust `notify` filesystem watcher. Whenever the user saves `patterns.js` in VS Code (or edits in-pane), comment blocks and adjacent snippets automatically sync and settle into the right pane.
* **Right Pane (52%):** Live auto-converted Markdown preview (`patterns.md`).
* *Responsive rule:* Automatically collapse the left file sidebar when entering Split Mode on viewports `< 1360px` to preserve comfortable line length.


3. **Raw Mode:** Pure CodeMirror 6 `.md` source editor with subtle syntax coloring for direct Markdown editing and inspection.

### 2.5 Workspace, File System & Keyboard-First UX

* **Local Folder Workspace:** Open any folder on Windows; lists `.md` files and linked `.js`/`.ts`/`.py` source files in the collapsible left sidebar.
* **Auto-Save + Shadow History:** Debounced auto-save to plain `.md` files (500ms after change) plus a lightweight local `.driftmd/history.json` (or SQLite) storing block-level pre-conversion snapshots for reliable revert across sessions.
* **Command Palette (`Ctrl+K`):** Instant fuzzy search for files, switching `Flow / Split / Raw`, toggling `Warm Stone Paper` / `Dark Stone` theme, toggling `Pause Lock`, changing timer presets, and triggering `Format Entire Document`.
* **Code Block Utilities:** Hovering any rendered code block reveals language badge + 1-click `Copy` button with subtle checkmark confirmation.

---

## 3. UI/UX & Design System Specification (Meta Astryx + Stitch DNA)

### 3.1 Architecture Rule: Chrome vs. Canvas

* **Application Chrome (Meta Astryx `@astryxdesign/core` + `@astryxdesign/theme-stone`):** Window controls, collapsible sidebar, segmented view switcher, Command Palette modal, Auto-Format Rhythm popover, slider, preset chips, switches, checkboxes, tooltips, and status bar toast/chips.
* **Writing Canvas (CodeMirror 6 + Shiki):** Custom view plugins rendering settled Markdown widgets inline alongside the recessed raw monospace block, consuming the exact same CSS custom properties defined by the Astryx theme.

### 3.2 Exact Color Tokens (`DESIGN.md` Overrides over Stitch Screens)

*Explicitly fix the Stitch light-mode purple gradient bleed: all surfaces must be flat, matte, warm stone neutrals.*

| Semantic Token | Dark Stone (Default) | Warm Stone Paper (Light) | Usage |
| --- | --- | --- | --- |
| `--surface-shell` | `#141413` | `#EFECE4` | Titlebar, sidebar, bottom status bar, code cards |
| `--surface-canvas` | `#191918` | `#F7F5F0` | Main writing canvas background (100% flat, no gradients) |
| `--surface-raw-block` | `#20201E` | `#F0EDE6` | Active unconverted raw typing block |
| `--surface-popover` | `#1E1E1C` | `#FAF8F4` | Floating popovers & Command Palette |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | `rgba(31, 30, 27, 0.09)` | 1px hairline window, sidebar, table, and card dividers |
| `--border-active-raw` | `#2E2E2B` | `#DFDCD3` | 1px border around active raw block |
| `--text-primary` | `#ECEAE4` | `#1F1E1B` | Headings, prose, primary controls |
| `--text-secondary` | `#8E8B82` | `#737068` | Breadcrumbs, status bar, table headers, muted icons |
| `--accent-sage` | `#6EA89E` | `#3E7A70` | 2px settling hairline, active file dot, active toggle/preset |
| `--accent-sage-soft` | `rgba(110, 168, 158, 0.14)` | `rgba(62, 122, 112, 0.12)` | Selected preset chip fill, subtle focus ring |

### 3.3 Typography & Micro-Spacing Rules

* **Prose & Chrome Font:** `Inter` or `Geist` (`15px` body, `1.7` line-height, max-width `720px` centered).
* **Code & Raw Block Font:** `JetBrains Mono` (`13.5px` in code blocks & active raw blocks, ligatures enabled `font-variant-ligatures: contextual`).
* **Heading Calibration (Fix over Stitch mockups):**
* `H2`: `22px`, weight `600` (SemiBold, not heavy 700), letter-spacing `-0.02em`, `margin-top: 28px`, `margin-bottom: 10px`.
* `H3`: `16.5px`, weight `600`, `margin-top: 20px`, `margin-bottom: 8px`.


* **Inline Code Pill Calibration (Fix over Stitch mockups):**
* `padding: 1px 5px`, `border-radius: 4px`, `font-size: 0.88em`, subtle background (`rgba(255,255,255,0.06)` dark / `rgba(31,30,27,0.06)` light)—no heavy boxes or extra margin gaps before punctuation.



### 3.4 Fixed Shell Geometry (Enforcing Missing Stitch Regions)

1. **Top Titlebar (`38px`, draggable via `data-tauri-drag-region`):**
* Left: Sidebar toggle, breadcrumb (`folder / file.md`), optional `Watching file.js` sage-dot pill.
* Center: Astryx segmented control (`Flow` | `Split` | `Raw`).
* Right: `Ctrl+K` search button, Pause Lock toggle icon, Settings icon, native custom Windows Minimize / Maximize / Close buttons.


2. **Collapsible Left Sidebar (`230px` expanded / `0px` collapsed):**
* Top: Workspace folder name + `+` New Note button.
* Middle: File list with active sage dot and link icon for watched companion files.
* **Pinned Footer (`40px`, restore from missing Stitch region):** Linked folder status (`Syncing .js comments`) + compact Dark/Light theme toggle button.


3. **Main Workspace (`flex: 1`, `overflow-y: auto`):**
* Centered `720px` column in Flow/Raw mode; `48% / 52%` resizable split in Split mode.
* **Active Raw Block:** Left gutter `2px` vertical CSS height-transition bar (`--accent-sage`) synchronized to the idle countdown + muted top-right `Settling in Xs…` label.
* **Settled Block Hover:** Subtle floating top-right ghost pill (`Edit Raw`) on hover.


4. **Bottom Status Bar (`28px`, full window width — restore from missing Stitch region):**
* Left: Clickable `Auto-format: 5s` pill (triggers the Auto-Format Rhythm popover), `Local Instant` engine indicator, detected language badge (`JS Detected`).
* Right: Transient undo pill (`Formatted previous block · Ctrl+Z`) + live word count.


5. **Auto-Format Rhythm Popover (`280px` wide — fix Stitch clipping):**
* Anchored cleanly `8px` *above* the bottom-left `Auto-format: 5s` status pill using Astryx `Popover` collision/flip positioning so all 4 sections render completely unclipped:
1. Header (`Auto-Format Rhythm`) + `Active` Switch
2. Pause delay Slider (`1s–30s`) + 4 preset chips (`2s`, `5s`, `10s`, `Manual`)
3. Conversion Engine 2-column toggle (`Local Instant <10ms` | `Local AI Ollama`)
4. Two Checkboxes (`Auto-strip /* */ comments`, `Convert -> arrows to tables`)





---

## 4. Technical Architecture & IPC Contracts

### 4.1 Tech Stack

| Layer | Technology | Version / Notes |
| --- | --- | --- |
| **Desktop Runtime** | **Tauri v2** (Rust + Windows Edge WebView2) | Native frameless window, Windows 11 Mica/rounded corners (`window-vibrancy`), small binary |
| **Frontend Framework** | **React 19 + TypeScript + Vite** | Strict TypeScript, React 19 required by Meta Astryx |
| **UI Component System** | **Meta Astryx** (`@astryxdesign/core`, `@astryxdesign/theme-stone`, `@astryxdesign/cli`) | Accessible shell components + OKLCH token theming |
| **Utility CSS** | **Tailwind CSS v4** | Layout glue & custom editor styles bound to Astryx CSS variables |
| **Editor Engine** | **CodeMirror 6** (`@codemirror/view`, `@codemirror/state`, `@codemirror/lang-markdown`, `@codemirror/lang-javascript`) | Mixed raw editing + inline Markdown decoration/widget rendering |
| **Syntax Highlighting** | **Shiki** (WASM / JS regex engine, lazy language loading) | VS Code-accurate highlighting for dark & warm light themes |
| **Markdown AST (Frontend)** | `unified` + `remark-parse` + `remark-gfm` | Fast rendering of settled tables, headings, and inline code widgets |
| **Rust Core Engine** | Custom Rust converter crate (`drift_engine`) + `notify` (file watcher) + `serde` + `reqwest` (optional Ollama HTTP client) | Zero-jank off-thread parsing, file watching, and disk I/O |
| **State Management** | **Zustand** | Lightweight client store for workspace files, timer state, view mode, settings, undo stack |

### 4.2 Tauri IPC Command Contract (`src-tauri/src/commands.rs`)

Define and freeze these typed IPC commands early so Rust and Frontend agents can work in parallel:

```typescript
// Shared IPC Types (src/types/ipc.ts)
export interface ConversionConfig {
  idleTimeoutMs: number;          // 1000..30000
  autoFormatEnabled: boolean;
  pauseLocked: boolean;
  engineMode: "local_instant" | "local_ollama";
  stripCodeComments: boolean;
  arrowsToTables: boolean;
  ollamaUrl: string;              // default: "http://localhost:11434"
  ollamaModel: string;            // default: "qwen2.5:3b"
}

export interface ConvertBlockRequest {
  blockId: string;
  rawText: string;
  languageHint?: string;          // e.g. "js" when linked to patterns.js
  config: ConversionConfig;
}

export interface ConvertBlockResponse {
  blockId: string;
  markdown: string;
  detectedLanguage: string | null;
  rulesApplied: string[];         // e.g. ["strip_comment", "arrow_table", "inline_code"]
  durationMs: number;
  changed: boolean;
}

```

**Core Tauri Commands:**

* `convert_block(req: ConvertBlockRequest) -> ConvertBlockResponse`
* `convert_document(raw_text: String, config: ConversionConfig) -> ConvertBlockResponse`
* `open_workspace_folder(path: String) -> WorkspaceTree`
* `read_file(path: String) -> FilePayload`
* `write_file(path: String, content: String) -> ()`
* `watch_source_file(source_path: String, target_md_path: String) -> ()` (emits Tauri event `source-file-updated`)
* `load_config() / save_config(config: ConversionConfig)`

---

## 5. Project Setup & Repository Structure

### 5.1 Initial Bootstrap Commands (Windows PowerShell)

Prerequisites: **Node.js 22.13+**, **pnpm**, **Rust toolchain (`rustup`)**, **WebView2 Runtime** (pre-installed on Windows 11).

```powershell
# 1. Scaffold Tauri v2 + React + TypeScript app
pnpm create tauri-app driftmd --template react-ts --manager pnpm
cd driftmd

# 2. Ensure React 19 + install Meta Astryx & CLI
pnpm add react@^19 react-dom@^19
pnpm add @astryxdesign/core @astryxdesign/theme-stone @stylexjs/stylex
pnpm add -D @astryxdesign/cli

# 3. Initialize Astryx (generates AGENTS.md guidance automatically)
pnpm exec astryx init

# 4. Install Editor, Highlighting, State & Utility packages
pnpm add @codemirror/view @codemirror/state @codemirror/commands @codemirror/language @codemirror/lang-markdown @codemirror/lang-javascript
pnpm add shiki unified remark-parse remark-gfm zustand lucide-react
pnpm add -D tailwindcss @tailwindcss/vite vitest @testing-library/react playwright

```

### 5.2 Target Repository Layout

```text
driftmd/
├── AGENTS.md                        # Root rules for Antigravity + Astryx CLI conventions
├── DESIGN.md                        # Exported Stitch Design DNA + Warm Stone token overrides
├── SPEC.md                          # This complete product & engineering specification
├── .agents/
│   └── rules/
│       ├── rust-engine.md           # Scoped glob rule for src-tauri/**/*.rs
│       ├── astryx-ui.md             # Scoped glob rule for src/components/**/*.tsx
│       └── editor-core.md           # Scoped glob rule for src/editor/**/*.ts
├── src/
│   ├── theme/
│   │   └── driftTheme.ts            # Astryx defineTheme() extending theme-stone (Dark & Warm Paper)
│   ├── store/
│   │   ├── workspaceStore.ts        # Open folder, files, active file, watched links
│   │   └── editorStore.ts           # Idle timer state, view mode, settings, format-undo stack
│   ├── editor/
│   │   ├── idleStateMachine.ts      # Pure TS state machine (RAW -> PENDING -> SETTLED) + unit tests
│   │   ├── driftExtension.ts        # CodeMirror 6 ViewPlugin (gutter hairline + inline widgets)
│   │   ├── markdownWidgets.ts       # Settled block renderer (tables, headings, Shiki code cards)
│   │   └── shikiHighlighter.ts      # Singleton lazy Shiki highlighter bound to Dark/Light stone themes
│   ├── components/
│   │   ├── Titlebar.tsx             # 38px frameless Windows titlebar + Flow/Split/Raw switcher
│   │   ├── Sidebar.tsx              # 230px collapsible workspace tree + pinned footer
│   │   ├── StatusBar.tsx            # 28px bottom bar + undo ghost chip + word count
│   │   ├── RhythmPopover.tsx        # Anchored Astryx Popover (timer, slider, presets, engine, checkboxes)
│   │   ├── CommandPalette.tsx       # Ctrl+K fuzzy modal
│   │   └── SplitWatchView.tsx       # Linked source (.js) + live settled (.md) dual pane
│   └── types/ipc.ts
└── src-tauri/
    ├── Cargo.toml                   # tauri v2, notify, serde, regex, reqwest, tokio
    └── src/
        ├── main.rs
        ├── lib.rs                   # Tauri app builder, window-vibrancy, IPC registration
        ├── commands.rs              # File I/O, config persistence, conversion endpoints
        ├── watcher.rs               # Debounced `notify` watcher for VS Code companion files
        └── engine/
            ├── mod.rs               # Tier 1 pipeline orchestrator
            ├── comments.rs          # /* ... */ and // unwrapper
            ├── structure.rs         # Headings, numbered arrow lists, arrow tables
            ├── code_detect.rs       # Inline code & fenced code block classifier
            ├── ollama.rs            # Optional Tier 2 local Ollama HTTP client
            └── tests.rs             # Golden snapshot tests (including patterns.js fixture)

```

---

## 6. Antigravity Multi-Agent Setup & Phased Build Plan

### 6.1 Configuring Antigravity Rules (Before Launching Agents)

Create these three lightweight modular rule files in `.agents/rules/` so Antigravity automatically applies domain constraints via progressive disclosure (`glob` triggers) without bloating every prompt:

* **`.agents/rules/astryx-ui.md`** (`trigger: glob`, `globs: "src/components/**/*.tsx, src/theme/**/*.ts"`):
* Always inspect component APIs via `pnpm exec astryx component <Name>` before writing JSX.
* Never hardcode raw hex values inside components; consume CSS variables from `driftTheme.ts` and `DESIGN.md`.
* Keep all chrome quiet: zero formatting toolbars, 1px translucent borders, no gradients in light mode.


* **`.agents/rules/editor-core.md`** (`trigger: glob`, `globs: "src/editor/**/*.ts"`):
* Never mutate CodeMirror document state while the user is actively typing (`RAW_ACTIVE`).
* Every auto-conversion must record a single reversible transaction so `Ctrl+Z` restores exact raw input.
* Maintain 60fps scrolling; memoize Shiki highlights per code block hash.


* **`.agents/rules/rust-engine.md`** (`trigger: glob`, `globs: "src-tauri/**/*.rs"`):
* Keep Tier 1 `convert_block` strictly deterministic, pure, and under 10ms per block.
* Every heuristic rule must have paired unit tests (positive match + non-destructive negative case) in `engine/tests.rs`.



### 6.2 End-to-End Milestone Plan (For Antigravity Orchestrator / `/swarm`)

Use Antigravity's **Orchestrator** (or **`/swarm`** with separate frontend/Rust workers and a `@verifier` for Milestones 2 & 3 where packages split cleanly):

#### Milestone 1: Foundation, Theme & Shell Skeleton

* **Goal:** Bootable frameless Windows 11 Tauri v2 app matching the Stitch dark & warm-light visuals pixel-for-pixel (with the restored 28px status bar and pinned sidebar footer).
* **Tasks:**
1. Bootstrap Tauri v2 + React 19 + Meta Astryx (`theme-stone`) + Tailwind.
2. Implement `driftTheme.ts` mapping `DESIGN.md` tokens (`Dark Stone` and flat `Warm Stone Paper`).
3. Build `Titlebar.tsx` (custom drag region + native Windows controls + `Flow | Split | Raw`), `Sidebar.tsx` (collapsible + pinned footer), `StatusBar.tsx` (28px full-width), and `RhythmPopover.tsx` (cleanly anchored above status bar with all 4 sections unclipped).


* **Verification Gate:** App launches on Windows with zero console errors; theme toggle cleanly switches Dark ↔ Warm Paper with zero purple gradient artifacts; popover renders completely unclipped at `1440×900` and `1280×720`.

#### Milestone 2: Parallel Core Build (Rust Tier 1 Engine + CodeMirror 6 Idle State Machine)

*This milestone divides cleanly across two parallel `/swarm` workers using the frozen `src/types/ipc.ts` contract:*

* **Worker A (Rust Backend — `src-tauri/src/engine/`):**
* Implement `comments.rs`, `structure.rs`, `code_detect.rs`, and `mod.rs`.
* Wire `convert_block` IPC command + config persistence (`config.json`).
* Write comprehensive Rust unit tests including the exact `patterns.js` golden fixture and edge cases (nested quotes, regexes, already-formatted Markdown idempotency).


* **Worker B (Frontend Editor — `src/editor/`):**
* Implement `idleStateMachine.ts` with configurable timeout (`1s–30s`), keystroke reset, `Pause Lock`, and `Manual` mode.
* Build CodeMirror 6 `driftExtension.ts`: active block recessed styling, animated 2px vertical sage gutter hairline, `Settling in Xs…` indicator, and inline settled Markdown widgets (`markdownWidgets.ts` + Shiki).
* Wire atomic `Ctrl+Z` format-only undo + transient bottom-right undo chip.


* **Verification Gate:** `cargo test` passes 100% of golden conversion tests in `<10ms` per block; `pnpm vitest run` passes state-machine timing & undo-revert tests; typing raw `patterns.js` text in Flow Mode pauses 5s and morphs cleanly into styled Markdown, and `Ctrl+Z` restores raw text immediately.

#### Milestone 3: File Workspace, Split/Watch Mode & Command Palette

* **Goal:** Complete end-to-end developer workflow from VS Code or standalone folders.
* **Tasks:**
1. Implement `open_workspace_folder`, `read_file`, `write_file`, new-note creation, and debounced auto-save in Rust + `workspaceStore.ts`.
2. Implement `watcher.rs` (`notify` crate, 250ms debounce) for VS Code Companion Watch Mode (`patterns.js` → live-synced `patterns.md`) and build `SplitWatchView.tsx` (auto-collapsing sidebar below `1360px` width).
3. Implement `Raw` mode view and `CommandPalette.tsx` (`Ctrl+K`) with fuzzy file jump + action commands.
4. Add settled-block hover `Edit Raw` pill and code-block hover `Copy` button.


* **Verification Gate:** Editing and saving `patterns.js` externally in VS Code updates `patterns.md` live inside DriftMD's Split View within 300ms; switching `Flow ↔ Split ↔ Raw` preserves scroll position and unsaved buffer state.

#### Milestone 4: Tier 2 Local Ollama Hook, Polish & Windows Packaging

* **Goal:** Ship-ready Windows MVP build.
* **Tasks:**
1. Implement `ollama.rs` (non-blocking local HTTP call + connection check + graceful fallback to Tier 1) wired to the popover's `Local AI (Ollama)` selector.
2. Performance pass: verify cold startup `<200ms`, zero typing frame drops on 2,000-line notes, idempotency check (re-running conversion on already-settled Markdown produces zero unwanted mutations).
3. Configure Windows app icon, window state persistence (size/position), and NSIS/MSI bundle via `pnpm tauri build`.


* **Verification Gate:** Playwright E2E flow + `cargo test` + `pnpm tauri build` succeed cleanly and produce a working Windows installer.

---

### 6.3 Starter Prompt to Kick Off Your Antigravity Orchestrator

Once you place `SPEC.md` and `DESIGN.md` in your workspace and connect Stitch MCP, paste this first prompt into Antigravity:

```text
Read @SPEC.md, @DESIGN.md, and @AGENTS.md carefully.
First, create the three scoped rule files in .agents/rules/ (astryx-ui.md, editor-core.md, rust-engine.md) as defined in Section 6.1 of SPEC.md.
Next, inspect my Stitch project via the Stitch MCP to confirm exact spacing and typography proportions, while strictly enforcing the visual corrections in Section 3.2–3.4 of SPEC.md (28px bottom status bar, unclipped anchored Rhythm popover, pinned sidebar footer, flat Warm Stone light theme).
Then present your execution plan for Milestone 1 (Foundation, Theme & Shell Skeleton) and begin scaffolding once approved.

```

