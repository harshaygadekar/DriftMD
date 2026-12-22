import React, { useEffect, useRef, useState } from 'react';
import { FileText, Link2, Moon, Plus, Sun } from 'lucide-react';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Stack } from '@astryxdesign/core/Stack';
import { WORKSPACE_FILES, WORKSPACE_NAME } from '../data/patternsPlaceholder';
import {
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useUiStore,
} from '../store/uiStore';

export const Sidebar: React.FC = () => {
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const resetSidebarWidth = useUiStore((s) => s.resetSidebarWidth);
  const activeFileId = useUiStore((s) => s.activeFileId);
  const setActiveFileId = useUiStore((s) => s.setActiveFileId);
  const themeMode = useUiStore((s) => s.themeMode);
  const toggleTheme = useUiStore((s) => s.toggleTheme);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const activeFile =
    WORKSPACE_FILES.find((f) => f.id === activeFileId) ?? WORKSPACE_FILES[0];

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      document.body.removeAttribute('data-resizing');
    };
  }, []);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLHRElement>) => {
    if (e.button !== 0 || !sidebarOpen) return;
    e.preventDefault();

    const startX = e.clientX;
    const startWidth = sidebarWidth;
    setIsDragging(true);
    document.body.setAttribute('data-resizing', 'col');

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      setSidebarWidth(startWidth + delta);
    };

    const stopDragging = () => {
      setIsDragging(false);
      document.body.removeAttribute('data-resizing');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
      dragCleanupRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);
    dragCleanupRef.current = stopDragging;
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLHRElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSidebarWidth(sidebarWidth - 10);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSidebarWidth(sidebarWidth + 10);
    } else if (e.key === 'Home') {
      e.preventDefault();
      resetSidebarWidth();
    }
  };

  return (
    <>
      <aside
        aria-label="Workspace files"
        className="drift-sidebar"
        data-dragging={isDragging ? 'true' : 'false'}
        style={{
          width: sidebarOpen ? sidebarWidth : 0,
          minWidth: sidebarOpen ? sidebarWidth : 0,
          height: '100%',
          minHeight: 0,
          opacity: sidebarOpen ? 1 : 0,
          overflow: 'hidden',
          background: 'var(--surface-shell)',
          display: 'flex',
          flexDirection: 'column',
          flexShrink: 0,
          zIndex: 'var(--z-chrome)',
        }}
      >
        <Stack
          direction="vertical"
          style={{
            width: sidebarWidth,
            minWidth: sidebarWidth,
            height: '100%',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          {/* 38px header */}
          <Stack
            direction="horizontal"
            hAlign="between"
            vAlign="center"
            paddingInlineStart={3}
            paddingInlineEnd={2}
            style={{
              height: 38,
              minHeight: 38,
              borderBottom: '1px solid var(--border-subtle)',
              flexShrink: 0,
            }}
          >
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 500,
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {WORKSPACE_NAME}
            </span>
            <IconButton
              label="New note"
              icon={<Plus size={14} strokeWidth={1.75} />}
              variant="ghost"
              size="sm"
              tooltip="New note"
              onClick={() => setActiveFileId(WORKSPACE_FILES[0].id)}
            />
          </Stack>

          {/* Scrollable file list */}
          <nav
            aria-label="Notes"
            style={{
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
              padding: '6px 8px',
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {WORKSPACE_FILES.map((file) => {
              const isActive = file.id === activeFileId;
              const isHovered = hoveredId === file.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setActiveFileId(file.id)}
                  onMouseEnter={() => setHoveredId(file.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  aria-current={isActive ? 'page' : undefined}
                  style={{
                    width: '100%',
                    height: 30,
                    minHeight: 30,
                    padding: '0 10px',
                    borderRadius: 6,
                    border: 'none',
                    background: isActive
                      ? 'var(--surface-active-item)'
                      : isHovered
                        ? 'var(--surface-hover)'
                        : 'transparent',
                    color: isActive
                      ? 'var(--text-primary)'
                      : 'var(--text-secondary)',
                    fontFamily: 'var(--font-sans)',
                    fontSize: 13,
                    fontWeight: isActive ? 500 : 400,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    textAlign: 'left',
                    cursor: 'pointer',
                    flexShrink: 0,
                    transition:
                      'background-color 120ms var(--ease-calm), color 120ms var(--ease-calm)',
                  }}
                >
                  {isActive ? (
                    <span
                      aria-hidden="true"
                      style={{
                        width: 5,
                        height: 5,
                        borderRadius: '50%',
                        background: 'var(--accent-sage)',
                        marginLeft: 4,
                        marginRight: 4,
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <FileText
                      size={13}
                      strokeWidth={1.65}
                      style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}
                    />
                  )}

                  <span
                    style={{
                      flex: 1,
                      minWidth: 0,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {file.name}
                  </span>

                  {file.linkedSource ? (
                    <Link2
                      size={13}
                      strokeWidth={1.65}
                      aria-label={`Linked to ${file.linkedSource}`}
                      style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}
                    />
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Pinned 40px footer */}
          <footer
            style={{
              height: 40,
              minHeight: 40,
              padding: '0 8px 0 12px',
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexShrink: 0,
            }}
          >
            <span
              style={{
                fontSize: 11.5,
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {activeFile.linkedSource ? 'Syncing .js comments' : 'Local folder'}
            </span>

            <IconButton
              label={
                themeMode === 'dark'
                  ? 'Switch to Warm Stone Paper'
                  : 'Switch to Dark Stone'
              }
              icon={
                themeMode === 'dark' ? (
                  <Sun size={14} strokeWidth={1.75} />
                ) : (
                  <Moon size={14} strokeWidth={1.75} />
                )
              }
              variant="ghost"
              size="sm"
              tooltip={
                themeMode === 'dark'
                  ? 'Warm Stone Paper'
                  : 'Dark Stone'
              }
              onClick={toggleTheme}
            />
          </footer>
        </Stack>
      </aside>

      {/* Draggable sidebar resize edge (double-click resets to 230px) */}
      {sidebarOpen ? (
        <hr
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Drag to resize sidebar · Double-click to reset"
          className="drift-resize-handle"
          data-dragging={isDragging ? 'true' : 'false'}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={handleResizeKeyDown}
          style={{ marginBlock: 0, height: '100%' }}
        />
      ) : null}
    </>
  );
};
