import React, { useEffect, useRef } from 'react';
import { Stack } from '@astryxdesign/core/Stack';
import { Theme } from '@astryxdesign/core/theme';
import { CommandPalette } from './components/CommandPalette';
import { MainCanvas } from './components/MainCanvas';
import { SettingsDrawer } from './components/SettingsDrawer';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { Titlebar } from './components/Titlebar';
import { WindowResizeHandles } from './components/WindowResizeHandles';
import { useEditorStore } from './store/editorStore';
import { SPLIT_AUTO_COLLAPSE_WIDTH, useUiStore } from './store/uiStore';
import { useWorkspaceStore } from './store/workspaceStore';
import { applyDocumentTheme, driftTheme } from './theme/driftTheme';
import { listenSourceFileUpdated } from './utils/tauriIpc';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export const App: React.FC = () => {
  const themeMode = useUiStore((s) => s.themeMode);
  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const isWindowMaximized = useUiStore((s) => s.isWindowMaximized);
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);

  const hydrateConfig = useEditorStore((s) => s.hydrateConfig);
  const togglePauseLocked = useEditorStore((s) => s.togglePauseLocked);
  const undoBannerVisible = useEditorStore((s) => s.undoBanner.visible);
  const triggerUndoFormat = useEditorStore((s) => s.triggerUndoFormat);
  const triggerForceConvert = useEditorStore((s) => s.triggerForceConvert);
  const openFolderDialog = useWorkspaceStore((s) => s.openFolderDialog);
  const applySourceFileUpdate = useWorkspaceStore((s) => s.applySourceFileUpdate);

  const prevWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 1440,
  );

  // Hydrate persisted ConversionConfig from Rust `load_config` on startup.
  useEffect(() => {
    void hydrateConfig();
  }, [hydrateConfig]);

  // Subscribe to Rust `source-file-updated` events for VS Code Companion Watch Mode.
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let mounted = true;
    void listenSourceFileUpdated((payload) => {
      if (mounted) applySourceFileUpdate(payload);
    }).then((unlisten) => {
      if (mounted) {
        cleanup = unlisten;
      } else {
        unlisten();
      }
    });
    return () => {
      mounted = false;
      cleanup?.();
    };
  }, [applySourceFileUpdate]);

  useEffect(() => {
    applyDocumentTheme(themeMode);
  }, [themeMode]);

  // Auto-collapse sidebar when resizing below 1360px while in Split mode
  // (crossing threshold only, so the user can manually re-expand anytime).
  useEffect(() => {
    const handleResize = () => {
      const nextWidth = window.innerWidth;
      const crossedBelow =
        prevWidthRef.current >= SPLIT_AUTO_COLLAPSE_WIDTH &&
        nextWidth < SPLIT_AUTO_COLLAPSE_WIDTH;
      prevWidthRef.current = nextWidth;

      if (crossedBelow && viewMode === 'split') {
        setSidebarOpen(false);
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [setSidebarOpen, viewMode]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();

      if (key === 'k' && !e.shiftKey) {
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
        return;
      }

      if (key === 'o' && !e.shiftKey) {
        e.preventDefault();
        void openFolderDialog();
        return;
      }

      if (key === ',' && !e.shiftKey) {
        e.preventDefault();
        setSettingsOpen(!settingsOpen);
        return;
      }

      if (key === 'p' && e.shiftKey) {
        e.preventDefault();
        togglePauseLocked();
        return;
      }

      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault();
        triggerForceConvert();
        return;
      }

      if (e.key === '1' && !e.shiftKey) {
        e.preventDefault();
        setViewMode('flow', window.innerWidth);
        return;
      }

      if (e.key === '2' && !e.shiftKey) {
        e.preventDefault();
        setViewMode('split', window.innerWidth);
        return;
      }

      if (e.key === '3' && !e.shiftKey) {
        e.preventDefault();
        setViewMode('raw', window.innerWidth);
        return;
      }

      if (key === 'z' && !e.shiftKey && undoBannerVisible && !isEditableTarget(e.target)) {
        e.preventDefault();
        triggerUndoFormat();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    commandPaletteOpen,
    openFolderDialog,
    setCommandPaletteOpen,
    settingsOpen,
    setSettingsOpen,
    setViewMode,
    togglePauseLocked,
    triggerForceConvert,
    triggerUndoFormat,
    undoBannerVisible,
  ]);

  return (
    <Theme theme={driftTheme} mode={themeMode}>
      <Stack
        direction="vertical"
        className="drift-window-shell"
        data-maximized={isWindowMaximized ? 'true' : 'false'}
      >
        <WindowResizeHandles />
        <Titlebar />

        <Stack
          direction="horizontal"
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            overflow: 'hidden',
            position: 'relative',
          }}
        >
          <Sidebar />
          <MainCanvas />
        </Stack>

        <StatusBar />

        <CommandPalette />
        <SettingsDrawer />
      </Stack>
    </Theme>
  );
};

export default App;
