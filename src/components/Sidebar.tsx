import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  FolderOpen,
  Link2,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
} from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Stack } from '@astryxdesign/core/Stack';
import {
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useUiStore,
} from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';

export const Sidebar: React.FC = () => {
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const resetSidebarWidth = useUiStore((s) => s.resetSidebarWidth);
  const themeMode = useUiStore((s) => s.themeMode);
  const toggleTheme = useUiStore((s) => s.toggleTheme);

  const isDemoWorkspace = useWorkspaceStore((s) => s.isDemoWorkspace);
  const folderName = useWorkspaceStore((s) => s.folderName);
  const files = useWorkspaceStore((s) => s.files);
  const activeFileId = useWorkspaceStore((s) => s.activeFileId);
  const saveStatus = useWorkspaceStore((s) => s.saveStatus);
  const watchedSourceName = useWorkspaceStore((s) => s.watchedSourceName);
  const openFolderDialog = useWorkspaceStore((s) => s.openFolderDialog);
  const selectFile = useWorkspaceStore((s) => s.selectFile);
  const createNewNote = useWorkspaceStore((s) => s.createNewNote);
  const renameNote = useWorkspaceStore((s) => s.renameNote);
  const deleteNote = useWorkspaceStore((s) => s.deleteNote);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);
  const [newNoteName, setNewNoteName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const dragCleanupRef = useRef<(() => void) | null>(null);
  const newInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      document.body.removeAttribute('data-resizing');
    };
  }, []);

  useEffect(() => {
    if (creatingNote) {
      window.requestAnimationFrame(() => newInputRef.current?.focus());
    }
  }, [creatingNote]);

  useEffect(() => {
    if (renamingId) {
      window.requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingId]);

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

  const submitNewNote = async () => {
    const trimmed = newNoteName.trim();
    setCreatingNote(false);
    setNewNoteName('');
    if (trimmed) {
      await createNewNote(trimmed);
    }
  };

  const submitRename = async (fileId: string) => {
    const trimmed = renameValue.trim();
    setRenamingId(null);
    setRenameValue('');
    if (trimmed) {
      await renameNote(fileId, trimmed);
    }
  };

  const footerStatusText = watchedSourceName
    ? `Watching ${watchedSourceName}`
    : isDemoWorkspace
      ? 'Demo workspace'
      : saveStatus === 'saving'
        ? 'Saving…'
        : saveStatus === 'unsaved'
          ? 'Unsaved edits'
          : 'Saved locally';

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
            paddingInlineEnd={1.5}
            style={{
              height: 38,
              minHeight: 38,
              borderBottom: '1px solid var(--border-subtle)',
              flexShrink: 0,
            }}
          >
            <span
              title={folderName}
              style={{
                fontSize: 12.5,
                fontWeight: 500,
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
            >
              {folderName}
            </span>

            <Stack direction="horizontal" vAlign="center" gap={0.5} style={{ flexShrink: 0 }}>
              <IconButton
                label="Open folder"
                icon={<FolderOpen size={13} strokeWidth={1.75} />}
                variant="ghost"
                size="sm"
                tooltip="Open folder (Ctrl+O)"
                onClick={() => void openFolderDialog()}
              />
              <IconButton
                label="New note"
                icon={<Plus size={14} strokeWidth={1.75} />}
                variant="ghost"
                size="sm"
                tooltip="New note"
                onClick={() => {
                  setCreatingNote(true);
                  setNewNoteName('');
                }}
              />
            </Stack>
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
            {creatingNote ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitNewNote();
                }}
                style={{ padding: '2px 4px 4px' }}
              >
                <input
                  ref={newInputRef}
                  type="text"
                  value={newNoteName}
                  onChange={(e) => setNewNoteName(e.target.value)}
                  onBlur={() => void submitNewNote()}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setCreatingNote(false);
                      setNewNoteName('');
                    }
                  }}
                  placeholder="note-name.md"
                  aria-label="New note name"
                  style={{
                    width: '100%',
                    height: 28,
                    padding: '0 8px',
                    borderRadius: 6,
                    border: '1px solid var(--accent-sage-border)',
                    background: 'var(--surface-canvas)',
                    color: 'var(--text-primary)',
                    fontFamily: 'var(--font-sans)',
                    fontSize: 12.5,
                  }}
                />
              </form>
            ) : null}

            {files.length === 0 && !creatingNote ? (
              <Stack
                direction="vertical"
                hAlign="center"
                gap={2}
                padding={4}
                style={{ textAlign: 'center', marginTop: 12 }}
              >
                <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                  No .md notes in this folder
                </span>
                <Button
                  label="Create note"
                  variant="secondary"
                  size="sm"
                  onClick={() => setCreatingNote(true)}
                />
              </Stack>
            ) : null}

            {files.map((file) => {
              const isActive = file.id === activeFileId;
              const isHovered = hoveredId === file.id;
              const isRenaming = renamingId === file.id;

              if (isRenaming) {
                return (
                  <form
                    key={file.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitRename(file.id);
                    }}
                    style={{ padding: '1px 4px' }}
                  >
                    <input
                      ref={renameInputRef}
                      type="text"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => void submitRename(file.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setRenamingId(null);
                          setRenameValue('');
                        }
                      }}
                      aria-label={`Rename ${file.name}`}
                      style={{
                        width: '100%',
                        height: 28,
                        padding: '0 8px',
                        borderRadius: 6,
                        border: '1px solid var(--accent-sage-border)',
                        background: 'var(--surface-canvas)',
                        color: 'var(--text-primary)',
                        fontFamily: 'var(--font-sans)',
                        fontSize: 12.5,
                      }}
                    />
                  </form>
                );
              }

              return (
                <span
                  key={file.id}
                  onMouseEnter={() => setHoveredId(file.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  style={{
                    width: '100%',
                    height: 30,
                    minHeight: 30,
                    borderRadius: 6,
                    background: isActive
                      ? 'var(--surface-active-item)'
                      : isHovered
                        ? 'var(--surface-hover)'
                        : 'transparent',
                    display: 'flex',
                    alignItems: 'center',
                    paddingRight: 4,
                    flexShrink: 0,
                    transition: 'background-color 120ms var(--ease-calm)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => void selectFile(file.id)}
                    aria-current={isActive ? 'page' : undefined}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: '100%',
                      padding: '0 6px 0 10px',
                      border: 'none',
                      background: 'transparent',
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

                    {file.linkedSource && !isHovered ? (
                      <Link2
                        size={13}
                        strokeWidth={1.65}
                        aria-label={`Linked to ${file.linkedSource}`}
                        style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}
                      />
                    ) : null}
                  </button>

                  {isHovered ? (
                    <Stack direction="horizontal" vAlign="center" gap={0.5} style={{ flexShrink: 0 }}>
                      <button
                        type="button"
                        aria-label={`Rename ${file.name}`}
                        title="Rename note"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingId(file.id);
                          setRenameValue(file.name);
                        }}
                        style={{
                          width: 22,
                          height: 22,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          border: 'none',
                          borderRadius: 4,
                          background: 'transparent',
                          color: 'var(--text-tertiary)',
                          cursor: 'pointer',
                        }}
                      >
                        <Pencil size={11} strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${file.name}`}
                        title="Delete note"
                        onClick={(e) => {
                          e.stopPropagation();
                          void deleteNote(file.id);
                        }}
                        style={{
                          width: 22,
                          height: 22,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          border: 'none',
                          borderRadius: 4,
                          background: 'transparent',
                          color: 'var(--text-tertiary)',
                          cursor: 'pointer',
                        }}
                      >
                        <Trash2 size={11} strokeWidth={1.75} />
                      </button>
                    </Stack>
                  ) : null}
                </span>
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
              gap: 6,
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={() => void openFolderDialog()}
              title="Open local workspace folder"
              style={{
                border: 'none',
                background: 'transparent',
                padding: 0,
                fontSize: 11.5,
                fontFamily: 'var(--font-sans)',
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              {footerStatusText}
            </button>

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
