import { reviewHeading } from '../utils/headingPreview';
import React, { useEffect, useRef, useState } from 'react';
import { Link2, Unlink, FileCode2, BookOpen } from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { renderMarkdownToDom } from '../editor/markdownWidgets';
import {
  getCachedHighlightedHtml,
  highlightCodeToHtml,
} from '../editor/shikiHighlighter';
import { useEditorStore } from '../store/editorStore';
import {
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  useUiStore,
} from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { ThemeMode } from '../theme/driftTheme';
import { formatLineEndingLabel } from '../utils/lineEndings';
import { applySyncRegionUpdate, parseSyncRegion } from '../utils/syncRegion';
import { invokeConvertDocument } from '../utils/tauriIpc';

function inferSourceLang(filename: string | null): string | undefined {
  if (!filename) return undefined;
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return undefined;
  return filename.slice(dot + 1).toLowerCase() || undefined;
}

interface ShikiSourcePaneProps {
  code: string;
  filename: string | null;
  themeMode: ThemeMode;
}

const ShikiSourcePane: React.FC<ShikiSourcePaneProps> = ({
  code,
  filename,
  themeMode,
}) => {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const lang = inferSourceLang(filename);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const applyHtml = (html: string) => {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const pre = doc.body.querySelector('pre');
      if (pre) {
        // Shiki separates spans with newlines; block-level lines already break.
        pre.querySelector('code')?.childNodes.forEach((node) => {
          if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) node.remove();
        });
        host.replaceChildren(pre);
      }
    };

    const cached = getCachedHighlightedHtml(code, lang, themeMode);
    if (cached) {
      applyHtml(cached);
      return;
    }

    // Immediate plain <pre class="shiki"> fallback before Shiki resolves
    const pre = document.createElement('pre');
    pre.className = 'shiki';
    const codeEl = document.createElement('code');
    const lines = code.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const lineSpan = document.createElement('span');
      lineSpan.className = 'line';
      lineSpan.textContent = line || ' ';
      codeEl.appendChild(lineSpan);
    }
    pre.appendChild(codeEl);
    host.replaceChildren(pre);

    let cancelled = false;
    void highlightCodeToHtml(code, lang, themeMode).then((html) => {
      if (cancelled || !html) return;
      applyHtml(html);
    });

    return () => {
      cancelled = true;
    };
  }, [code, lang, themeMode]);

  return (
    <span
      ref={hostRef}
      className="drift-split-shiki"
      style={{
        display: 'block',
        flex: 1,
        minWidth: 0,
        padding: '16px 18px 64px 0',
      }}
    />
  );
};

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
  const watchedSourceLineEnding = useWorkspaceStore((s) => s.watchedSourceLineEnding);
  const sourceConflict = useWorkspaceStore((s) => s.sourceConflict);
  const isResolvingSourceConflict = useWorkspaceStore((s) => s.isResolvingSourceConflict);
  const linkSourceFile = useWorkspaceStore((s) => s.linkSourceFile);
  const insertLinkedSyncSection = useWorkspaceStore((s) => s.insertLinkedSyncSection);
  const updateWatchedSourceContent = useWorkspaceStore((s) => s.updateWatchedSourceContent);
  const resolveSourceConflictReload = useWorkspaceStore((s) => s.resolveSourceConflictReload);
  const resolveSourceConflictOverwrite = useWorkspaceStore((s) => s.resolveSourceConflictOverwrite);
  const resolveSourceConflictDiscard = useWorkspaceStore((s) => s.resolveSourceConflictDiscard);

  const [isSplitDragging, setIsSplitDragging] = useState(false);
  const [isEditingSource, setIsEditingSource] = useState(false);

  const splitContainerRef = useRef<HTMLElement | null>(null);
  const splitCleanupRef = useRef<(() => void) | null>(null);
  const editTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editSeqRef = useRef(0);

  const activeFile = files.find((f) => f.id === activeFileId) ?? files[0] ?? null;

  useEffect(() => {
    setIsEditingSource(false);
    return () => {
      editSeqRef.current++;
      if (editTimerRef.current !== null) clearTimeout(editTimerRef.current);
    };
  }, [activeFileId, watchedSourcePath]);

  useEffect(() => {
    const editor = useEditorStore.getState();
    let undo: { before: string; after: string } | null = null;
    const apply = (text: string) => {
      editor.setDocumentText(text);
      useWorkspaceStore.getState().scheduleAutoSave(text);
    };
    const format = async (polish = false) => {
      const state = useEditorStore.getState();
      const before = state.documentText;
      if (!before.trim()) return;
      const seq = ++editSeqRef.current;
      const config = state.getConversionConfig();
      if (polish) config.engineMode = 'local_ollama';
      try {
        const result = await invokeConvertDocument(before, config, state.languageHint);
        if (seq !== editSeqRef.current || useEditorStore.getState().documentText !== before) return;
        const res = await reviewHeading(before, result);
        if (seq !== editSeqRef.current || useEditorStore.getState().documentText !== before) return;
        if (res.detectedLanguage) editor.setDetectedLanguage(res.detectedLanguage);
        if (res.changed) {
          apply(res.markdown);
          undo = { before, after: res.markdown };
          editor.showUndoBanner(1);
        }
        editor.showStatusNote(res.fallbackNote ?? (res.changed ? 'Formatted note' : 'No changes needed'));
      } catch {
        if (seq === editSeqRef.current) editor.showStatusNote('Formatting failed · note unchanged');
      }
    };
    editor.registerEditorActions({
      forceConvert: () => editor.showStatusNote('Select a block in Flow or use Format note'),
      formatDocument: () => format(),
      undoFormat: () => {
        if (!undo || undo.after !== useEditorStore.getState().documentText) return false;
        apply(undo.before);
        undo = null;
        return true;
      },
      applyScopedEdit: (nextText: string) => {
        const before = useEditorStore.getState().documentText;
        if (before === nextText) return true;
        apply(nextText);
        undo = { before, after: nextText };
        editor.showUndoBanner(1);
        return true;
      },
    });
    const invalidateUndo = () => {
      if (!undo) return;
      undo = null;
      editor.dismissUndoBanner();
    };
    const unsubscribeWorkspace = useWorkspaceStore.subscribe((next, prev) => {
      // A new source revision can produce identical Markdown.
      if (next.lastWatchSyncAt !== prev.lastWatchSyncAt) {
        editSeqRef.current++;
        invalidateUndo();
      }
    });
    const unsubscribe = useEditorStore.subscribe((next, prev) => {
      if (next.documentText !== prev.documentText) {
        editSeqRef.current++;
        invalidateUndo();
      }
      if (next.aiPolishRequestId !== prev.aiPolishRequestId) void format(true);
    });
    return () => {
      unsubscribeWorkspace();
      unsubscribe();
      editor.registerEditorActions(null);
      editor.dismissUndoBanner();
    };
  }, [activeFileId, watchedSourcePath]);

  useEffect(() => {
    return () => {
      splitCleanupRef.current?.();
      if (editTimerRef.current !== null) {
        clearTimeout(editTimerRef.current);
      }
      document.body.removeAttribute('data-resizing');
    };
  }, []);

  const handleSourceEdit = (nextContent: string) => {
    updateWatchedSourceContent(nextContent);
    if (editTimerRef.current !== null) {
      clearTimeout(editTimerRef.current);
    }
    const seq = ++editSeqRef.current;
    const langHint = inferSourceLang(watchedSourceName);

    editTimerRef.current = setTimeout(() => {
      editTimerRef.current = null;
      const editorState = useEditorStore.getState();
      if (seq !== editSeqRef.current || editorState.pauseLocked ||
          !editorState.autoFormatEnabled || editorState.isManualMode) return;
      void invokeConvertDocument(
        nextContent,
        { ...editorState.getConversionConfig(), engineMode: 'local_instant' },
        langHint,
      ).then((res) => {
        if (seq !== editSeqRef.current) return;
        const current = useEditorStore.getState();
        const ws = useWorkspaceStore.getState();
        if (
          current.pauseLocked ||
          ws.noteConflict ||
          ws.sourceConflict ||
          current.documentText !== editorState.documentText ||
          ws.watchedSourceContent !== nextContent
        ) {
          return;
        }
        // Only update an explicit, unambiguous, unedited sync region — never replace the whole note.
        if (ws.watchedSourceName) {
          const update = applySyncRegionUpdate(
            current.documentText,
            ws.watchedSourceName,
            res.markdown,
            'lf',
          );
          if (update.status === 'updated' && update.changed) {
            if (!current.applyScopedEdit(update.note)) {
              current.setDocumentText(update.note);
              ws.scheduleAutoSave(update.note);
            }
          }
        }
        if (res.fallbackNote) current.showStatusNote(res.fallbackNote);
      }).catch(() => {
        if (seq === editSeqRef.current) editorState.showStatusNote('Source preview failed');
      });
    }, 250);
  };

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

  const syncRegionState = parseSyncRegion(documentText);
  const canInsertSyncSection = Boolean(watchedSourceName && syncRegionState.status === 'none');

  const sourceText = watchedSourceContent ?? '';
  const sourceLines = watchedSourceContent !== null
    ? sourceText.replace(/\r\n/g, '\n').split('\n')
    : [];

  return (
    <main
      className="drift-comparison"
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
            <FileCode2 size={16} aria-hidden="true" />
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

            {canInsertSyncSection ? (
              <Button
                label="Insert synced section"
                variant="ghost"
                size="sm"
                onClick={() => void insertLinkedSyncSection()}
              />
            ) : null}

            {watchedSourceName ? (
              <button
                type="button"
                className="drift-split-mode-toggle"
                aria-pressed={isEditingSource}
                aria-label={isEditingSource ? 'Finish editing source file' : 'Edit source file'}
                onClick={() => setIsEditingSource((prev) => !prev)}
              >
                {isEditingSource ? 'Done' : 'Edit'}
              </button>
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
              UTF-8 · {formatLineEndingLabel(watchedSourceLineEnding)}
            </span>
          </Stack>
        </Stack>

        {sourceConflict ? (
          <Banner
            status="warning"
            title={
              sourceConflict.reason === 'deleted'
                ? `${sourceConflict.fileName} was deleted on disk`
                : `${sourceConflict.fileName} changed on disk`
            }
            description={
              sourceConflict.staleNotice ??
              sourceConflict.diskError ??
              (sourceConflict.reason === 'deleted'
                ? 'Your source edits were paused because the file was removed outside DriftMD.'
                : 'Your source edits were paused to avoid overwriting external changes.')
            }
            container="section"
            endContent={
              <Stack direction="horizontal" vAlign="center" gap={2}>
                {sourceConflict.reason === 'deleted' || sourceConflict.diskContent === null ? (
                  <Button
                    label="Discard edit"
                    variant="secondary"
                    size="sm"
                    isDisabled={isResolvingSourceConflict}
                    onClick={() => void resolveSourceConflictDiscard()}
                  />
                ) : (
                  <Button
                    label="Reload source from disk"
                    variant="secondary"
                    size="sm"
                    isDisabled={isResolvingSourceConflict}
                    onClick={() => void resolveSourceConflictReload()}
                  />
                )}
                <Button
                  label={
                    sourceConflict.reason === 'deleted'
                      ? 'Recreate source on disk'
                      : 'Overwrite source on disk'
                  }
                  variant="destructive"
                  size="sm"
                  isLoading={isResolvingSourceConflict}
                  onClick={() => void resolveSourceConflictOverwrite()}
                />
              </Stack>
            }
          />
        ) : null}

        {watchedSourceName && (sourceLines.length > 0 || isEditingSource) ? (
          <section className="drift-split-source-wrap" aria-label="Source code">
            <span
              aria-hidden="true"
              className="drift-tabular"
              style={{
                display: 'flex',
                flexDirection: 'column',
                width: 44,
                padding: '16px 12px 64px 10px',
                textAlign: 'right',
                color: 'var(--text-tertiary)',
                userSelect: 'none',
                flexShrink: 0,
                lineHeight: 1.6,
              }}
            >
              {Array.from({ length: Math.max(sourceLines.length, 1) }, (_, idx) => (
                <span key={idx} style={{ minHeight: '1.6em' }}>
                  {idx + 1}
                </span>
              ))}
            </span>

            {isEditingSource ? (
              <textarea
                aria-label="Edit linked source file"
                className="drift-split-source-textarea"
                spellCheck={false}
                rows={Math.max(sourceLines.length, 12)}
                value={sourceText}
                onChange={(e) => handleSourceEdit(e.target.value)}
                style={{ padding: '16px 18px 64px 0' }}
              />
            ) : (
              <ShikiSourcePane
                code={sourceText}
                filename={watchedSourceName}
                themeMode={themeMode}
              />
            )}
          </section>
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
          <BookOpen size={16} aria-hidden="true" />
          <span
            style={{
              flex: 1,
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
