---
project: DriftMD
platform: Windows 11 Desktop (Tauri v2 + React 19)
design_system: Meta Astryx (@astryxdesign/core + @astryxdesign/theme-stone)
editor_surface: CodeMirror 6 + Shiki
default_theme: dark-stone
secondary_theme: warm-stone-paper
viewport_reference: 1440x900 (min supported: 1024x640)
---

# DriftMD — Design System & UI Specification (`DESIGN.md`)

> **Agent Directive:** Treat this file as the single source of truth for visual styling, spacing, typography, motion, and component architecture. Whenever this document conflicts with raw Stitch reference screenshots (see **Section 7: Stitch Overrides**), **this document wins**.

---

## 1. Visual Philosophy & Aesthetic North Star

**Metaphor: Ink Settling on Paper.**  
DriftMD turns messy, zero-syntax developer notes into clean Markdown after a configurable pause. The UI must never feel like a rushing countdown timer, a noisy IDE, or a generic SaaS dashboard. It blends the **editorial serenity of iA Writer and Bear** with the **dark-mode precision of Linear and Zed**.

### Core Design Rules
1. **Strict Chrome vs. Canvas Separation:**
   * **Application Chrome** (titlebar, sidebar, segmented switcher, status bar, popovers, command palette, settings) is built exclusively with **Meta Astryx** (`@astryxdesign/core` on `@astryxdesign/theme-stone`).
   * **Writing Canvas** (raw typing block, settled Markdown widgets, syntax-highlighted code blocks, split source pane) is built with **CodeMirror 6 + Shiki**, inheriting 100% of its colors and radii from shared CSS variables defined in `src/theme/driftTheme.ts`.
2. **Quiet Chrome (Progressive Disclosure):** Never render a persistent formatting toolbar (no Bold/Italic/H1/List buttons). Secondary actions (`Edit Raw`, `Copy Code`, `Undo`) stay invisible until hover or relevant state transition.
3. **Flat Matte Layering:** Depth is created strictly through subtle warm-neutral luminance steps and `1px` translucent hairline borders—never heavy drop shadows, glossy surfaces, or ambient background gradients.
4. **Restrained Single Accent:** Muted sage-teal (`--accent-sage`) is reserved for **meaningful live state**: the active settling hairline, active file dot, active watch badge, active toggle/preset, and keyboard focus rings.

---

## 2. Color & Token System

Never hardcode hex colors in components or editor styles. All colors map to semantic CSS variables defined on `[data-theme="dark"]` and `[data-theme="light"]`.

### 2.1 Semantic Surface, Border & Text Tokens

