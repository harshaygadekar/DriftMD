import React, { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ThemeMode } from '../theme/driftTheme';
import {
  createDriftExtensions,
  driftExternalSyncAnnotation,
  setThemeModeEffect,
} from './driftExtension';
import { findBlocks } from './idleStateMachine';

interface DriftCodeMirrorProps {
  mode: 'flow' | 'raw';
  value: string;
  themeMode: ThemeMode;
  onChange: (nextValue: string) => void;
}

export const DriftCodeMirror: React.FC<DriftCodeMirrorProps> = ({
  mode,
  value,
  themeMode,
  onChange,
}) => {
  const containerRef = useRef<HTMLElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    // Place initial cursor inside the last block (active raw block) in Flow mode so
    // settled Markdown renders above and the active raw block sits recessed below on load.
    const blocks = findBlocks(value);
    const initialAnchor =
      mode === 'flow' && blocks.length > 0
        ? blocks[blocks.length - 1].to
        : 0;

    const state = EditorState.create({
      doc: value,
      selection: { anchor: initialAnchor },
      extensions: createDriftExtensions({
        mode,
        initialTheme: themeMode,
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
    // Recreate cleanly only when switching between Flow and Raw editor modes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // Sync external document updates (e.g., mode switch or file load) without breaking undo history.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        annotations: [driftExternalSyncAnnotation.of(true)],
      });
    }
  }, [value]);

  // Propagate Dark Stone / Warm Stone Paper theme swaps into settled widgets & Shiki code cards.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || mode !== 'flow') return;
    view.dispatch({
      effects: [setThemeModeEffect.of(themeMode)],
    });
  }, [themeMode, mode]);

  return (
    <section
      ref={containerRef}
      aria-label={mode === 'flow' ? 'DriftMD Flow Editor' : 'DriftMD Raw Markdown Editor'}
      className={mode === 'flow' ? 'drift-cm-host drift-cm-host--flow' : 'drift-cm-host drift-cm-host--raw'}
    />
  );
};
