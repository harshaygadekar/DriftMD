import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Stack } from '@astryxdesign/core/Stack';
import {
  RAW_JS_SOURCE_LINES,
  RAW_MARKDOWN_CONTENT,
  SETTLED_DOC,
  WORKSPACE_FILES,
} from '../data/patternsPlaceholder';
import {
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  useUiStore,
} from '../store/uiStore';

interface HoverBlockProps {
  children: React.ReactNode;
  onEditRaw: () => void;
}

const HoverBlock: React.FC<HoverBlockProps> = ({ children, onEditRaw }) => {
  const [hovered, setHovered] = useState(false);

  return (
    <section
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ position: 'relative' }}
    >
      <button
        type="button"
        onClick={onEditRaw}
        style={{
          position: 'absolute',
          top: 2,
          right: 0,
          opacity: hovered ? 1 : 0,
          pointerEvents: hovered ? 'auto' : 'none',
          transition: 'opacity 120ms var(--ease-calm)',
          zIndex: 'var(--z-hover-pill)',
          height: 22,
          padding: '0 8px',
          borderRadius: 5,
          border: '1px solid var(--border-subtle)',
          background: 'var(--surface-popover)',
          color: 'var(--text-secondary)',
          fontFamily: 'var(--font-sans)',
          fontSize: 11,
          fontWeight: 500,
          cursor: 'pointer',
        }}
      >
        Edit Raw
      </button>
      {children}
    </section>
  );
};

interface SettledPreviewProps {
  onEditRaw: () => void;
}