```css
/* Dark Stone (Default) */
:root,
[data-theme="dark"] {
  /* Surfaces (strictly flat, zero gradients) */
  --surface-shell: #141413;          /* Titlebar, sidebar, status bar, code cards */
  --surface-canvas: #191918;         /* Main writing canvas */
  --surface-raw-block: #20201E;      /* Active unconverted raw typing block */
  --surface-popover: #1E1E1C;        /* Rhythm popover, Command Palette, tooltips */
  --surface-hover: rgba(255, 255, 255, 0.045);
  --surface-active-item: rgba(255, 255, 255, 0.065);
  --surface-inline-code: rgba(255, 255, 255, 0.06);
  --surface-table-header: rgba(255, 255, 255, 0.025);

  /* Borders */
  --border-subtle: rgba(255, 255, 255, 0.08);   /* Window chrome, dividers, cards, tables */
  --border-strong: rgba(255, 255, 255, 0.14);   /* Popover edges, hovered controls */
  --border-active-raw: #2E2E2B;                 /* Recessed raw typing block */

  /* Typography */
  --text-primary: #ECEAE4;           /* Headings, body prose, primary labels (never pure #FFF) */
  --text-secondary: #8E8B82;         /* Breadcrumbs, table headers, status bar, muted icons */
  --text-tertiary: #636059;          /* Line numbers, placeholders, disabled states */

  /* Accent & State */
  --accent-sage: #6EA89E;            /* Settling hairline, active dot, active switch */
  --accent-sage-soft: rgba(110, 168, 158, 0.14); /* Selected preset chip, focus tint */
  --accent-sage-border: rgba(110, 168, 158, 0.35);
  --state-paused: #C9A66B;           /* Muted warm amber when Pause Lock is active */
  --state-danger: #CF6A63;           /* Destructive actions / close hover */

  /* Elevation */
  --shadow-popover: 0 12px 32px rgba(0, 0, 0, 0.48), 0 2px 6px rgba(0, 0, 0, 0.32);
  --shadow-palette: 0 20px 56px rgba(0, 0, 0, 0.62);
}

/* Warm Stone Paper (Light Mode) */
[data-theme="light"] {
  /* Surfaces (strictly flat warm paper — ZERO purple/blue ambient gradients) */
  --surface-shell: #EFECE4;          /* Titlebar, sidebar, status bar, code cards */
  --surface-canvas: #F7F5F0;         /* Main writing canvas */
  --surface-raw-block: #F0EDE6;      /* Active unconverted raw typing block */
  --surface-popover: #FAF8F4;        /* Rhythm popover, Command Palette */
  --surface-hover: rgba(31, 30, 27, 0.045);
  --surface-active-item: rgba(31, 30, 27, 0.065);
  --surface-inline-code: rgba(31, 30, 27, 0.06);
  --surface-table-header: rgba(31, 30, 27, 0.03);

  /* Borders */
  --border-subtle: rgba(31, 30, 27, 0.09);
  --border-strong: rgba(31, 30, 27, 0.16);
  --border-active-raw: #DFDCD3;

  /* Typography */
  --text-primary: #1F1E1B;           /* Deep charcoal ink (never pure #000) */
  --text-secondary: #737068;
  --text-tertiary: #9E9A90;

  /* Accent & State */
  --accent-sage: #3E7A70;
  --accent-sage-soft: rgba(62, 122, 112, 0.12);
  --accent-sage-border: rgba(62, 122, 112, 0.35);
  --state-paused: #9E7838;
  --state-danger: #B84A43;

  /* Elevation */
  --shadow-popover: 0 10px 28px rgba(31, 30, 27, 0.12), 0 1px 4px rgba(31, 30, 27, 0.06);
  --shadow-palette: 0 20px 48px rgba(31, 30, 27, 0.16);
}
```

### 2.2 Syntax Highlighting Palette (Shiki Custom Stone Themes)
Keep syntax colors low-saturation and harmonized with warm stone surfaces so code blocks feel calm, not neon:

| Token Scope | Dark Stone | Warm Stone Paper |
| :--- | :--- | :--- |
| Keywords (`const`, `async`, `return`) | `#B898C9` (muted lavender) | `#7D4E96` |
| Functions / Methods (`.trim`, `.replace`) | `#7FB3A8` (soft sage-cyan) | `#2F6F65` |
| Strings (`"Rahul sharma"`) | `#C8A878` (warm ochre) | `#8E672D` |
| Regex / Escapes (`/\s+/g`, `\s`) | `#D48A78` (muted terracotta) | `#A64E3B` |
| Numbers / Constants | `#A9B88C` (olive-sage) | `#556B38` |
| Comments (`/* ... */`, `//`) | `#6E6B64` (italic warm stone) | `#8A867C` (italic) |
| Punctuation / Operators | `#9E9B93` | `#6E6A62` |

---

## 3. Typography & Editorial Rhythm

### 3.1 Font Stack
* **Prose & UI Chrome (`--font-sans`):** `'Inter', 'Geist', 'Segoe UI Variable', system-ui, sans-serif`
* **Code & Raw Blocks (`--font-mono`):** `'JetBrains Mono', 'Geist Mono', 'Cascadia Code', monospace`
  * Enable contextual ligatures (`font-variant-ligatures: contextual`) in code blocks and raw typing blocks so `->` renders crisply as `→` and `=>` as `⇒`.
* **Tabular Figures:** Apply `font-variant-numeric: tabular-nums` to countdown labels (`Settling in 2s…`), slider readouts (`5s`), line numbers, and word counts so numbers never jitter horizontally.

### 3.2 Type Scale & Calibrated Prose Rules

