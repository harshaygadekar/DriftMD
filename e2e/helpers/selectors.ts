import type { Locator, Page } from '@playwright/test';

export type ViewModeLabel = 'Flow' | 'Split' | 'Raw';
export type DelayPresetLabel = '2s' | '5s' | '10s' | 'Manual';
export type EngineCardLabel = 'Local Instant' | 'Local AI';
export type SettingsEngineLabel = 'Local Instant (<10ms)' | 'Local AI (Ollama)';
export type ThemeOptionLabel = 'Dark Stone' | 'Warm Stone Paper';

/**
 * Raw CSS selectors for DriftMD DOM hooks (see code-audit.md §8).
 * DriftMD does not currently expose `data-testid` attributes; these map
 * directly to semantic elements, ARIA attributes, and stable editor classes.
 */
export const CSS = {
  html: 'html',
  themeRoot: 'html[data-theme]',
  shell: '.drift-window-shell',
  titlebar: '.drift-window-shell > header',
  dragRegion: '[data-tauri-drag-region]',
  windowBtn: '.drift-win-btn',
  windowCloseBtn: '.drift-win-btn--close',
  sidebar: 'aside[aria-label="Workspace files"]',
  sidebarDragging: '.drift-sidebar[data-dragging="true"]',
  sidebarResizeHandle: 'hr[aria-label="Resize sidebar"]',
  sidebarFooter: 'aside[aria-label="Workspace files"] footer',
  statusBar: '.drift-window-shell > footer',
  main: 'main',
  flowEditorHost: 'section[aria-label="DriftMD Flow Editor"]',
  rawEditorHost: 'section[aria-label="DriftMD Raw Markdown Editor"]',
  cmEditor: '.cm-editor',
  cmContent: '.cm-content',
  cmActiveLine: '.drift-cm-active-line',
  cmActiveFirst: '.drift-cm-active-first',
  cmActiveLast: '.drift-cm-active-last',
  settleOverlay: '.drift-cm-settle-overlay',
  settleHairline: '.drift-cm-settle-hairline',
  settleLabel: '.drift-cm-settle-label',
  settledBlock: 'section[data-settled-block="true"]',
  settledBlockWash: '.drift-settle-wash',
  editRawPill: '.drift-edit-raw-pill',
  codeCard: '.drift-code-card',
  codeCopyBtn: '.drift-code-copy-btn',
  shikiMount: '.drift-shiki-mount',
  prose: '.drift-prose',
  splitLeftPane: 'section[aria-label="Linked source file"]',
  splitRightPane: 'section[aria-label="Live Markdown preview"]',
  splitRenderedPreview: 'section[aria-label="Rendered Markdown preview"]',
  splitDivider: 'hr[aria-label="Resize split panes"]',
  splitSourceSelect: 'select[aria-label="Link companion source file"]',
  rhythmPopover: 'section[aria-label="Auto-Format Rhythm settings"]',
  rhythmPopoverShell: '.astryx-popover',
  commandPalette: 'section[aria-label="Command palette"]',
  commandPaletteDialog: '.astryx-dialog',
  commandPaletteInput: 'input[aria-label="Search commands"]',
  commandPaletteResults: 'nav[aria-label="Command results"]',
  settingsDrawerShell: '.astryx-drawer',
} as const;

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Root shell & theme selectors.
 */
export const shell = {
  html: (page: Page): Locator => page.locator(CSS.html),
  root: (page: Page): Locator => page.locator(CSS.shell),
  themeRoot: (page: Page): Locator => page.locator(CSS.themeRoot),
};

/**
 * Frameless Titlebar & native window control selectors.
 */
export const titlebar = {
  root: (page: Page): Locator => page.locator(CSS.titlebar),
  dragRegion: (page: Page): Locator => page.locator(`${CSS.titlebar} ${CSS.dragRegion}`),
  sidebarToggle: (page: Page): Locator =>
    page.getByRole('button', { name: /^(Collapse|Expand) sidebar$/ }),
  breadcrumb: (page: Page): Locator => page.getByRole('navigation', { name: 'Document path' }),
  watchingPill: (page: Page, sourceName?: string): Locator => {
    const pattern = sourceName
      ? new RegExp(`^Watching ${escapeRegex(sourceName)}$`)
      : /^Watching /;
    return page.locator(CSS.titlebar).getByText(pattern);
  },
  viewModeGroup: (page: Page): Locator =>
    page.getByRole('radiogroup', { name: 'Editor view mode' }),
  viewModeRadio: (page: Page, mode: ViewModeLabel): Locator =>
    page
      .getByRole('radiogroup', { name: 'Editor view mode' })
      .getByRole('radio', { name: mode, exact: true }),
  commandPaletteTrigger: (page: Page): Locator =>
    page.getByRole('button', { name: 'Open command palette' }),
  pauseLockToggle: (page: Page): Locator =>
    page.getByRole('button', { name: /^(Pause|Resume) auto-format$/ }),
  settingsTrigger: (page: Page): Locator =>
    page.getByRole('button', { name: 'Settings', exact: true }),
  minimizeBtn: (page: Page): Locator =>
    page.getByRole('button', { name: 'Minimize window' }),
  maximizeBtn: (page: Page): Locator =>
    page.getByRole('button', { name: /^(Maximize|Restore) window$/ }),
  closeBtn: (page: Page): Locator =>
    page.getByRole('button', { name: 'Close window' }),
};

