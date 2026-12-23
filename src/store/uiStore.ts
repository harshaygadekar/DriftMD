import { create } from 'zustand';
import type { ThemeMode } from '../theme/driftTheme';

export type ViewMode = 'flow' | 'split' | 'raw';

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
  rhythmPopoverOpen: boolean;
  commandPaletteOpen: boolean;
  settingsOpen: boolean;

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
  setRhythmPopoverOpen: (open: boolean) => void;
  toggleRhythmPopover: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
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
  rhythmPopoverOpen: false,
  commandPaletteOpen: false,
  settingsOpen: false,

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
  setRhythmPopoverOpen: (open) => set({ rhythmPopoverOpen: open }),
  toggleRhythmPopover: () =>
    set((state) => ({ rhythmPopoverOpen: !state.rhythmPopoverOpen })),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
}));