| Element | Font | Size | Weight | Line Height | Tracking | Spacing / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **H1 (Doc Title)** | Sans | `26px` | `600` | `1.28` | `-0.025em` | `margin: 0 0 16px` |
| **H2 (Section)** | Sans | `22px` | `600` | `1.32` | `-0.02em` | `margin: 28px 0 10px` *(SemiBold, not heavy 700)* |
| **H3 (Subsection)** | Sans | `16.5px` | `600` | `1.4` | `-0.01em` | `margin: 20px 0 8px` |
| **Body Prose** | Sans | `15px` | `400` | `1.7` | `0` | `margin: 0 0 14px`; max-width `720px` |
| **Inline Code Pill** | Mono | `13px` (`0.87em`) | `400` | `1.2` | `0` | `padding: 1px 5px`; `border-radius: 4px`; `background: var(--surface-inline-code)`; `border: 1px solid var(--border-subtle)`; zero horizontal margin so punctuation sits naturally |
| **Code Block** | Mono | `13.5px` | `400` | `1.62` | `0` | Card padding `14px 16px`; `border-radius: 8px`; `background: var(--surface-shell)` |
| **Active Raw Block** | Mono | `13.5px` | `400` | `1.65` | `0` | Padding `14px 18px`; `border-radius: 8px`; `background: var(--surface-raw-block)` |
| **Table Header** | Sans | `12.5px` | `500` | `1.4` | `0.01em` | Color `var(--text-secondary)` |
| **Table Cell** | Sans | `14px` | `400` | `1.55` | `0` | Cell padding `10px 14px`; hairline horizontal dividers only (no vertical grid lines) |
| **Chrome / Sidebar** | Sans | `13px` | `450` | `1.4` | `0` | Active item `500` |
| **Status Bar / Meta** | Sans/Mono | `11.5px` | `450` | `1.2` | `0.01em` | Color `var(--text-secondary)` |

---

## 4. Spatial Layout & Fixed Shell Geometry

