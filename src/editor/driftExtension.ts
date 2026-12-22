import {
  Annotation,
  EditorState,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  isolateHistory,
  undo,
} from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { ThemeMode } from '../theme/driftTheme';
import { useEditorStore } from '../store/editorStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import {
  invokeConvertBlock,
  invokeConvertDocument,
  invokeRecordHistorySnapshot,
} from '../utils/tauriIpc';
import {
  findBlockAtPos,
  findBlocks,
  IdleStateMachine,
  type DocumentBlock,
  type IdleSnapshot,
} from './idleStateMachine';
import { SettledBlockWidget } from './markdownWidgets';

export const driftAutoFormatAnnotation = Annotation.define<boolean>();
export const driftExternalSyncAnnotation = Annotation.define<boolean>();

export const setThemeModeEffect = StateEffect.define<ThemeMode>();
export const setSettledBlockEffect = StateEffect.define<{
  blockIndex: number | null;
  justSettled: boolean;
}>();
export const clearJustSettledEffect = StateEffect.define<null>();

interface FlowDecorationState {
  themeMode: ThemeMode;
  settledBlockIndex: number | null;
  justSettledIndex: number | null;
  decorations: DecorationSet;
}

function buildFlowDecorations(
  state: EditorState,
  themeMode: ThemeMode,
  settledBlockIndex: number | null,
  justSettledIndex: number | null,
  onUnfold: (pos: number) => void,
): DecorationSet {
  const docText = state.doc.toString();
  const blocks = findBlocks(docText);
  const head = state.selection.main.head;
  const builder = new RangeSetBuilder<Decoration>();

  for (const block of blocks) {
    const cursorInBlock = head >= block.from && head <= block.to;
    const isActiveRaw = cursorInBlock && settledBlockIndex !== block.index;

    if (isActiveRaw) {
      const startLine = state.doc.lineAt(block.from);
      const endLine = state.doc.lineAt(block.to);

      for (let lineNo = startLine.number; lineNo <= endLine.number; lineNo++) {
        const line = state.doc.line(lineNo);
        const classes = ['drift-cm-active-line'];
        if (lineNo === startLine.number) classes.push('drift-cm-active-first');
        if (lineNo === endLine.number) classes.push('drift-cm-active-last');
        builder.add(
          line.from,
          line.from,
          Decoration.line({ attributes: { class: classes.join(' ') } }),
        );
      }
    } else if (block.text.trim().length > 0) {
      builder.add(
        block.from,
        block.to,
        Decoration.replace({
          widget: new SettledBlockWidget({
            markdown: block.text,
            blockFrom: block.from,
            themeMode,
            justSettled: justSettledIndex === block.index,
            onUnfold,
          }),
          block: true,
        }),
      );
    }
  }

  return builder.finish();
}

function createFlowDecorationField(
  initialTheme: ThemeMode,
  getView: () => EditorView | null,
): StateField<FlowDecorationState> {
  const handleUnfold = (pos: number) => {
    const view = getView();
    if (!view) return;
    const safePos = Math.min(pos, view.state.doc.length);
    view.dispatch({
      selection: { anchor: safePos },
      effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
      scrollIntoView: true,
    });
    view.focus();
  };

  return StateField.define<FlowDecorationState>({
    create(state) {
      return {
        themeMode: initialTheme,
        settledBlockIndex: null,
        justSettledIndex: null,
        decorations: buildFlowDecorations(state, initialTheme, null, null, handleUnfold),
      };
    },
    update(prev, tr) {
      let themeMode = prev.themeMode;
      let settledBlockIndex = prev.settledBlockIndex;
      let justSettledIndex = prev.justSettledIndex;
      let needsRebuild = tr.docChanged || tr.selection !== null;

      for (const effect of tr.effects) {
        if (effect.is(setThemeModeEffect)) {
          themeMode = effect.value;
          needsRebuild = true;
        } else if (effect.is(setSettledBlockEffect)) {
          settledBlockIndex = effect.value.blockIndex;
          justSettledIndex = effect.value.justSettled ? effect.value.blockIndex : null;
          needsRebuild = true;
        } else if (effect.is(clearJustSettledEffect)) {
          if (justSettledIndex !== null) {
            justSettledIndex = null;
            needsRebuild = true;
          }
        }
      }

      // Any user typing or manual cursor movement immediately unfolds a freshly settled block.
      const isAutoFormat = Boolean(tr.annotation(driftAutoFormatAnnotation));
      if (!isAutoFormat && (tr.docChanged || tr.selection !== null)) {
        if (settledBlockIndex !== null) {
          settledBlockIndex = null;
          justSettledIndex = null;
          needsRebuild = true;
        }
      }

      if (!needsRebuild) {
        return prev;
      }

      return {
        themeMode,
        settledBlockIndex,
        justSettledIndex,
        decorations: buildFlowDecorations(
          tr.state,
          themeMode,
          settledBlockIndex,
          justSettledIndex,
          handleUnfold,
        ),
      };
    },
    provide: (field) => EditorView.decorations.from(field, (val) => val.decorations),
  });
}

const baseEditorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--text-primary)',
    fontFamily: 'var(--font-mono)',
    fontSize: '13.5px',
    height: '100%',
    outline: 'none',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    overflow: 'visible',
    fontFamily: 'inherit',
    lineHeight: '1.65',
  },
  '.cm-content': {
    padding: '0',
    caretColor: 'var(--accent-sage)',
  },
  '.cm-line': {
    padding: '0',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent-sage)',
    borderLeftWidth: '1.5px',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--accent-sage-soft)',
  },
  '.cm-activeLine': {
    backgroundColor: 'transparent',
  },
});

export interface DriftExtensionOptions {
  mode: 'flow' | 'raw';
  initialTheme: ThemeMode;
  onDocChange: (text: string) => void;
  getView: () => EditorView | null;
}

export function createDriftExtensions(opts: DriftExtensionOptions): Extension[] {
  const extensions: Extension[] = [
    history({ minDepth: 200 }),
    markdown(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    baseEditorTheme,
    EditorView.lineWrapping,
    EditorView.updateListener.of((update) => {
      if (
        update.docChanged &&
        !update.transactions.some((tr) => tr.annotation(driftExternalSyncAnnotation))
      ) {
        opts.onDocChange(update.state.doc.toString());
      }
    }),
  ];

  if (opts.mode === 'raw') {
    const rawActionsPlugin = ViewPlugin.fromClass(
      class {
        private readonly view: EditorView;
        constructor(view: EditorView) {
          this.view = view;
          useEditorStore.getState().registerEditorActions({
            undoFormat: () => undo(this.view),
            forceConvert: () => {
              void this.formatEntireDocument();
            },
            formatDocument: () => this.formatEntireDocument(),
          });
        }
        async formatEntireDocument(): Promise<void> {
          const store = useEditorStore.getState();
          const current = this.view.state.doc.toString();
          if (!current.trim()) return;
          const res = await invokeConvertDocument(
            current,
            store.getConversionConfig(),
            store.languageHint,
          );
          if (res.fallbackNote) {
            store.showStatusNote(res.fallbackNote);
          }
          if (res.detectedLanguage) {
            store.setDetectedLanguage(res.detectedLanguage);
          }
          if (res.changed && res.markdown !== current) {
            this.view.dispatch({
              changes: { from: 0, to: current.length, insert: res.markdown },
              annotations: [
                driftAutoFormatAnnotation.of(true),
                isolateHistory.of('full'),
                Transaction.addToHistory.of(true),
              ],
            });
            store.showUndoBanner(1);
          }
        }
        destroy() {
          useEditorStore.getState().registerEditorActions(null);
        }
      },
    );

    extensions.push(rawActionsPlugin, keymap.of([...defaultKeymap, ...historyKeymap]));
    return extensions;
  }

  // Flow Mode: inline settled Markdown widgets + idle state machine + atomic format undo + gutter hairline overlay.
  const flowField = createFlowDecorationField(opts.initialTheme, opts.getView);

  let pluginInstance: FlowIdlePlugin | null = null;

  class FlowIdlePlugin {
    private readonly view: EditorView;
    private readonly machine: IdleStateMachine;
    private readonly overlayEl: HTMLElement;
    private readonly hairlineEl: HTMLElement;
    private readonly labelEl: HTMLElement;
    private rafId: number | null = null;
    private washTimer: number | null = null;
    private unsubStore: () => void;
    private docVersion = 0;
    private lastWasAutoFormat = false;
    private destroyed = false;

    constructor(view: EditorView) {
      this.view = view;
      pluginInstance = this;

      const store = useEditorStore.getState();
      this.machine = new IdleStateMachine({
        idleTimeoutMs: store.idleTimeoutMs,
        autoFormatEnabled: store.autoFormatEnabled,
        pauseLocked: store.pauseLocked,
        isManualMode: store.isManualMode,
      });

      // Build lightweight DOM overlay inside view.dom for the 2px left-gutter sage hairline & `Settling in Xs…` label.
      this.overlayEl = document.createElement('div');
      this.overlayEl.className = 'drift-cm-settle-overlay';
      this.overlayEl.style.display = 'none';

      this.hairlineEl = document.createElement('span');
      this.hairlineEl.className = 'drift-cm-settle-hairline';
      this.overlayEl.appendChild(this.hairlineEl);

      this.labelEl = document.createElement('span');
      this.labelEl.className = 'drift-cm-settle-label drift-tabular';
      this.overlayEl.appendChild(this.labelEl);

      view.dom.appendChild(this.overlayEl);

      this.unsubStore = useEditorStore.subscribe((next, prev) => {
        if (
          next.idleTimeoutMs !== prev.idleTimeoutMs ||
          next.autoFormatEnabled !== prev.autoFormatEnabled ||
          next.pauseLocked !== prev.pauseLocked ||
          next.isManualMode !== prev.isManualMode
        ) {
          const snap = this.machine.updateConfig(
            {
              idleTimeoutMs: next.idleTimeoutMs,
              autoFormatEnabled: next.autoFormatEnabled,
              pauseLocked: next.pauseLocked,
              isManualMode: next.isManualMode,
            },
            performance.now(),
          );
          useEditorStore.getState().setIdleSnapshot(snap);
          this.syncOverlay(snap);
          if (!this.machine.isAutoBlocked() && snap.dirtyBlockId) {
            this.ensureTicking();
          }
        }
      });

      useEditorStore.getState().registerEditorActions({
        undoFormat: () => this.performFormatUndo(),
        forceConvert: () => this.performForceConvert(),
        formatDocument: () => this.performFormatDocument(),
      });
    }

    update(update: ViewUpdate) {
      const isExternal = update.transactions.some((tr) =>
        tr.annotation(driftExternalSyncAnnotation),
      );
      const isAutoFormat = update.transactions.some((tr) =>
        tr.annotation(driftAutoFormatAnnotation),
      );

      if (update.docChanged) {
        this.docVersion += 1;
      }

      if (isExternal || isAutoFormat) {
        this.hideOverlay();
        return;
      }

      const now = performance.now();
      const head = update.state.selection.main.head;
      const docText = update.state.doc.toString();
      const activeBlock = findBlockAtPos(docText, head);

      if (update.docChanged) {
        this.lastWasAutoFormat = false;
        const snap = this.machine.onEdit(activeBlock?.id ?? null, now);
        useEditorStore.getState().setIdleSnapshot(snap);
        this.syncOverlay(snap);
        if (activeBlock) {
          this.ensureTicking();
        }
      } else if (update.selectionSet) {
        const snap = this.machine.onSelectionChange(activeBlock?.id ?? null, now);
        useEditorStore.getState().setIdleSnapshot(snap);
        this.syncOverlay(snap);
      } else if (update.geometryChanged && this.overlayEl.style.display !== 'none') {
        this.positionOverlay(activeBlock);
      }
    }

    public performFormatUndo(): boolean {
      const ok = undo(this.view);
      if (ok) {
        this.lastWasAutoFormat = false;
        const docText = this.view.state.doc.toString();
        const block = findBlockAtPos(docText, this.view.state.selection.main.head);
        const snap = this.machine.onFormatUndo(block?.id ?? null);
        useEditorStore.getState().setIdleSnapshot(snap);
        useEditorStore.getState().dismissUndoBanner();
        this.hideOverlay();
        this.view.focus();
      }
      return ok;
    }

    public isLastEditAutoFormat(): boolean {
      return this.lastWasAutoFormat;
    }

    public performForceConvert(): void {
      const docText = this.view.state.doc.toString();
      const activeBlock = findBlockAtPos(docText, this.view.state.selection.main.head);
      if (!activeBlock) return;
      const snap = this.machine.forceConvert(activeBlock.id);
      useEditorStore.getState().setIdleSnapshot(snap);
      if (snap.shouldConvert) {
        void this.runConversion(activeBlock);
      }
    }

    public async performFormatDocument(): Promise<void> {
      const capturedVersion = this.docVersion;
      const store = useEditorStore.getState();
      const rawDoc = this.view.state.doc.toString();
      if (!rawDoc.trim()) return;

      try {
        const res = await invokeConvertDocument(
          rawDoc,
          store.getConversionConfig(),
          store.languageHint,
        );

        if (this.destroyed || this.docVersion !== capturedVersion) {
          return;
        }

        if (res.fallbackNote) {
          store.showStatusNote(res.fallbackNote);
        }

        if (res.detectedLanguage) {
          store.setDetectedLanguage(res.detectedLanguage);
        }

        if (res.changed && res.markdown !== rawDoc) {
          this.view.dispatch({
            changes: { from: 0, to: rawDoc.length, insert: res.markdown },
            selection: { anchor: Math.min(res.markdown.length, this.view.state.selection.main.head) },
            annotations: [
              driftAutoFormatAnnotation.of(true),
              isolateHistory.of('full'),
              Transaction.addToHistory.of(true),
            ],
          });

          this.lastWasAutoFormat = true;
          const settledSnap = this.machine.onConversionComplete();
          store.setIdleSnapshot(settledSnap);
          store.showUndoBanner(1);

          const ws = useWorkspaceStore.getState();
          const activeFile = ws.getActiveFile();
          if (ws.rootPath && activeFile) {
            void invokeRecordHistorySnapshot(ws.rootPath, {
              blockId: 'document',
              filePath: activeFile.path,
              beforeRaw: rawDoc,
              afterMarkdown: res.markdown,
              timestampMs: Date.now(),
            });
          }
        }
      } catch {
        // Ignore transient conversion errors cleanly.
      }
    }

    private ensureTicking() {
      if (this.rafId !== null || this.destroyed) return;
      const loop = () => {
        if (this.destroyed) return;
        this.rafId = null;

        const now = performance.now();
        const snap = this.machine.tick(now);
        useEditorStore.getState().setIdleSnapshot(snap);
        this.syncOverlay(snap);

        if (snap.shouldConvert) {
          const docText = this.view.state.doc.toString();
          const block = findBlockAtPos(docText, this.view.state.selection.main.head);
          if (block) {
            void this.runConversion(block);
          } else {
            this.machine.onConversionCancelled();
          }
          return;
        }

        if (snap.dirtyBlockId && (snap.phase === 'RAW_ACTIVE' || snap.phase === 'PENDING_SETTLE')) {
          if (!this.machine.isAutoBlocked()) {
            this.rafId = window.requestAnimationFrame(loop);
          }
        }
      };
      this.rafId = window.requestAnimationFrame(loop);
    }

    private async runConversion(targetBlock: DocumentBlock): Promise<void> {
      const capturedVersion = this.docVersion;
      const store = useEditorStore.getState();

      try {
        const res = await invokeConvertBlock({
          blockId: targetBlock.id,
          rawText: targetBlock.text,
          languageHint: store.languageHint,
          config: store.getConversionConfig(),
        });

        // Strict safety guard: NEVER mutate CodeMirror if the user typed while IPC was in flight.
        if (this.destroyed || this.docVersion !== capturedVersion) {
          this.machine.onConversionCancelled();
          return;
        }

        if (res.fallbackNote) {
          useEditorStore.getState().showStatusNote(res.fallbackNote);
        }

        if (res.detectedLanguage) {
          useEditorStore.getState().setDetectedLanguage(res.detectedLanguage);
        }

        const currentDoc = this.view.state.doc.toString();
        const currentSlice = currentDoc.slice(targetBlock.from, targetBlock.to);
        if (currentSlice !== targetBlock.text) {
          this.machine.onConversionCancelled();
          return;
        }

        if (res.changed && res.markdown !== targetBlock.text) {
          this.view.dispatch({
            changes: {
              from: targetBlock.from,
              to: targetBlock.to,
              insert: res.markdown,
            },
            selection: {
              anchor: targetBlock.from + res.markdown.length,
            },
            annotations: [
              driftAutoFormatAnnotation.of(true),
              isolateHistory.of('full'),
              Transaction.addToHistory.of(true),
            ],
            effects: [
              setSettledBlockEffect.of({
                blockIndex: targetBlock.index,
                justSettled: true,
              }),
            ],
          });

          this.lastWasAutoFormat = true;
          const settledSnap = this.machine.onConversionComplete();
          useEditorStore.getState().setIdleSnapshot(settledSnap);
          useEditorStore.getState().showUndoBanner(1);

          const ws = useWorkspaceStore.getState();
          const activeFile = ws.getActiveFile();
          if (ws.rootPath && activeFile) {
            void invokeRecordHistorySnapshot(ws.rootPath, {
              blockId: targetBlock.id,
              filePath: activeFile.path,
              beforeRaw: targetBlock.text,
              afterMarkdown: res.markdown,
              timestampMs: Date.now(),
            });
          }

          if (this.washTimer !== null) window.clearTimeout(this.washTimer);
          this.washTimer = window.setTimeout(() => {
            if (!this.destroyed) {
              this.view.dispatch({ effects: [clearJustSettledEffect.of(null)] });
            }
          }, 340);
        } else {
          // Even if already valid Markdown (idempotent), settle the block cleanly without adding an empty undo step.
          this.view.dispatch({
            effects: [
              setSettledBlockEffect.of({
                blockIndex: targetBlock.index,
                justSettled: false,
              }),
            ],
          });
          const settledSnap = this.machine.onConversionComplete();
          useEditorStore.getState().setIdleSnapshot(settledSnap);
        }
      } catch {
        this.machine.onConversionCancelled();
      } finally {
        this.hideOverlay();
      }
    }

    private syncOverlay(snap: IdleSnapshot) {
      const store = useEditorStore.getState();
      const showPausedHint = store.pauseLocked && Boolean(snap.dirtyBlockId);

      if (!snap.showCountdown && !showPausedHint) {
        this.hideOverlay();
        return;
      }

      const docText = this.view.state.doc.toString();
      const block = findBlockAtPos(docText, this.view.state.selection.main.head);
      if (!block) {
        this.hideOverlay();
        return;
      }

      this.positionOverlay(block);

      if (showPausedHint) {
        this.hairlineEl.style.background = 'var(--state-paused)';
        this.hairlineEl.style.transform = 'scaleY(0.35)';
        this.labelEl.textContent = 'Paused';
        this.labelEl.style.color = 'var(--state-paused)';
      } else {
        const secs = Math.max(1, Math.ceil(snap.remainingMs / 1000));
        this.hairlineEl.style.background = 'var(--accent-sage)';
        this.hairlineEl.style.transform = `scaleY(${snap.progress.toFixed(4)})`;
        this.labelEl.textContent = `Settling in ${secs}s…`;
        this.labelEl.style.color = 'var(--text-tertiary)';
      }

      this.overlayEl.style.display = 'block';
    }

    private positionOverlay(block: DocumentBlock | null) {
      if (!block) return;
      try {
        const startCoords = this.view.lineBlockAt(block.from);
        const endCoords = this.view.lineBlockAt(block.to);
        const top = startCoords.top;
        const height = Math.max(24, endCoords.bottom - startCoords.top);
        this.overlayEl.style.top = `${top}px`;
        this.overlayEl.style.height = `${height}px`;
      } catch {
        this.hideOverlay();
      }
    }

    private hideOverlay() {
      this.overlayEl.style.display = 'none';
    }

    destroy() {
      this.destroyed = true;
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.washTimer !== null) {
        window.clearTimeout(this.washTimer);
        this.washTimer = null;
      }
      this.unsubStore();
      this.overlayEl.remove();
      if (pluginInstance === this) {
        pluginInstance = null;
        useEditorStore.getState().registerEditorActions(null);
      }
    }
  }

  const flowIdlePlugin = ViewPlugin.fromClass(FlowIdlePlugin);

  const driftKeymap = Prec.high(
    keymap.of([
      {
        key: 'Mod-Shift-Enter',
        run: () => {
          pluginInstance?.performForceConvert();
          return true;
        },
      },
      {
        key: 'Mod-z',
        run: () => {
          if (pluginInstance?.isLastEditAutoFormat()) {
            return pluginInstance.performFormatUndo();
          }
          return false;
        },
      },
    ]),
  );

  extensions.push(
    flowField,
    flowIdlePlugin,
    driftKeymap,
    keymap.of([...defaultKeymap, ...historyKeymap]),
  );

  return extensions;
}