/**
 * Collapsible & resizable left Sidebar selectors.
 */
export const sidebar = {
  root: (page: Page): Locator => page.locator(CSS.sidebar),
  openFolderBtn: (page: Page): Locator =>
    page.getByRole('button', { name: 'Open folder' }),
  newNoteBtn: (page: Page): Locator =>
    page.getByRole('button', { name: 'New note' }),
  fileList: (page: Page): Locator => page.getByRole('navigation', { name: 'Notes' }),
  fileItem: (page: Page, name: string): Locator =>
    page
      .getByRole('navigation', { name: 'Notes' })
      .getByRole('button', {
        name: new RegExp(`^${escapeRegex(name)}(?:\\s*Linked to\\s+.+)?$`),
      }),
  activeFileItem: (page: Page): Locator =>
    page.locator('nav[aria-label="Notes"] button[aria-current="page"]'),
  renameBtn: (page: Page, name: string): Locator =>
    page.getByRole('button', { name: `Rename ${name}`, exact: true }),
  deleteBtn: (page: Page, name: string): Locator =>
    page.getByRole('button', { name: `Delete ${name}`, exact: true }),
  newNoteInput: (page: Page): Locator =>
    page.getByRole('textbox', { name: 'New note name' }),
  renameInput: (page: Page, name: string): Locator =>
    page.getByRole('textbox', { name: `Rename ${name}`, exact: true }),
  emptyFolderMessage: (page: Page): Locator =>
    page.locator(CSS.sidebar).getByText('No .md notes in this folder'),
  emptyFolderCreateBtn: (page: Page): Locator =>
    page.locator(CSS.sidebar).getByRole('button', { name: 'Create note' }),
  footer: (page: Page): Locator => page.locator(CSS.sidebarFooter),
  footerStatusBtn: (page: Page): Locator =>
    page.locator(`${CSS.sidebarFooter} button`).first(),
  themeToggle: (page: Page): Locator =>
    page.getByRole('button', { name: /^Switch to (Warm Stone Paper|Dark Stone)$/ }),
  resizeHandle: (page: Page): Locator => page.locator(CSS.sidebarResizeHandle),
};

/**
 * Main writing canvas selectors (Flow & Raw CodeMirror 6 modes).
 */
export const canvas = {
  main: (page: Page): Locator => page.locator(CSS.main),
  flowEditorHost: (page: Page): Locator => page.locator(CSS.flowEditorHost),
  rawEditorHost: (page: Page): Locator => page.locator(CSS.rawEditorHost),
  cmEditor: (page: Page): Locator => page.locator(CSS.cmEditor),
  cmContent: (page: Page): Locator => page.locator(CSS.cmContent),
  activeRawLine: (page: Page): Locator => page.locator(CSS.cmActiveLine),
  activeRawFirst: (page: Page): Locator => page.locator(CSS.cmActiveFirst),
  activeRawLast: (page: Page): Locator => page.locator(CSS.cmActiveLast),
  settleOverlay: (page: Page): Locator => page.locator(CSS.settleOverlay),
  settleHairline: (page: Page): Locator => page.locator(CSS.settleHairline),
  settleLabel: (page: Page): Locator => page.locator(CSS.settleLabel),
  settledBlocks: (page: Page): Locator => page.locator(CSS.settledBlock),
  settledBlockWash: (page: Page): Locator => page.locator(CSS.settledBlockWash),
  editRawPills: (page: Page): Locator => page.locator(CSS.editRawPill),
  codeCards: (page: Page, lang?: string): Locator =>
    lang
      ? page.locator(`section[aria-label="${lang} code block"]`)
      : page.locator(CSS.codeCard),
  copyCodeBtn: (scope: Page | Locator): Locator =>
    scope.locator(CSS.codeCopyBtn),
  copiedCodeBtn: (scope: Page | Locator): Locator =>
    scope.locator(`${CSS.codeCopyBtn}[data-copied="true"]`),
  shikiMount: (scope: Page | Locator): Locator => scope.locator(CSS.shikiMount),
  prose: (scope: Page | Locator): Locator => scope.locator(CSS.prose),
};

/**
 * Split Mode (Linked Companion Watch View) selectors.
 */
export const splitView = {
  leftPane: (page: Page): Locator => page.locator(CSS.splitLeftPane),
  rightPane: (page: Page): Locator => page.locator(CSS.splitRightPane),
  renderedPreview: (page: Page): Locator => page.locator(CSS.splitRenderedPreview),
  divider: (page: Page): Locator => page.locator(CSS.splitDivider),
  sourceSelect: (page: Page): Locator => page.locator(CSS.splitSourceSelect),
  unlinkBtn: (page: Page): Locator =>
    page.getByRole('button', { name: 'Unlink source file' }),
  sourcePre: (page: Page): Locator => page.locator(`${CSS.splitLeftPane} pre`),
};