The entire application occupies `100vw × 100vh` (`overflow: hidden`) with internal scrolling confined exclusively to the sidebar file list and writing panes.

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. FRAMELESS TITLEBAR (38px, draggable)                                 │
│ [≡] folder / file.md  [• Watching patterns.js]   [Flow|Split|Raw]  [⌘K] │
├──────────────┬──────────────────────────────────────────────────────────┤
│ 2. SIDEBAR   │ 3. MAIN WORKSPACE (flex: 1, overflow-y: auto)            │
│ (230px)      │                                                          │
│              │     Centered 720px Writing Column (Flow / Raw)           │
│ [folder   +] │                       OR                                 │
│  • file.md   │     48% Linked Source (.js) | 52% Live Preview (.md)     │
│    file2.md  │                                                          │
│              │                                                          │
│ ──────────── │                                                          │
│ Footer (40px)│                                                          │
│ Sync · ☾/☀   │                                                          │
├──────────────┴──────────────────────────────────────────────────────────┤
│ 4. BOTTOM STATUS BAR (28px, full window width)                          │
│ [• Auto-format: 5s]  Local Instant · JS    [Formatted · Ctrl+Z]  248w   │
└─────────────────────────────────────────────────────────────────────────┘
```

### 4.1 Region 1: Frameless Windows 11 Titlebar (`38px`)
* Background: `var(--surface-shell)`, bottom border `1px solid var(--border-subtle)`.
* Attach `data-tauri-drag-region` to empty titlebar space; exclude interactive buttons.
* **Left Cluster (`gap: 10px`, `padding-left: 12px`):**
  * Sidebar collapse toggle icon button (`26×26px`, radius `6px`).
  * Breadcrumb: muted folder name (`practice-problems /`) + primary filename (`patterns.md`).
  * Optional Watch Badge (visible only when linked to a source file): subtle pill (`height: 22px`, `padding: 0 8px`, `border-radius: 999px`, `background: var(--surface-active-item)`) with a `6px` `var(--accent-sage)` dot and `Watching patterns.js`.
* **Center Cluster (absolutely centered):**
  * Astryx Segmented Control (`height: 26px`, `padding: 2px`, `border-radius: 7px`) with 3 options: `Flow`, `Split`, `Raw`.
* **Right Cluster (`gap: 4px`):**
  * Search / Command Palette trigger (`Ctrl+K` muted pill, `height: 24px`).
  * Pause Lock icon button (switches to `var(--state-paused)` tint when locked).
  * Settings gear icon button.
  * `1px × 14px` vertical hairline separator (`var(--border-subtle)`).
  * Native Windows window controls (`Minimize`, `Maximize/Restore`, `Close` — `40×38px` hit targets; `Close` turns `var(--state-danger)` on hover).

### 4.2 Region 2: Collapsible Left Sidebar (`230px`)
* Background: `var(--surface-shell)`, right border `1px solid var(--border-subtle)`.
* Smooth collapse width transition (`200ms cubic-bezier(0.2, 0, 0, 1)`).
* **Responsive Split Rule:** When switching to `Split` mode on window widths `< 1360px`, automatically collapse the sidebar so both code and Markdown panes stay breathable (user can manually re-expand anytime).
* **Header (`38px`):** Workspace folder name (`12.5px`, `var(--text-secondary)`) + `+` New Note button on right.
* **File List (`flex: 1`, `padding: 4px 8px`):**
  * Item height `30px`, `border-radius: 6px`, `padding: 0 10px`.
  * Active file: `background: var(--surface-active-item)`, `color: var(--text-primary)`, leading `5px` sage dot (`var(--accent-sage)`), trailing link icon (`13px`, muted) if watched.
  * Inactive files: muted file icon + `var(--text-secondary)` text.
* **Pinned Footer (`40px`, top border `1px solid var(--border-subtle)`):**
  * Left: `11.5px` muted status (`Syncing .js comments` or `Local folder`).
  * Right: Compact theme switcher icon button (toggles `Dark Stone` ↔ `Warm Stone Paper`).

### 4.3 Region 3: Main Writing Canvas (`flex: 1`)
* Background: `var(--surface-canvas)` (100% flat).
* **Flow Mode (Default):**
  * Generous padding: `44px 40px 120px` (extra bottom padding gives comfortable typewriter breathing room).
  * Centered content measure: `max-width: 720px; margin: 0 auto;`.
  * **Settled Markdown Blocks:** Flow naturally with editorial spacing. Hovering any settled block reveals a subtle floating top-right ghost pill (`Edit Raw`, `opacity: 0 → 1` over `120ms`).
  * **Code Block Card:** `background: var(--surface-shell)`, `border: 1px solid var(--border-subtle)`, `border-radius: 8px`. Top header row (`padding: 8px 14px 4px`) displays muted lowercase language tag (`js`, `py`, `sql`) on the left and a subtle `Copy` icon button on the right (swaps to sage checkmark for `1.5s` on click).
  * **Markdown Tables:** Wrapped in a rounded `8px` container (`border: 1px solid var(--border-subtle)`, `overflow: hidden`). Header row tinted with `var(--surface-table-header)`; row dividers `1px solid var(--border-subtle)`.
  * **Active Raw Typing Block:**
    * Positioned inside a recessed container (`background: var(--surface-raw-block)`, `border: 1px solid var(--border-active-raw)`, `border-radius: 8px`, `padding: 14px 18px`, `position: relative`).
    * **Left Gutter Settling Hairline:** `2px` wide vertical bar inset `0px` along the left edge (`border-radius: 2px`), color `var(--accent-sage)`. Height scales smoothly from `0%` to `100%` during `PENDING_SETTLE`, resetting immediately to `0%` on any keystroke.
    * **Countdown Micro-Label:** Positioned `6px` above the top-right corner of the active raw block (`font-size: 11px`, `color: var(--text-tertiary)`, `tabular-nums`), reading `Settling in 3s…` (only appears after `1.0s` of silence so brief pauses while thinking never cause visual noise).
* **Split Mode (Linked Watch View):**
  * Two panes separated by a `1px solid var(--border-subtle)` divider (`48%` left / `52%` right, draggable resize handle `4px` invisible hit area).
  * Each pane has a quiet `32px` sub-header (`border-bottom: 1px solid var(--border-subtle)`):
    * Left sub-header: sage dot + `patterns.js · Linked` on left; `UTF-8 · LF` on right. Shows raw source code with line numbers and zero artificial Markdown syntax inside raw `/* ... */` comments.
    * Right sub-header: `patterns.md` on left; `Live preview · Settling in 2s…` (or `Synced`) on right.
* **Raw Mode:**
  * Centered `720px` CodeMirror 6 plain `.md` editor in `JetBrains Mono` with muted Markdown punctuation styling (`#`, `` ` ``, `|` rendered in `var(--text-tertiary)`).

### 4.4 Region 4: Minimalist Bottom Status Bar (`28px`, Full Width)
* Spans `100%` of the window width *below* both the sidebar and main workspace.
* Background: `var(--surface-shell)`, top border `1px solid var(--border-subtle)`, `padding: 0 12px`, `display: flex; align-items: center; justify-content: space-between;`.
* **Left Cluster (`gap: 12px`):**
  * **Auto-Format Trigger Pill (Popover Anchor):** Interactive button (`height: 20px`, `padding: 0 8px`, `border-radius: 5px`). Shows tiny `6px` status dot (`var(--accent-sage)` when active, `var(--state-paused)` when paused, muted gray when manual) + `Auto-format: 5s` (or `Paused` / `Manual`). Active/open state uses `background: var(--accent-sage-soft)` and `border: 1px solid var(--accent-sage-border)`.
  * Subtle separator dot `·`, `Local Instant` (or `Ollama`), `·`, detected language (`JS Detected`).
