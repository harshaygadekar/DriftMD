import type { EditorHandle } from '../editor/DriftCodeMirror';
import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Waves,
  Search,
  FolderOpen,
  Link2,
  Moon,
  Pencil,
  Plus,
  Sun,
  Trash2,
} from 'lucide-react';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Outline } from './Outline';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Stack } from '@astryxdesign/core/Stack';
import {
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  useUiStore,
} from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';

export const Sidebar: React.FC<EditorHandle> = ({ editorRef }) => {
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

  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const matches = files.filter((file) => file.name.toLowerCase().includes(query));
  useEffect(() => setFilter(''), [folderName, activeFileId]);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);
  const [newNoteName, setNewNoteName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  const newInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const newNoteCancelledRef = useRef(false);
  const renameCancelledRef = useRef(false);
  const newNoteSubmittedRef = useRef(false);
  const renameSubmittedRef = useRef(false);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      document.body.removeAttribute('data-resizing');
    };
  }, []);

  useEffect(() => {
    if (creatingNote) {
      newNoteCancelledRef.current = false;
      newNoteSubmittedRef.current = false;
      window.requestAnimationFrame(() => newInputRef.current?.focus());
    }
  }, [creatingNote]);

  useEffect(() => {
    if (renamingId) {
      renameCancelledRef.current = false;
      renameSubmittedRef.current = false;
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
    if (newNoteCancelledRef.current) {
      newNoteCancelledRef.current = false;
      return;
    }
    if (newNoteSubmittedRef.current) return;
    newNoteSubmittedRef.current = true;
    const trimmed = newNoteName.trim();
    setCreatingNote(false);
    setNewNoteName('');
    if (trimmed) {
      await createNewNote(trimmed);
    }
  };

  const submitRename = async (fileId: string) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    if (renameSubmittedRef.current) return;
    renameSubmittedRef.current = true;
    const trimmed = renameValue.trim();
    setRenamingId(null);
    setRenameValue('');
    if (trimmed) {
      await renameNote(fileId, trimmed);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete || isDeleting) return;
    const targetId = pendingDelete.id;
    setIsDeleting(true);
    try {
      await deleteNote(targetId);
    } finally {
      setIsDeleting(false);
      setPendingDelete(null);
    }
  };

  const footerStatusText = watchedSourceName
    ? `Watching ${watchedSourceName}`
    : isDemoWorkspace
      ? 'Demo workspace'
      : saveStatus === 'conflict'
        ? 'Conflict · Save paused'
        : saveStatus === 'error'
          ? 'Save failed · Unsaved'
          : saveStatus === 'saving'
            ? 'Saving…'
            : saveStatus === 'unsaved'
              ? 'Unsaved edits'
              : 'Saved locally';

  return (
    <>
      <aside
        aria-label="Workspace files"
        aria-hidden={!sidebarOpen ? true : undefined}
        inert={!sidebarOpen ? true : undefined}
        className="drift-sidebar"
        data-dragging={isDragging ? 'true' : 'false'}
        style={{
          width: sidebarOpen ? sidebarWidth : 0,
          minWidth: sidebarOpen ? sidebarWidth : 0,
          height: '100%',
          minHeight: 0,
          opacity: sidebarOpen ? 1 : 0,
          visibility: sidebarOpen ? 'visible' : 'hidden',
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
          <Stack padding={3} gap={3} style={{ flexShrink: 0 }}>
            <Stack direction="horizontal" vAlign="center" gap={2}>
              <Waves size={23} color="var(--accent-sage)" />
              <strong className="drift-brand">DriftMD</strong>
              <IconButton
                label="Open folder"
                icon={<FolderOpen size={16} />}
                variant="ghost"
                size="sm"
                tooltip="Open a folder · Ctrl+O"
                onClick={() => void openFolderDialog()}
              />
            </Stack>
            <Button
              label="New note"
              variant="primary"
              icon={<Plus size={16} />}
              width="100%"
              size="sm"
              onClick={() => {
                setFilter('');
                setCreatingNote(true);
                setNewNoteName('');
                newInputRef.current?.focus();
              }}
            />
            <TextInput
              label="Filter notes"
              isLabelHidden
              placeholder="Filter notes…"
              startIcon={<Search size={14} />}
              value={filter}
              onChange={setFilter}
              size="sm"
              hasClear
              onKeyDown={(event) => {
                if (event.key === 'Escape') setFilter('');
                if (event.key === 'Enter' && matches.length && !event.nativeEvent.isComposing) {
                  void selectFile(matches[0].id);
                  setFilter('');
                }
              }}
            />
            <Stack direction="horizontal" gap={2} vAlign="center">
              <strong className="drift-section-label" title={folderName}>{folderName}</strong>
              <Text type="supporting" aria-live="polite">{matches.length}</Text>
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
                      e.preventDefault();
                      e.stopPropagation();
                      newNoteCancelledRef.current = true;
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

            {files.length > 0 && !matches.length && (
              <Stack padding={2} gap={2}>
                <Text type="supporting">No matching notes</Text>
                <Button label="Clear filter" size="sm" variant="secondary" onClick={() => setFilter('')} />
              </Stack>
            )}

            {matches.map((file) => {
              const isActive = file.id === activeFileId;
              const isHovered = hoveredId === file.id;
              const isFocusedWithin = focusedRowId === file.id;
              const showActions = isHovered || isFocusedWithin;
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
                          e.preventDefault();
                          e.stopPropagation();
                          renameCancelledRef.current = true;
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
                  className="drift-file-row"
                  onMouseEnter={() => setHoveredId(file.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onFocus={() => setFocusedRowId(file.id)}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setFocusedRowId((prev) => (prev === file.id ? null : prev));
                    }
                  }}
                  style={{
                    width: '100%',
                    height: 32,
                    minHeight: 32,
                    borderRadius: 6,
                    background: isActive
                      ? 'var(--accent-sage-soft)'
                      : showActions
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
                    title={file.name}
                    onClick={() => void selectFile(file.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'F2') {
                        e.preventDefault();
                        setRenamingId(file.id);
                        setRenameValue(file.name);
                      }
                    }}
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
                      <Text aria-hidden="true" className="drift-active-dot"> </Text>
                    ) : (
                      <FileText size={15} style={{ flexShrink: 0 }} />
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

                    {file.linkedSource && !showActions ? (
                      <Link2
                        size={13}
                        strokeWidth={1.65}
                        aria-label={`Linked to ${file.linkedSource}`}
                        style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}
                      />
                    ) : null}
                  </button>

                  <Stack
                    direction="horizontal"
                    vAlign="center"
                    gap={0.5}
                    className="drift-file-row-actions"
                    style={{
                      flexShrink: 0,
                      width: showActions ? 'auto' : 0,
                      overflow: showActions ? 'visible' : 'hidden',
                    }}
                  >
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
                        setPendingDelete({ id: file.id, name: file.name });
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
                </span>
              );
            })}
          </nav>

          {sidebarOpen && activeFileId && (
            <Outline key={activeFileId} editorRef={editorRef} />
          )}

          {isDemoWorkspace && (
            <Stack className="drift-demo" padding={3} gap={1}>
              <svg className="drift-waves" viewBox="0 0 220 40" aria-hidden="true">
                {Array.from({ length: 10 }, (_, i) => (
                  <path key={i} d={`M-5 ${12+i*3} C65 ${-20+i*5} 90 ${65-i*3} 150 ${24+i} S206 ${8+i*2} 230 ${4+i*3}`} />
                ))}
              </svg>
              <Text type="label">Trying DriftMD?</Text>
              <Text type="supporting">Demo notes reset on restart. Open a folder to save your work.</Text>
              <Button label="Choose local folder" variant="secondary" size="sm"
                icon={<FolderOpen size={14} />} onClick={() => void openFolderDialog()} />
            </Stack>
          )}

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

      {/* Calm confirmation dialog before moving a note to OS Trash */}
      <Dialog
        isOpen={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setPendingDelete(null);
        }}
        width={400}
        padding={0}
        purpose="info"
      >
        <Layout
          header={
            <Stack paddingInline={5} paddingBlockStart={4} paddingBlockEnd={1} width="100%">
              <DialogHeader
                title="Delete note"
                hasDivider
                onOpenChange={(open) => {
                  if (!open && !isDeleting) setPendingDelete(null);
                }}
              />
            </Stack>
          }
          content={
            <LayoutContent padding={5}>
              <Text type="supporting" color="secondary">
                {isDemoWorkspace ? (
                  <>
                    Remove{' '}
                    <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                      {pendingDelete?.name ?? 'this note'}
                    </strong>{' '}
                    from this demo workspace? Demo notes are temporary and are not moved to system Trash.
                  </>
                ) : (
                  <>
                    Move{' '}
                    <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                      {pendingDelete?.name ?? 'this note'}
                    </strong>{' '}
                    to Trash? You can restore it from your system Trash or Recycle Bin.
                  </>
                )}
              </Text>
            </LayoutContent>
          }
          footer={
            <LayoutFooter hasDivider padding={3}>
              <Stack direction="horizontal" hAlign="end" vAlign="center" gap={2} width="100%">
                <Button
                  label="Cancel"
                  variant="secondary"
                  size="sm"
                  isDisabled={isDeleting}
                  onClick={() => setPendingDelete(null)}
                />
                <Button
                  label="Delete"
                  variant="destructive"
                  size="sm"
                  isLoading={isDeleting}
                  onClick={() => void confirmDelete()}
                />
              </Stack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
};
