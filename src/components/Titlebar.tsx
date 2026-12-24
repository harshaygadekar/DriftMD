import React, { useEffect } from 'react';
import {
  Copy,
  Lock,
  Minus,
  PanelLeft,
  Search,
  Settings,
  Square,
  X,
} from 'lucide-react';
import { IconButton } from '@astryxdesign/core/IconButton';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Stack } from '@astryxdesign/core/Stack';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { useEditorStore } from '../store/editorStore';
import { useUiStore, type ViewMode } from '../store/uiStore';
import { flushPendingEdits, useWorkspaceStore } from '../store/workspaceStore';
import {
  closeWindow,
  minimizeWindow,
  startWindowDrag,
  subscribeWindowMaximized,
  toggleMaximizeWindow,
} from '../utils/tauriWindow';

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, a, input, select, textarea, [role="radio"], [role="radiogroup"]'),
  );
}

export const Titlebar: React.FC = () => {
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const files = useWorkspaceStore((s) => s.files);
  const activeFileId = useWorkspaceStore((s) => s.activeFileId);
  const watchedSourceName = useWorkspaceStore((s) => s.watchedSourceName);
  const pauseLocked = useEditorStore((s) => s.pauseLocked);
  const togglePauseLocked = useEditorStore((s) => s.togglePauseLocked);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const isMaximized = useUiStore((s) => s.isWindowMaximized);
  const setIsMaximized = useUiStore((s) => s.setIsWindowMaximized);

  const activeFile = files.find((f) => f.id === activeFileId) ?? files[0] ?? null;

  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let mounted = true;
    void subscribeWindowMaximized((maximized) => {
      if (mounted) setIsMaximized(maximized);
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
  }, [setIsMaximized]);

  const handleToggleMaximize = () => {
    void toggleMaximizeWindow().then((next) => {
      if (next !== null) setIsMaximized(next);
    });
  };

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.buttons !== 1 || isInteractiveElement(e.target)) return;
    if (e.detail === 2) {
      e.preventDefault();
      handleToggleMaximize();
      return;
    }
    void startWindowDrag();
  };

  const handleHeaderDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (isInteractiveElement(e.target)) return;
    e.preventDefault();
    handleToggleMaximize();
  };

  return (
    <header
      data-tauri-drag-region
      onMouseDown={handleHeaderMouseDown}
      onDoubleClick={handleHeaderDoubleClick}
      style={{
        position: 'relative',
        height: 38,
        minHeight: 38,
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
        alignItems: 'center',
        columnGap: 8,
        background: 'var(--surface-shell)',
        borderBottom: '1px solid var(--border-subtle)',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        zIndex: 'var(--z-chrome)',
        flexShrink: 0,
      }}
    >
      {/* Left cluster */}
      <Stack
        direction="horizontal"
        vAlign="center"
        gap={2}
        paddingInlineStart={2}
        style={{
          minWidth: 0,
          maxWidth: '100%',
          overflow: 'hidden',
          justifySelf: 'start',
        }}
      >
        <IconButton
          label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          icon={<PanelLeft size={15} strokeWidth={1.75} />}
          variant="ghost"
          size="sm"
          onClick={toggleSidebar}
          tooltip={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
        />

        <nav
          aria-label="Document path"
          data-tauri-drag-region
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12.5,
            lineHeight: 1,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            minWidth: 0,
            flexShrink: 1,
          }}
        >
          <span
            style={{
              color: 'var(--text-secondary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            }}
          >
            {folderName}
          </span>
          <span aria-hidden="true" style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}>
            /
          </span>
          <span
            style={{
              color: 'var(--text-primary)',
              fontWeight: 500,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            }}
          >
            {activeFile?.name ?? 'untitled.md'}
          </span>
        </nav>

        {watchedSourceName ? (
          <span
            data-tauri-drag-region
            title={`Watching ${watchedSourceName}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 22,
              padding: '0 8px',
              marginLeft: 4,
              borderRadius: 999,
              background: 'var(--surface-active-item)',
              border: '1px solid var(--border-subtle)',
              fontSize: 11.5,
              fontWeight: 450,
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap',
              minWidth: 0,
              maxWidth: '100%',
              overflow: 'hidden',
              flexShrink: 2,
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: pauseLocked
                  ? 'var(--state-paused)'
                  : 'var(--accent-sage)',
                flexShrink: 0,
              }}
            />
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
            >
              Watching {watchedSourceName}
            </span>
          </span>
        ) : null}
      </Stack>

      {/* Center SegmentedControl mathematically centered by 3-column grid */}
      <Stack
        direction="horizontal"
        vAlign="center"
        hAlign="center"
        style={{
          justifySelf: 'center',
          flexShrink: 0,
        }}
      >
        <SegmentedControl
          value={viewMode}
          onChange={(next) => setViewMode(next as ViewMode, window.innerWidth)}
          label="Editor view mode"
          size="sm"
        >
          <SegmentedControlItem value="flow" label="Flow" />
          <SegmentedControlItem value="split" label="Split" />
          <SegmentedControlItem value="raw" label="Raw" />
        </SegmentedControl>
      </Stack>

      {/* Right cluster */}
      <Stack
        direction="horizontal"
        vAlign="center"
        gap={1}
        style={{ justifySelf: 'end', flexShrink: 0 }}
      >
        <Tooltip content="Command palette (Ctrl+K)" placement="below" delay={400}>
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Open command palette"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 24,
              padding: '0 8px',
              marginRight: 2,
              borderRadius: 6,
              border: '1px solid var(--border-subtle)',
              background: 'var(--surface-hover)',
              color: 'var(--text-secondary)',
              fontSize: 11.5,
              fontFamily: 'var(--font-sans)',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <Search size={12} strokeWidth={1.75} />
            <span className="drift-mono" style={{ fontSize: 10.5 }}>
              Ctrl+K
            </span>
          </button>
        </Tooltip>

        <Tooltip
          content={
            pauseLocked
              ? 'Resume auto-format (Ctrl+Shift+P)'
              : 'Pause auto-format (Ctrl+Shift+P)'
          }
          placement="below"
          delay={400}
        >
          <span
            style={{
              display: 'inline-flex',
              borderRadius: 6,
              color: pauseLocked ? 'var(--state-paused)' : 'var(--text-secondary)',
              background: pauseLocked
                ? 'color-mix(in srgb, var(--state-paused) 14%, transparent)'
                : 'transparent',
            }}
          >
            <IconButton
              label={pauseLocked ? 'Resume auto-format' : 'Pause auto-format'}
              aria-pressed={pauseLocked}
              icon={
                <Lock
                  size={14}
                  strokeWidth={1.75}
                  style={{
                    color: pauseLocked
                      ? 'var(--state-paused)'
                      : 'var(--text-secondary)',
                  }}
                />
              }
              variant="ghost"
              size="sm"
              onClick={togglePauseLocked}
            />
          </span>
        </Tooltip>

        <Tooltip content="Settings (Ctrl+,)" placement="below" delay={400}>
          <IconButton
            label="Settings"
            icon={<Settings size={14} strokeWidth={1.75} />}
            variant="ghost"
            size="sm"
            onClick={() => setSettingsOpen(true)}
          />
        </Tooltip>

        <span
          aria-hidden="true"
          style={{
            width: 1,
            height: 14,
            background: 'var(--border-subtle)',
            margin: '0 4px',
            flexShrink: 0,
          }}
        />

        {/* Native Windows 11 window controls (40x38px hit targets) */}
        <Stack direction="horizontal" vAlign="center" gap={0}>
          <button
            type="button"
            className="drift-win-btn"
            aria-label="Minimize window"
            title="Minimize window"
            onClick={() => void minimizeWindow()}
          >
            <Minus size={14} strokeWidth={1.5} />
          </button>

          <button
            type="button"
            className="drift-win-btn"
            aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            title={isMaximized ? 'Restore window' : 'Maximize window'}
            onClick={handleToggleMaximize}
          >
            {isMaximized ? (
              <Copy size={11} strokeWidth={1.6} />
            ) : (
              <Square size={11} strokeWidth={1.6} />
            )}
          </button>

          <button
            type="button"
            className="drift-win-btn drift-win-btn--close"
            aria-label="Close window"
            title="Close window"
            onClick={async () => {
              if (await flushPendingEdits()) await closeWindow();
            }}
          >
            <X size={14} strokeWidth={1.6} />
          </button>
        </Stack>
      </Stack>
    </header>
  );
};