* **Right Cluster (`gap: 12px`):**
  * **Transient Undo Chip:** Appears for `4000ms` immediately after a block auto-converts: clickable ghost chip `Formatted 1 block · Ctrl+Z` (`color: var(--text-primary)`, `background: var(--surface-active-item)`, `border-radius: 4px`, `padding: 1px 7px`). Clicking or pressing `Ctrl+Z` restores raw text immediately.
  * Live word count (`248 words`, `tabular-nums`, `var(--text-secondary)`).

---

## 5. Component Specifications (Meta Astryx Mapping)

Always verify exact component props using `pnpm exec astryx component <Name>` before writing JSX.

| DriftMD UI Element | Astryx / Editor Implementation | Key Styling & Behavior |
| :--- | :--- | :--- |
| **Root Theme Provider** | `@astryxdesign/core` `<Theme>` + `defineTheme()` extending `stoneTheme` | Syncs `data-theme="dark" \| "light"` to `document.documentElement` |
| **View Switcher (`Flow\|Split\|Raw`)** | Astryx `SegmentedControl` (or `Tabs`) | Compact `26px` height, flat active pill, keyboard shortcuts `Ctrl+1/2/3` |
| **Auto-Format Rhythm Popover** | Astryx `Popover` (anchored to bottom-left status pill, `placement="top-start"`, `offset={8}`) | `width: 288px`, `padding: 14px`, `border-radius: 10px`, `background: var(--surface-popover)`, `border: 1px solid var(--border-strong)`, `box-shadow: var(--shadow-popover)`. **Must never clip at viewport bottom.** |
| **Popover Controls** | Astryx `Switch`, `Slider`, `Button` (preset chips), `Checkbox` | Four stacked sections (`gap: 14px`):<br>1. **Header:** `Auto-Format Rhythm` + `Active` Switch.<br>2. **Pause Delay:** Label + live readout (`5s`), Slider (`min=1`, `max=30`, `step=0.5`), 4-col preset grid (`2s`, `5s`, `10s`, `Manual`).<br>3. **Conversion Engine:** 2-col card radio (`Local Instant` / `<10ms` vs `Local AI` / `Ollama`).<br>4. **Rules:** Checkboxes `Auto-strip /* */ comments` and `Convert -> arrows to tables`. |
| **Command Palette (`Ctrl+K`)** | Astryx `Dialog` / Modal | Centered `520px` wide, top offset `16vh`, backdrop `rgba(0,0,0,0.45)` with `blur(2px)`, instant search input + grouped results (`Files`, `Modes`, `Actions`) with right-aligned keycaps. |
| **Tooltips** | Astryx `Tooltip` | `400ms` open delay, `11.5px` text + shortcut keycap (`Ctrl+Shift+P`). |
| **Editor & Inline Widgets** | **CodeMirror 6** (`ViewPlugin` + `WidgetType`) + **Shiki** | Custom decorations render settled blocks cleanly while keeping cursor navigation (`↑`/`↓`) seamless into/out of blocks. |

### Z-Index Scale
```css
--z-base: 0;
--z-chrome: 10;       /* Titlebar, sidebar, status bar */
--z-hover-pill: 20;   /* Settled block "Edit Raw" / code "Copy" pills */
--z-popover: 40;      /* Auto-Format Rhythm popover */
--z-palette: 60;      /* Ctrl+K Command Palette & Settings modal */
--z-tooltip: 80;      /* Tooltips */
```

---

## 6. Motion & Micro-Interaction Choreography

Motion should feel damped, tactile, and unhurried—zero spring bounce or flashy glows.

* **Easing Curves:**
  * Standard UI (`--ease-calm`): `cubic-bezier(0.2, 0, 0, 1)`
  * Settling Hairline Fill: `linear` (accurately reflects remaining idle duration)
