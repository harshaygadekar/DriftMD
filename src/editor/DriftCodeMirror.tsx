import React, { useEffect, useRef } from 'react';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ThemeMode } from '../theme/driftTheme';
import { useEditorStore } from '../store/editorStore';
import {
  buildSyntaxHighlightExtension,
  createDriftExtensions,
  driftExternalSyncAnnotation,
  highlightCompartment,
  setThemeModeEffect,
} from './driftExtension';
import { findBlocks } from './idleStateMachine';

export interface EditorHandle {
  editorRef: React.RefObject<EditorView | null>;
}

interface DriftCodeMirrorProps extends EditorHandle {
  mode: 'flow' | 'raw';
  fileId?: string | null;
  value: string;
  themeMode: ThemeMode;
  onChange: (nextValue: string) => void;
}

export const DriftCodeMirror: React.FC<DriftCodeMirrorProps> = ({
  editorRef: viewRef,
  mode,
  fileId = null,
  value: documentText,
  themeMode,
  onChange,
}) => {
  // Match CodeMirror's line endings before computing offsets or comparing external edits.
  const value = documentText.replace(/\r\n?/g, '\n');
  const containerRef = useRef<HTMLElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;
  const themeModeRef = useRef(themeMode);
  themeModeRef.current = themeMode;
  const prevFileIdRef = useRef<string | null>(fileId);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const didSwitchFile = prevFileIdRef.current !== fileId;
    prevFileIdRef.current = fileId;
    if (didSwitchFile) {
      useEditorStore.getState().dismissUndoBanner();
    }

    const docText = valueRef.current;
    // Place initial cursor inside the last block (active raw block) in Flow mode so
    // settled Markdown renders above and the active raw block sits recessed below on load.
    const blocks = findBlocks(docText);
    const titleOnly = mode === 'flow' && /^# [^\n]+\n\n$/.test(docText);
    const initialAnchor = titleOnly
      ? docText.length
      : mode === 'flow' && blocks.length > 0
        ? blocks[blocks.length - 1].to
        : 0;

    const state = EditorState.create({
      doc: docText,
      selection: { anchor: initialAnchor },
      extensions: createDriftExtensions({
        mode,
        initialTheme: themeModeRef.current,
        onDocChange: (next) => onChangeRef.current(next),
        getView: () => viewRef.current,
      }),
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate cleanly when switching between Flow/Raw modes or between notes so
    // CM6 undo history, idle state machine, and settled block state never leak across files.
  }, [mode, fileId, viewRef]);

  // Sync external document updates (e.g., watcher sync or async file load) without leaking into undo history.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: [
          driftExternalSyncAnnotation.of(true),
          Transaction.addToHistory.of(false),
        ],
      });
    }
  }, [value]);

  // Propagate Dark Stone / Warm Stone Paper theme swaps into syntax highlighting & settled Shiki cards.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const effects = [
      highlightCompartment.reconfigure(buildSyntaxHighlightExtension(themeMode)),
      ...(mode === 'flow' ? [setThemeModeEffect.of(themeMode)] : []),
    ];
    view.dispatch({ effects });
  }, [themeMode, mode]);

  return (
    <section
      ref={containerRef}
      aria-label={mode === 'flow' ? 'DriftMD Flow Editor' : 'DriftMD Raw Markdown Editor'}
      className={mode === 'flow' ? 'drift-cm-host drift-cm-host--flow' : 'drift-cm-host drift-cm-host--raw'}
    />
  );
};