/**
 * Bottom full-width Status Bar selectors.
 * Uses `.drift-window-shell > footer` to disambiguate from the Sidebar `<footer>`.
 */
export const statusBar = {
  root: (page: Page): Locator => page.locator(CSS.statusBar),
  rhythmTrigger: (page: Page): Locator =>
    page.getByRole('button', { name: 'Open Auto-Format Rhythm settings' }),
  undoBanner: (page: Page): Locator =>
    page.locator(CSS.statusBar).getByRole('button', { name: /Ctrl\+Z/ }),
  wordCount: (page: Page): Locator =>
    page.locator(CSS.statusBar).getByText(/^\d+\s+words?$/),
  engineLabel: (page: Page): Locator =>
    page.locator(CSS.statusBar).getByText(/^(Local Instant|Ollama)$/),
  languageBadge: (page: Page): Locator =>
    page.locator(CSS.statusBar).getByText(/^([A-Z0-9]+ Detected|Markdown)$/),
};

/**
 * Auto-Format Rhythm Popover selectors.
 */
export const rhythmPopover = {
  root: (page: Page): Locator => page.locator(CSS.rhythmPopover),
  shell: (page: Page): Locator => page.locator(CSS.rhythmPopoverShell),
  activeSwitch: (page: Page): Locator =>
    page.locator(CSS.rhythmPopover).getByRole('switch', { name: 'Active' }),
  slider: (page: Page): Locator =>
    page
      .locator(CSS.rhythmPopover)
      .getByRole('slider', { name: 'Pause delay in seconds' }),
  presetBtn: (page: Page, preset: DelayPresetLabel): Locator =>
    page
      .locator(CSS.rhythmPopover)
      .getByRole('button', { name: preset, exact: true }),
  engineBtn: (page: Page, engine: EngineCardLabel): Locator =>
    page
      .locator(CSS.rhythmPopover)
      .getByRole('button', { name: new RegExp(`^${escapeRegex(engine)}`) }),
  stripCommentsCheckbox: (page: Page): Locator =>
    page
      .locator(CSS.rhythmPopover)
      .getByRole('checkbox', { name: 'Auto-strip /* */ comments' }),
  arrowsToTablesCheckbox: (page: Page): Locator =>
    page
      .locator(CSS.rhythmPopover)
      .getByRole('checkbox', { name: 'Convert -> arrows to tables' }),
};

/**
 * Command Palette (`Ctrl+K`) selectors.
 */
export const commandPalette = {
  dialog: (page: Page): Locator =>
    page.getByRole('dialog').filter({ has: page.locator(CSS.commandPalette) }),
  root: (page: Page): Locator => page.locator(CSS.commandPalette),
  input: (page: Page): Locator => page.locator(CSS.commandPaletteInput),
  results: (page: Page): Locator => page.locator(CSS.commandPaletteResults),
  items: (page: Page): Locator =>
    page.locator(CSS.commandPaletteResults).getByRole('option'),
  item: (page: Page, name: string | RegExp): Locator =>
    page.locator(CSS.commandPaletteResults).getByRole('option', { name }),
  emptyState: (page: Page): Locator =>
    page.locator(CSS.commandPaletteResults).getByText('No matching commands'),
};

/**
 * Settings Drawer (`Ctrl+,`) selectors.
 */
export const settingsDrawer = {
  dialog: (page: Page): Locator =>
    page.getByRole('dialog', { name: 'DriftMD Settings' }),
  themeGroup: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('radiogroup', { name: 'Surface theme' }),
  themeRadio: (page: Page, label: ThemeOptionLabel): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('radiogroup', { name: 'Surface theme' })
      .getByRole('radio', { name: label, exact: true }),
  resetLayoutBtn: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('button', { name: 'Reset', exact: true }),
  autoFormatSwitch: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('switch', { name: 'Auto-format on pause' }),
  pauseLockSwitch: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('switch', { name: 'Pause Lock' }),
  slider: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('slider', { name: 'Idle pause delay in seconds' }),
  presetBtn: (page: Page, preset: DelayPresetLabel): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('button', { name: preset, exact: true }),
  stripCommentsCheckbox: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('checkbox', { name: 'Auto-strip /* */ comments' }),
  arrowsToTablesCheckbox: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('checkbox', { name: 'Convert -> arrows to tables' }),
  engineGroup: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('radiogroup', { name: 'Conversion engine' }),
  engineRadio: (page: Page, label: SettingsEngineLabel): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('radiogroup', { name: 'Conversion engine' })
      .getByRole('radio', { name: label, exact: true }),
  ollamaUrlInput: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('textbox', { name: 'Ollama endpoint' }),
  ollamaModelInput: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('textbox', { name: 'Model name' }),
  doneBtn: (page: Page): Locator =>
    page
      .getByRole('dialog', { name: 'DriftMD Settings' })
      .getByRole('button', { name: 'Done', exact: true }),
};

export const selectors = {
  css: CSS,
  shell,
  titlebar,
  sidebar,
  canvas,
  splitView,
  statusBar,
  rhythmPopover,
  commandPalette,
  settingsDrawer,
} as const;
