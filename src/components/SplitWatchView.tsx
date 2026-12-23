import React, { useEffect, useRef, useState } from 'react';
import { Link2, Unlink } from 'lucide-react';
import { Stack } from '@astryxdesign/core/Stack';
import { renderMarkdownToDom } from '../editor/markdownWidgets';
import { useEditorStore } from '../store/editorStore';
import {
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  useUiStore,
} from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { ThemeMode } from '../theme/driftTheme';

interface LivePreviewPaneProps {
  markdown: string;
  themeMode: ThemeMode;
}

const LiveMarkdownPreviewPane: React.FC<LivePreviewPaneProps> = ({
  markdown,
  themeMode,
}) => {
  const hostRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.replaceChildren(renderMarkdownToDom(markdown, themeMode));
  }, [markdown, themeMode]);

  return <section ref={hostRef} aria-label="Rendered Markdown preview" />;
};

export const SplitWatchView: React.FC = () => {
  const themeMode = useUiStore((s) => s.themeMode);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const setSplitRatio = useUiStore((s) => s.setSplitRatio);
  const resetSplitRatio = useUiStore((s) => s.resetSplitRatio);

  const documentText = useEditorStore((s) => s.documentText);
  const pauseLocked = useEditorStore((s) => s.pauseLocked);
  const autoFormatEnabled = useEditorStore((s) => s.autoFormatEnabled);
  const isManualMode = useEditorStore((s) => s.isManualMode);
  const showCountdown = useEditorStore((s) => s.showCountdown);
  const settlingRemainingMs = useEditorStore((s) => s.settlingRemainingMs);

  const files = useWorkspaceStore((s) => s.files);
  const activeFileId = useWorkspaceStore((s) => s.activeFileId);
  const sourceFiles = useWorkspaceStore((s) => s.sourceFiles);
  const watchedSourceName = useWorkspaceStore((s) => s.watchedSourceName);
  const watchedSourcePath = useWorkspaceStore((s) => s.watchedSourcePath);
  const watchedSourceContent = useWorkspaceStore((s) => s.watchedSourceContent);
  const linkSourceFile = useWorkspaceStore((s) => s.linkSourceFile);

  const [isSplitDragging, setIsSplitDragging] = useState(false);

  const splitContainerRef = useRef<HTMLElement | null>(null);
  const splitCleanupRef = useRef<(() => void) | null>(null);

  const activeFile = files.find((f) => f.id === activeFileId) ?? files[0] ?? null;

  useEffect(() => {
    return () => {
      splitCleanupRef.current?.();
      document.body.removeAttribute('data-resizing');
    };
  }, []);

  const handleSplitPointerDown = (e: React.PointerEvent<HTMLHRElement>) => {
    if (e.button !== 0) return;
    const container = splitContainerRef.current;
    if (!container) return;
    e.preventDefault();

    setIsSplitDragging(true);
    document.body.setAttribute('data-resizing', 'col');

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setSplitRatio(pct);
    };

    const stopDragging = () => {
      setIsSplitDragging(false);
      document.body.removeAttribute('data-resizing');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopDragging);
      window.removeEventListener('pointercancel', stopDragging);
      splitCleanupRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopDragging);
    window.addEventListener('pointercancel', stopDragging);
    splitCleanupRef.current = stopDragging;
  };

  const handleSplitKeyDown = (e: React.KeyboardEvent<HTMLHRElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSplitRatio(splitRatio - 2);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSplitRatio(splitRatio + 2);
    } else if (e.key === 'Home') {
      e.preventDefault();
      resetSplitRatio();
    }
  };

  const splitStatusLabel = pauseLocked
    ? 'Paused'
    : !autoFormatEnabled || isManualMode
      ? 'Manual'
      : showCountdown
        ? `Settling in ${Math.max(1, Math.ceil(settlingRemainingMs / 1000))}s…`
        : 'Synced';

  const sourceLines = watchedSourceContent
    ? watchedSourceContent.replace(/\r\n/g, '\n').split('\n')
    : [];

  return (
    <main
      ref={splitContainerRef}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        height: '100%',
        display: 'flex',
        overflow: 'hidden',
        background: 'var(--surface-canvas)',
      }}
    >
      {/* Left pane: Linked source file (draggable 30%–70%) */}
      <section
        aria-label="Linked source file"
        style={{
          flex: `0 0 ${splitRatio}%`,
          minWidth: 0,
          minHeight: 0,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--surface-shell)',
        }}
      >
        <Stack
          direction="horizontal"
          hAlign="between"
          vAlign="center"
          paddingInline={3}
          style={{
            height: 32,
            minHeight: 32,
            borderBottom: '1px solid var(--border-subtle)',
            fontSize: 11.5,
            color: 'var(--text-secondary)',
            flexShrink: 0,
          }}
        >
          <Stack direction="horizontal" vAlign="center" gap={2} style={{ minWidth: 0 }}>
            <span
              aria-hidden="true"
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: watchedSourceName
                  ? pauseLocked
                    ? 'var(--state-paused)'
                    : 'var(--accent-sage)'
                  : 'var(--text-tertiary)',
                flexShrink: 0,
              }}
            />
            <span
              style={{
                color: 'var(--text-primary)',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {watchedSourceName ? `${watchedSourceName} · Linked` : 'No source file linked'}
            </span>
          </Stack>

          <Stack direction="horizontal" vAlign="center" gap={2} style={{ flexShrink: 0 }}>
            {sourceFiles.length > 0 ? (
              <select
                aria-label="Link companion source file"
                value={watchedSourcePath ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  void linkSourceFile(val || null);
                }}
                style={{
                  height: 22,
                  padding: '0 6px',
                  borderRadius: 4,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--surface-canvas)',
                  color: 'var(--text-secondary)',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 11,
                  cursor: 'pointer',
                }}
              >
                <option value="">Unlinked</option>
                {sourceFiles.map((sf) => (
                  <option key={sf.path} value={sf.path}>
                    {sf.name}
                  </option>
                ))}
              </select>
            ) : null}

            {watchedSourcePath ? (
              <button
                type="button"
                aria-label="Unlink source file"
                title="Stop watching linked source"
                onClick={() => void linkSourceFile(null)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 22,
                  height: 22,
                  border: 'none',
                  borderRadius: 4,
                  background: 'transparent',
                  color: 'var(--text-tertiary)',
                  cursor: 'pointer',
                }}
              >
                <Unlink size={12} strokeWidth={1.75} />
              </button>
            ) : null}

            <span
              className="drift-mono"
              style={{ fontSize: 11, color: 'var(--text-tertiary)' }}
            >
              UTF-8 · LF
            </span>
          </Stack>
        </Stack>

        {sourceLines.length > 0 ? (
          <pre
            className="drift-mono"
            style={{
              flex: 1,
              minHeight: 0,
              minWidth: 0,
              margin: 0,
              padding: '20px 18px 80px',
              overflow: 'auto',
              fontSize: 13,
              lineHeight: 1.65,
              color: 'var(--text-primary)',
              background: 'var(--surface-shell)',
            }}
          >
            {sourceLines.map((line, index) => (
              <span
                key={index}
                style={{
                  display: 'flex',
                  gap: 16,
                  minHeight: '1.65em',
                }}
              >
                <span
                  aria-hidden="true"
                  className="drift-tabular"
                  style={{
                    width: 24,
                    textAlign: 'right',
                    color: 'var(--text-tertiary)',
                    userSelect: 'none',
                    flexShrink: 0,
                  }}
                >
                  {index + 1}
                </span>
                <span style={{ whiteSpace: 'pre' }}>{line || ' '}</span>
              </span>
            ))}
          </pre>
        ) : (
          <Stack
            direction="vertical"
            hAlign="center"
            vAlign="center"
            gap={2}
            padding={6}
            style={{ flex: 1, minHeight: 0, textAlign: 'center' }}
          >
            <Link2 size={18} strokeWidth={1.5} style={{ color: 'var(--text-tertiary)' }} />
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Link a{' '}
              <code
                className="drift-mono"
                style={{
                  fontSize: '0.87em',
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: 'var(--surface-inline-code)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                .js
              </code>
              ,{' '}
              <code
                className="drift-mono"
                style={{
                  fontSize: '0.87em',
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: 'var(--surface-inline-code)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                .ts
              </code>
              , or{' '}
              <code
                className="drift-mono"
                style={{
                  fontSize: '0.87em',
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: 'var(--surface-inline-code)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                .py
              </code>{' '}
              file to watch live edits from VS Code.
            </span>
            {sourceFiles.length > 0 ? (
              <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                Select a companion file from the dropdown above.
              </span>
            ) : (
              <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                Open a folder containing source files to enable VS Code Companion Watch Mode.
              </span>
            )}
          </Stack>
        )}
      </section>

      {/* Draggable Split mode center divider */}
      <hr
        aria-orientation="vertical"
        aria-label="Resize split panes"
        aria-valuemin={MIN_SPLIT_RATIO}
        aria-valuemax={MAX_SPLIT_RATIO}
        aria-valuenow={Math.round(splitRatio)}
        tabIndex={0}
        title="Drag to resize panes · Double-click to reset"
        className="drift-resize-handle"
        data-dragging={isSplitDragging ? 'true' : 'false'}
        onPointerDown={handleSplitPointerDown}
        onDoubleClick={resetSplitRatio}
        onKeyDown={handleSplitKeyDown}
        style={{ marginBlock: 0, height: '100%' }}
      />

      {/* Right pane: Live Markdown preview synced to documentText */}
      <section
        aria-label="Live Markdown preview"
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--surface-canvas)',
        }}
      >
        <Stack
          direction="horizontal"
          hAlign="between"
          vAlign="center"
          paddingInline={3}
          style={{
            height: 32,
            minHeight: 32,
            borderBottom: '1px solid var(--border-subtle)',
            fontSize: 11.5,
            color: 'var(--text-secondary)',
            flexShrink: 0,
          }}
        >
          <span
            style={{
              color: 'var(--text-primary)',
              fontWeight: 500,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {activeFile?.name ?? 'untitled.md'}
          </span>
          <span
            className="drift-tabular"
            style={{
              fontSize: 11,
              color: pauseLocked ? 'var(--state-paused)' : 'var(--text-tertiary)',
              flexShrink: 0,
            }}
          >
            Live preview · {splitStatusLabel}
          </span>
        </Stack>

        <Stack
          direction="vertical"
          style={{
            flex: 1,
            minHeight: 0,
            minWidth: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            padding: '28px 32px 96px',
          }}
        >
          <LiveMarkdownPreviewPane markdown={documentText} themeMode={themeMode} />
        </Stack>
      </section>
    </main>
  );
};
