import type { EditorView } from '@codemirror/view';
import React, { useEffect, useRef } from 'react';
import { AlertCircle, RotateCw, X } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { Theme } from '@astryxdesign/core/theme';
import { CommandPalette } from './components/CommandPalette';
import { HeadingPreview } from './components/HeadingPreview';
import { useHeadingPreview } from './utils/headingPreview';
import { MainCanvas } from './components/MainCanvas';
import { NoteConflictDialog } from './components/NoteConflictDialog';
import { SettingsDrawer } from './components/SettingsDrawer';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { Titlebar } from './components/Titlebar';
import { WindowResizeHandles } from './components/WindowResizeHandles';
import { useEditorStore } from './store/editorStore';
import { SPLIT_AUTO_COLLAPSE_WIDTH, useUiStore } from './store/uiStore';
import { flushPendingEdits, useWorkspaceStore } from './store/workspaceStore';
import { getTauriWindow } from './utils/tauriWindow';
import { applyDocumentTheme, driftTheme } from './theme/driftTheme';
import { listenNoteFileChanged, listenSourceFileUpdated } from './utils/tauriIpc';

function isFormInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable && !target.closest('.cm-editor');
}

export const App: React.FC = () => {
  const editorRef = useRef<EditorView | null>(null);
  useEffect(() => {
    const listener = getTauriWindow().then((win) => win?.onCloseRequested(async (event) => {
      if (!(await flushPendingEdits())) event.preventDefault();
    }));
    return () => { void listener.then((unlisten) => unlisten?.()); };
  }, []);
  const themeMode = useUiStore((s) => s.themeMode);
  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const isWindowMaximized = useUiStore((s) => s.isWindowMaximized);
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);

  const hydrateConfig = useEditorStore((s) => s.hydrateConfig);
  const togglePauseLocked = useEditorStore((s) => s.togglePauseLocked);
  const triggerUndoFormat = useEditorStore((s) => s.triggerUndoFormat);
  const triggerForceConvert = useEditorStore((s) => s.triggerForceConvert);
  const triggerAiPolish = useEditorStore((s) => s.triggerAiPolish);
  const openFolderDialog = useWorkspaceStore((s) => s.openFolderDialog);
  const applySourceFileUpdate = useWorkspaceStore((s) => s.applySourceFileUpdate);
  const handleNoteFileChanged = useWorkspaceStore((s) => s.handleNoteFileChanged);
  const noteConflict = useWorkspaceStore((s) => s.noteConflict);
  const sourceConflict = useWorkspaceStore((s) => s.sourceConflict);
  const canRetrySave = useWorkspaceStore((s) => s.canRetrySave);
  const retrySave = useWorkspaceStore((s) => s.retrySave);
  const errorMessage = useWorkspaceStore((s) => s.errorMessage);
  const clearError = useWorkspaceStore((s) => s.clearError);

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
      if (mounted) void applySourceFileUpdate(payload);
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

  // Subscribe to Rust `note-file-changed` events for external note edit / deletion detection.
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let mounted = true;
    void listenNoteFileChanged((payload) => {
      if (mounted) handleNoteFileChanged(payload);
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
  }, [handleNoteFileChanged]);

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
      if (e.defaultPrevented || useHeadingPreview.getState() || useWorkspaceStore.getState().noteConflict) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;

      const key = e.key.toLowerCase();
      const overlayOpen = commandPaletteOpen || settingsOpen;

      if (key === 'k' && !e.shiftKey) {
        if (settingsOpen) return;
        e.preventDefault();
        setCommandPaletteOpen(!commandPaletteOpen);
        return;
      }

      if (key === ',' && !e.shiftKey) {
        if (commandPaletteOpen) return;
        e.preventDefault();
        setSettingsOpen(!settingsOpen);
        return;
      }

      // Do not leak workspace/mode/format shortcuts through open overlays or form inputs.
      if (overlayOpen || isFormInputTarget(e.target)) return;

      if (key === 'b' && !e.shiftKey) {
        e.preventDefault();
        toggleSidebar();
        return;
      }

      if (key === 'o' && !e.shiftKey) {
        e.preventDefault();
        void openFolderDialog();
        return;
      }

      if (key === 'p' && e.shiftKey) {
        e.preventDefault();
        togglePauseLocked();
        return;
      }

      if (key === 'a' && e.shiftKey) {
        e.preventDefault();
        triggerAiPolish();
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
    };

    // WebViews can deliver native undo as beforeinput rather than a key binding.
    // Leave ordinary typing history to CodeMirror and form controls.
    const handleUndo = (e: KeyboardEvent | InputEvent) => {
      if (
        useHeadingPreview.getState() ||
        useWorkspaceStore.getState().noteConflict ||
        e.defaultPrevented ||
        e.isComposing ||
        commandPaletteOpen ||
        settingsOpen ||
        isFormInputTarget(e.target)
      ) return;
      if (e instanceof KeyboardEvent) {
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey ||
            e.key.toLowerCase() !== 'z') return;
      } else if (e.inputType !== 'historyUndo' || !e.cancelable) return;

      if (triggerUndoFormat(true)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleUndo, true);
    window.addEventListener('beforeinput', handleUndo, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleUndo, true);
      window.removeEventListener('beforeinput', handleUndo, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    commandPaletteOpen,
    openFolderDialog,
    setCommandPaletteOpen,
    settingsOpen,
    setSettingsOpen,
    setViewMode,
    togglePauseLocked,
    toggleSidebar,
    triggerAiPolish,
    triggerForceConvert,
    triggerUndoFormat,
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
          <Sidebar editorRef={editorRef} />
          <MainCanvas editorRef={editorRef} />
        </Stack>

        <StatusBar />

        {errorMessage && !noteConflict ? (
          <aside
            role="alert"
            aria-live="assertive"
            style={{
              position: 'fixed',
              right: 'var(--spacing-3)',
              bottom: 'var(--spacing-10)',
              maxWidth: 'min(28rem, calc(100vw - var(--spacing-6)))',
              borderRadius: 'var(--radius-md)',
              background: 'var(--surface-popover)',
              border: '1px solid var(--border-strong)',
              borderLeft: '3px solid var(--state-danger)',
              boxShadow: 'var(--shadow-popover)',
              zIndex: 'var(--z-tooltip)',
            }}
          >
            <Stack
              direction="horizontal"
              vAlign="center"
              gap={2}
              paddingInline={3}
              paddingBlock={2}
            >
              <AlertCircle
                size={15}
                strokeWidth={1.75}
                aria-hidden="true"
                style={{ color: 'var(--state-danger)', flexShrink: 0 }}
              />
              <Text
                type="supporting"
                style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {errorMessage}
              </Text>
              {canRetrySave ? (
                <Button
                  label="Retry save"
                  variant="secondary"
                  size="sm"
                  icon={<RotateCw size={13} strokeWidth={1.75} />}
                  onClick={() => void retrySave()}
                />
              ) : null}
              <Button
                label="Dismiss"
                variant="ghost"
                size="sm"
                icon={<X size={13} strokeWidth={1.75} />}
                onClick={clearError}
              />
            </Stack>
          </aside>
        ) : sourceConflict && viewMode !== 'split' && !noteConflict ? (
          <aside
            role="alert"
            aria-live="assertive"
            style={{
              position: 'fixed',
              right: 'var(--spacing-3)',
              bottom: 'var(--spacing-10)',
              maxWidth: 'min(30rem, calc(100vw - var(--spacing-6)))',
              borderRadius: 'var(--radius-md)',
              background: 'var(--surface-popover)',
              border: '1px solid var(--border-strong)',
              borderLeft: '3px solid var(--state-paused)',
              boxShadow: 'var(--shadow-popover)',
              zIndex: 'var(--z-tooltip)',
            }}
          >
            <Stack
              direction="horizontal"
              vAlign="center"
              gap={2}
              paddingInline={3}
              paddingBlock={2}
            >
              <AlertCircle
                size={15}
                strokeWidth={1.75}
                aria-hidden="true"
                style={{ color: 'var(--state-paused)', flexShrink: 0 }}
              />
              <Text
                type="supporting"
                style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {`${sourceConflict.fileName} changed on disk. Resolve the source conflict in Split view before switching or closing.`}
              </Text>
              <Button
                label="Open Split view"
                variant="secondary"
                size="sm"
                onClick={() => setViewMode('split', window.innerWidth)}
              />
            </Stack>
          </aside>
        ) : null}

        <NoteConflictDialog />
        <HeadingPreview />
        <CommandPalette />
        <SettingsDrawer />
      </Stack>
    </Theme>
  );
};

export default App;