* **Key Timings:**
  1. **Grace Silence Window (`0ms → 1000ms`):** User stops typing. Nothing moves visually for the first 1 second (prevents distraction during normal sentence pauses).
  2. **Ambient Settling (`1000ms → idleTimeoutMs`):** The `2px` vertical sage hairline fills smoothly along the active raw block's left gutter (`scaleY(0) → scaleY(1)`, `transform-origin: top`), and `Settling in Xs…` fades in softly (`opacity: 0 → 1` over `180ms`). Any keystroke cancels immediately (`80ms` fade-out).
  3. **Block Morph (`150ms`):** When Tier 1 returns Markdown, the active raw block cross-fades smoothly into the settled Markdown layout with a brief, barely-perceptible `300ms` sage edge wash (`rgba(110,168,158,0.12) → transparent`) confirming the settle completed.
  4. **Undo Chip Lifecycle:** Slides up `4px` and fades in (`160ms`), remains visible `4000ms`, fades out (`250ms`). Hovering pauses auto-dismiss.
* **Reduced Motion (`@media (prefers-reduced-motion: reduce)`):** Replace height/slide animations with instant opacity swaps (`<= 80ms`); keep the gutter progress bar functional as a static fill step.

---

## 7. Explicit Stitch Reference Overrides (Agent Verification Checklist)

When cross-checking built screens against the Google Stitch project (`Flow`, `Popover`, `Warm Stone Paper`, `Split`), enforce these **5 mandatory corrections**:

| # | Stitch Screen Artifact | Required Code Implementation |
| :--- | :--- | :--- |
| **1** | **Missing 28px Bottom Status Bar** on all 4 screens | Always render the full-width `28px` status bar at the bottom of the shell (`Auto-format: 5s`, engine, language, undo chip, word count). |
| **2** | **Missing Sidebar Footer** on all 4 screens | Render the `40px` pinned footer at the bottom of the left sidebar (`Syncing .js comments` + Dark/Light toggle). |
| **3** | **Clipped Auto-Format Rhythm Popover** sitting in bottom-left corner over sidebar | Anchor the Astryx `Popover` cleanly `8px` *above* the bottom-left `Auto-format: 5s` status pill so all 4 sections (including both checkboxes) render 100% unclipped. |
| **4** | **Faint Purple/Blue Gradient Bleed** along bottom edge of `Warm Stone Paper` light screen | Zero gradients anywhere on canvas or sidebar. Light mode uses strictly flat `#F7F5F0` (canvas) and `#EFECE4` (shell). |
| **5** | **Markdown Syntax (`##`, backticks) in Left Pane** of `Split` screen + tight heading/inline-code styling | Left pane (`patterns.js`) must show **raw zero-syntax comments** matching real developer notes; tighten inline code pill padding to `1px 5px` (no awkward space before periods); use SemiBold (`600`) for `H2`. |

---

## 8. Astryx Theme Integration Contract (`src/theme/driftTheme.ts`)

Bind Astryx's theme tokens directly to the palette in Section 2 so every Astryx component and CodeMirror widget stays locked in sync:

```typescript
// Structural reference for src/theme/driftTheme.ts
// Verify exact defineTheme() token keys via: pnpm exec astryx docs theming
export const DRIFT_TOKENS = {
  dark: {
    shell: "#141413",
    canvas: "#191918",
    rawBlock: "#20201E",
    popover: "#1E1E1C",
    borderSubtle: "rgba(255, 255, 255, 0.08)",
    borderRaw: "#2E2E2B",
    textPrimary: "#ECEAE4",
    textSecondary: "#8E8B82",
    accent: "#6EA89E",
  },
  light: {
    shell: "#EFECE4",
    canvas: "#F7F5F0",
    rawBlock: "#F0EDE6",
    popover: "#FAF8F4",
    borderSubtle: "rgba(31, 30, 27, 0.09)",
    borderRaw: "#DFDCD3",
    textPrimary: "#1F1E1B",
    textSecondary: "#737068",
    accent: "#3E7A70",
  },
} as const;
```

### Visual QA Acceptance Criteria (Before Marking Milestone 1 Done)
- [ ] Frameless Windows 11 titlebar drags cleanly and native minimize/maximize/close work.
- [ ] All 4 shell regions (38px titlebar, 230px sidebar + 40px footer, canvas, 28px status bar) are visible simultaneously with zero overlap at `1440×900` and `1280×720`.
- [ ] Clicking `Auto-format: 5s` opens the Rhythm Popover `8px` above the status bar with all 4 sections completely visible and unclipped.
- [ ] Switching to `Warm Stone Paper` renders crisp, flat warm alabaster surfaces with zero gradient bleed and accessible contrast (`>= 4.5:1` for primary prose).
- [ ] Keyboard focus rings (`2px solid var(--accent-sage)`) are visible when tabbing through all Astryx chrome controls.