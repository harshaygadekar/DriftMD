import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { BookOpen, FileCode2 } from 'lucide-react';
import { Stack } from '@astryxdesign/core/Stack';
import { DriftCodeMirror, type EditorHandle } from '../editor/DriftCodeMirror';
import { setSettledBlockEffect } from '../editor/driftExtension';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import { SplitWatchView } from './SplitWatchView';
import { Starters, WritingTools } from './WritingTools';

const scrollPositionByFile = new Map<string, number>();

export const MainCanvas: React.FC<EditorHandle> = ({ editorRef }) => {
  const themeMode = useUiStore((s) => s.themeMode);
  const viewMode = useUiStore((s) => s.viewMode);

  const documentText = useEditorStore((s) => s.documentText);
  const setDocumentText = useEditorStore((s) => s.setDocumentText);
  const activeFileId = useWorkspaceStore((s) => s.activeFileId);
  const filename = useWorkspaceStore((s) => s.getActiveFile()?.name);
  const scheduleAutoSave = useWorkspaceStore((s) => s.scheduleAutoSave);

  const mainRef = useRef<HTMLElement | null>(null);
  const hasRestoredScrollRef = useRef(false);
  const userScrolledRef = useRef(false);
  const isApplyingScrollRef = useRef(false);
  const fileKey = activeFileId || '__default__';

  // Save scrollTop synchronously BEFORE React detaches <main> (detached nodes report scrollTop === 0).
  useLayoutEffect(() => {
    if (viewMode === 'split') return;
    const el = mainRef.current;
    if (!el) return;

    return () => {
      if (
        el.isConnected &&
        (userScrolledRef.current ||
          el.scrollTop > 0 ||
          (hasRestoredScrollRef.current && el.scrollHeight > el.clientHeight))
      ) {
        scrollPositionByFile.set(fileKey, el.scrollTop);
      }
    };
  }, [viewMode, fileKey]);

  // Restore saved scrollTop AFTER child DriftCodeMirror mounts CM6 and lays out document height.
  useEffect(() => {
    if (viewMode === 'split') return;
    const el = mainRef.current;
    if (!el) return;

    hasRestoredScrollRef.current = false;
    userScrolledRef.current = false;
    const saved = scrollPositionByFile.get(fileKey) ?? 0;

    const applySavedScroll = () => {
      const target = mainRef.current;
      if (!target || userScrolledRef.current) return true;
      const maxScroll = Math.max(0, target.scrollHeight - target.clientHeight);
      if (saved === 0 || maxScroll >= saved) {
        isApplyingScrollRef.current = true;
        target.scrollTop = saved;
        isApplyingScrollRef.current = false;
        hasRestoredScrollRef.current = true;
        return true;
      }
      if (maxScroll > 0) {
        isApplyingScrollRef.current = true;
        target.scrollTop = maxScroll;
        isApplyingScrollRef.current = false;
      }
      return false;
    };

    const doneNow = applySavedScroll();
    let raf1 = 0;
    let raf2 = 0;
    let observer: ResizeObserver | null = null;

    if (!doneNow) {
      raf1 = window.requestAnimationFrame(() => {
        if (!applySavedScroll()) {
          raf2 = window.requestAnimationFrame(() => {
            applySavedScroll();
          });
        }
      });

      if (typeof ResizeObserver !== 'undefined' && el.firstElementChild) {
        observer = new ResizeObserver(() => {
          if (applySavedScroll()) {
            observer?.disconnect();
            observer = null;
          }
        });
        observer.observe(el.firstElementChild);
      }
    }

    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      observer?.disconnect();
    };
  }, [viewMode, fileKey]);

  if (!activeFileId) {
    return (
      <main className="drift-empty">
        <h1>Your first note starts here</h1>
        <p>Choose New note in the sidebar to start writing.</p>
      </main>
    );
  }

  if (viewMode === 'split') {
    return <SplitWatchView />;
  }

  const handleScroll = (e: React.UIEvent<HTMLElement>) => {
    if (isApplyingScrollRef.current || !hasRestoredScrollRef.current) return;
    userScrolledRef.current = true;
    scrollPositionByFile.set(fileKey, e.currentTarget.scrollTop);
  };

  const handleEditorChange = (next: string) => {
    setDocumentText(next);
    scheduleAutoSave(next);
  };

  // Flow & Raw Modes — unified live CodeMirror 6 engine synced to documentText + 500ms auto-save
  return (
    <Stack style={{ flex: 1, minWidth: 0 }}>
      <WritingTools editorRef={editorRef} />
      <main
        ref={mainRef}
        onScroll={handleScroll}
        onPointerDownCapture={() => {
          const ui = useUiStore.getState();
          if (ui.rhythmPopoverOpen) ui.setRhythmPopoverOpen(false);
        }}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          height: '100%',
          overflowY: 'auto',
          overflowX: 'hidden',
          background: 'var(--surface-shell)',
        }}
      >
        <Stack
          className={viewMode === 'raw' ? 'drift-sheet drift-source' : 'drift-sheet'}
          direction="vertical"
          onMouseDown={(e) => {
            if (e.button !== 0 || e.target !== e.currentTarget) return;
            const view = editorRef.current;
            if (!view) return;
            const editorRect = view.dom.getBoundingClientRect();
            if (e.clientY >= editorRect.bottom) {
              e.preventDefault();
              const end = view.state.doc.length;
              view.dispatch({
                selection: { anchor: end },
                effects:
                  viewMode === 'flow'
                    ? [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })]
                    : [],
                scrollIntoView: true,
              });
              view.focus();
            }
          }}
          style={{
            maxWidth: viewMode === 'raw' ? '68rem' : '52rem',
            width: '100%',
            minHeight: 'calc(100% - 3rem)',
            margin: '1.5rem auto',
            padding: '2rem clamp(1rem, 5vw, 4rem) 8rem',
          }}
        >
          <Stack direction="horizontal" vAlign="center" gap={2} className="drift-sheet-label">
            {viewMode === 'raw' ? <FileCode2 size={16} /> : <BookOpen size={16} />}
            {viewMode === 'raw' ? 'Markdown source' : 'Notebook'} · {filename}
          </Stack>
          <DriftCodeMirror
            editorRef={editorRef}
            mode={viewMode === 'raw' ? 'raw' : 'flow'}
            fileId={activeFileId || null}
            value={documentText}
            themeMode={themeMode}
            onChange={handleEditorChange}
          />
          {viewMode === 'flow' && documentText.length < 512 && /^(?:# [^\n]*)?\s*$/.test(documentText) && (
            <Starters editorRef={editorRef} />
          )}
        </Stack>
      </main>
    </Stack>
  );
};
