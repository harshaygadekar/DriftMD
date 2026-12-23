import { create } from 'zustand';
import { ACTIVE_RAW_BLOCK_TEXT } from '../data/patternsPlaceholder';
import type { ThemeMode } from '../theme/driftTheme';

export type ViewMode = 'flow' | 'split' | 'raw';
export type EngineMode = 'local_instant' | 'local_ollama';

export const MIN_IDLE_TIMEOUT_SEC = 1;
export const MAX_IDLE_TIMEOUT_SEC = 30;
export const SPLIT_AUTO_COLLAPSE_WIDTH = 1360;

export const DEFAULT_SIDEBAR_WIDTH = 230;
export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 340;

export const DEFAULT_SPLIT_RATIO = 48;
export const MIN_SPLIT_RATIO = 30;
export const MAX_SPLIT_RATIO = 70;

export interface UiState {
  themeMode: ThemeMode;
  sidebarOpen: boolean;
  sidebarWidth: number;
  splitRatio: number;
  isWindowMaximized: boolean;
  viewMode: ViewMode;
  activeFileId: string;
  rhythmPopoverOpen: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;
  autoFormatEnabled: boolean;
  pauseLocked: boolean;
  idleTimeoutSec: number;
  isManualMode: boolean;
  engineMode: EngineMode;
  ollamaUrl: string;
  ollamaModel: string;
  stripCodeComments: boolean;
  arrowsToTables: boolean;
  undoChipVisible: boolean;
  undoCount: number;
  activeRawText: string;
  settlingRemainingSec: number;

  toggleTheme: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  resetSidebarWidth: () => void;
  setSplitRatio: (ratioPercent: number) => void;
  resetSplitRatio: () => void;
  setIsWindowMaximized: (maximized: boolean) => void;
  setViewMode: (mode: ViewMode, viewportWidth?: number) => void;
  setActiveFileId: (id: string) => void;
  setRhythmPopoverOpen: (open: boolean) => void;
  toggleRhythmPopover: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setAutoFormatEnabled: (enabled: boolean) => void;
  togglePauseLocked: () => void;
  setPauseLocked: (locked: boolean) => void;
  setIdleTimeoutSec: (sec: number) => void;
  setManualMode: () => void;
  setEngineMode: (mode: EngineMode) => void;
  setOllamaUrl: (url: string) => void;
  setOllamaModel: (model: string) => void;
  setStripCodeComments: (v: boolean) => void;
  setArrowsToTables: (v: boolean) => void;
  dismissUndoChip: () => void;
  triggerFormatUndo: () => void;
  setActiveRawText: (text: string) => void;
  setSettlingRemainingSec: (n: number) => void;
}

const THEME_STORAGE_KEY = 'driftmd:theme-mode';

function readPersistedThemeMode(): ThemeMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return 'dark';
    }
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'dark';
  } catch {
    return 'dark';
  }
}

function persistThemeMode(mode: ThemeMode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export const useUiStore = create<UiState>((set) => ({
  themeMode: readPersistedThemeMode(),
  sidebarOpen: true,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  splitRatio: DEFAULT_SPLIT_RATIO,
  isWindowMaximized: false,
  viewMode: 'flow',
  activeFileId: 'patterns',
  rhythmPopoverOpen: false,
  commandPaletteOpen: false,
  settingsOpen: false,
  autoFormatEnabled: true,
  pauseLocked: false,
  idleTimeoutSec: 5,
  isManualMode: false,
  engineMode: 'local_instant',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:3b',
  stripCodeComments: true,
  arrowsToTables: true,
  undoChipVisible: true,
  undoCount: 0,
  activeRawText: ACTIVE_RAW_BLOCK_TEXT,
  settlingRemainingSec: 2,

  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.themeMode === 'dark' ? 'light' : 'dark';
      persistThemeMode(next);
      return { themeMode: next };
    }),
  setThemeMode: (mode) => {
    persistThemeMode(mode);
    set({ themeMode: mode });
  },
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setSidebarWidth: (width) =>
    set({
      sidebarWidth: Math.round(
        Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)),
      ),
    }),
  resetSidebarWidth: () => set({ sidebarWidth: DEFAULT_SIDEBAR_WIDTH }),
  setSplitRatio: (ratioPercent) =>
    set({
      splitRatio: Math.min(
        MAX_SPLIT_RATIO,
        Math.max(MIN_SPLIT_RATIO, Math.round(ratioPercent * 10) / 10),
      ),
    }),
  resetSplitRatio: () => set({ splitRatio: DEFAULT_SPLIT_RATIO }),
  setIsWindowMaximized: (maximized) => set({ isWindowMaximized: maximized }),
  setViewMode: (mode, viewportWidth) =>
    set((state) => ({
      viewMode: mode,
      sidebarOpen:
        mode === 'split' &&
        viewportWidth !== undefined &&
        viewportWidth < SPLIT_AUTO_COLLAPSE_WIDTH
          ? false
          : state.sidebarOpen,
    })),
  setActiveFileId: (id) => set({ activeFileId: id }),
  setRhythmPopoverOpen: (open) => set({ rhythmPopoverOpen: open }),
  toggleRhythmPopover: () =>
    set((state) => ({ rhythmPopoverOpen: !state.rhythmPopoverOpen })),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setAutoFormatEnabled: (enabled) => set({ autoFormatEnabled: enabled }),
  togglePauseLocked: () => set((state) => ({ pauseLocked: !state.pauseLocked })),
  setPauseLocked: (locked) => set({ pauseLocked: locked }),
  setIdleTimeoutSec: (sec) =>
    set({
      idleTimeoutSec: Math.min(MAX_IDLE_TIMEOUT_SEC, Math.max(MIN_IDLE_TIMEOUT_SEC, sec)),
      isManualMode: false,
    }),
  setManualMode: () => set({ isManualMode: true }),
  setEngineMode: (mode) => set({ engineMode: mode }),
  setOllamaUrl: (url) => set({ ollamaUrl: url }),
  setOllamaModel: (model) => set({ ollamaModel: model }),
  setStripCodeComments: (v) => set({ stripCodeComments: v }),
  setArrowsToTables: (v) => set({ arrowsToTables: v }),
  dismissUndoChip: () => set({ undoChipVisible: false }),
  triggerFormatUndo: () =>
    set((state) => ({
      undoChipVisible: false,
      undoCount: state.undoCount + 1,
    })),
  setActiveRawText: (text) => set({ activeRawText: text }),
  setSettlingRemainingSec: (n) => set({ settlingRemainingSec: n }),
}));