const SettledMarkdownPreview: React.FC<SettledPreviewProps> = ({ onEditRaw }) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyCode = () => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(SETTLED_DOC.codeBlock.code).catch(() => {});
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1500);
  };

  return (
    <article className="drift-prose" style={{ margin: 0 }}>
      <HoverBlock onEditRaw={onEditRaw}>
        <h2 style={{ marginTop: 0 }}>{SETTLED_DOC.sectionHeading}</h2>
      </HoverBlock>

      <HoverBlock onEditRaw={onEditRaw}>
        <h3>{SETTLED_DOC.subsectionHeading}</h3>
      </HoverBlock>

      <HoverBlock onEditRaw={onEditRaw}>
        <p>
          {SETTLED_DOC.proseSegments.map((seg, idx) =>
            seg.type === 'code' ? (
              <code key={idx} className="drift-inline-code">
                {seg.value}
              </code>
            ) : (
              <React.Fragment key={idx}>{seg.value}</React.Fragment>
            ),
          )}
        </p>
      </HoverBlock>

      <HoverBlock onEditRaw={onEditRaw}>
        <section className="drift-code-card" aria-label="JavaScript code block">
          <Stack
            direction="horizontal"
            hAlign="between"
            vAlign="center"
            className="drift-code-card-header"
          >
            <span>{SETTLED_DOC.codeBlock.language}</span>
            <button
              type="button"
              onClick={handleCopyCode}
              aria-label={copied ? 'Copied code' : 'Copy code'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 22,
                padding: '0 6px',
                borderRadius: 4,
                border: 'none',
                background: 'transparent',
                color: copied ? 'var(--accent-sage)' : 'var(--text-secondary)',
                fontFamily: 'var(--font-sans)',
                fontSize: 11,
                cursor: 'pointer',
              }}
            >
              {copied ? (
                <>
                  <Check size={13} strokeWidth={2} />
                  <span>Copied</span>
                </>
              ) : (
                <Copy size={13} strokeWidth={1.75} />
              )}
            </button>
          </Stack>
          <pre>
            <code>{SETTLED_DOC.codeBlock.code}</code>
          </pre>
        </section>
      </HoverBlock>

      <HoverBlock onEditRaw={onEditRaw}>
        <section className="drift-table-wrap" aria-label="Token reference table">
          <table>
            <thead>
              <tr>
                <th style={{ width: 120 }}>{SETTLED_DOC.arrowTable.columns[0]}</th>
                <th>{SETTLED_DOC.arrowTable.columns[1]}</th>
              </tr>
            </thead>
            <tbody>
              {SETTLED_DOC.arrowTable.rows.map((row) => (
                <tr key={row.token}>
                  <td>
                    <code className="drift-inline-code">{row.token}</code>
                  </td>
                  <td>{row.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </HoverBlock>
    </article>
  );
};

export const MainCanvas: React.FC = () => {
  const viewMode = useUiStore((s) => s.viewMode);
  const setViewMode = useUiStore((s) => s.setViewMode);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const setSplitRatio = useUiStore((s) => s.setSplitRatio);
  const resetSplitRatio = useUiStore((s) => s.resetSplitRatio);
  const activeFileId = useUiStore((s) => s.activeFileId);
  const activeRawText = useUiStore((s) => s.activeRawText);
  const setActiveRawText = useUiStore((s) => s.setActiveRawText);
  const settlingRemainingSec = useUiStore((s) => s.settlingRemainingSec);
  const idleTimeoutSec = useUiStore((s) => s.idleTimeoutSec);
  const autoFormatEnabled = useUiStore((s) => s.autoFormatEnabled);
  const pauseLocked = useUiStore((s) => s.pauseLocked);
  const isManualMode = useUiStore((s) => s.isManualMode);

  const [rawMarkdown, setRawMarkdown] = useState(RAW_MARKDOWN_CONTENT);
  const [isSplitDragging, setIsSplitDragging] = useState(false);

  const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rawEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const splitContainerRef = useRef<HTMLElement | null>(null);
  const splitCleanupRef = useRef<(() => void) | null>(null);

  const activeFile =
    WORKSPACE_FILES.find((f) => f.id === activeFileId) ?? WORKSPACE_FILES[0];

  // Auto-size the Flow active raw block textarea so scrolling stays on the main canvas.
  useEffect(() => {
    const el = activeTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [activeRawText, viewMode]);

  // Auto-size the Raw mode textarea so scrolling stays smoothly on <main> without double scrollbars.
  useEffect(() => {
    const el = rawEditorRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(540, el.scrollHeight)}px`;
  }, [rawMarkdown, viewMode]);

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

  const showHairline = autoFormatEnabled && !isManualMode;
  const settleProgress =
    idleTimeoutSec > 0
      ? Math.min(1, Math.max(0.08, (idleTimeoutSec - settlingRemainingSec) / idleTimeoutSec))
      : 0.6;

  const statusMicroLabel = pauseLocked
    ? 'Paused'
    : !autoFormatEnabled || isManualMode
      ? 'Manual'
      : `Settling in ${settlingRemainingSec}s…`;

  const handleEditRaw = () => {
    setViewMode('raw', window.innerWidth);
  };

  if (viewMode === 'split') {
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
                  background: pauseLocked
                    ? 'var(--state-paused)'
                    : 'var(--accent-sage)',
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
                {activeFile.linkedSource ?? activeFile.name} · Linked
              </span>
            </Stack>
            <span
              className="drift-mono"
              style={{ fontSize: 11, color: 'var(--text-tertiary)', flexShrink: 0 }}
            >
              UTF-8 · LF
            </span>
          </Stack>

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
            {RAW_JS_SOURCE_LINES.map((line, index) => (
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

        {/* Right pane: Live Markdown preview */}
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
              {activeFile.name}
            </span>
            <span
              className="drift-tabular"
              style={{
                fontSize: 11,
                color: pauseLocked
                  ? 'var(--state-paused)'
                  : 'var(--text-tertiary)',
                flexShrink: 0,
              }}
            >
              Live preview · {statusMicroLabel}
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
            <SettledMarkdownPreview onEditRaw={handleEditRaw} />
          </Stack>
        </section>
      </main>
    );
  }

  if (viewMode === 'raw') {
    return (
      <main
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          height: '100%',
          overflowY: 'auto',
          overflowX: 'hidden',
          background: 'var(--surface-canvas)',
        }}
      >
        <Stack
          direction="vertical"
          style={{
            maxWidth: 720,
            width: '100%',
            minHeight: '100%',
            margin: '0 auto',
            padding: '44px 40px 120px',
          }}
        >
          <textarea
            ref={rawEditorRef}
            aria-label="Raw Markdown editor"
            value={rawMarkdown}
            onChange={(e) => setRawMarkdown(e.target.value)}
            spellCheck={false}
            className="drift-mono drift-bare-input"
            style={{
              width: '100%',
              minHeight: 540,
              border: 'none',
              outline: 'none',
              resize: 'none',
              overflow: 'hidden',
              background: 'transparent',
              color: 'var(--text-primary)',
              fontSize: 13.5,
              lineHeight: 1.7,
              padding: 0,
              display: 'block',
            }}
          />
        </Stack>
      </main>
    );
  }

  // Default: Flow mode
  return (
    <main
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        background: 'var(--surface-canvas)',
      }}
    >
      <Stack
        direction="vertical"
        style={{
          maxWidth: 720,
          width: '100%',
          margin: '0 auto',
          padding: '44px 40px 120px',
        }}
      >
        <SettledMarkdownPreview onEditRaw={handleEditRaw} />

        {/* Active raw typing block */}
        <section
          aria-label="Active raw note block"
          style={{ marginTop: 28, position: 'relative' }}
        >
          <Stack
            direction="horizontal"
            hAlign="end"
            style={{
              marginBottom: 6,
              paddingRight: 2,
            }}
          >
            <span
              className="drift-settle-label drift-tabular"
              style={{
                color: pauseLocked
                  ? 'var(--state-paused)'
                  : 'var(--text-tertiary)',
              }}
            >
              {statusMicroLabel}
            </span>
          </Stack>

          <section className="drift-raw-block">
            {showHairline ? (
              <span
                aria-hidden="true"
                className="drift-settling-hairline"
                style={
                  {
                    '--settle-progress': settleProgress,
                    background: pauseLocked
                      ? 'var(--state-paused)'
                      : 'var(--accent-sage)',
                  } as React.CSSProperties
                }
              />
            ) : null}

            <textarea
              ref={activeTextareaRef}
              aria-label="Active raw note text"
              className="drift-bare-input"
              value={activeRawText}
              onChange={(e) => setActiveRawText(e.target.value)}
              spellCheck={false}
              rows={4}
              style={{
                width: '100%',
                border: 'none',
                outline: 'none',
                resize: 'none',
                background: 'transparent',
                color: 'var(--text-primary)',
                fontFamily: 'inherit',
                fontSize: 'inherit',
                lineHeight: 'inherit',
                padding: 0,
                overflow: 'hidden',
                display: 'block',
              }}
            />
          </section>
        </section>
      </Stack>
    </main>
  );
};
