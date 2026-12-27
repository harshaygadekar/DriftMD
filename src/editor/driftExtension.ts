import { reviewHeading } from '../utils/headingPreview';
import {
  Annotation,
  Compartment,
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
  highlightActiveLine,
  lineNumbers,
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
import {
  HighlightStyle,
  defaultHighlightStyle,
  syntaxHighlighting,
} from '@codemirror/language';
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
export const driftFormatUndoAnnotation = Annotation.define<boolean>();
export const driftExternalSyncAnnotation = Annotation.define<boolean>();
export const driftScopedSyncAnnotation = Annotation.define<boolean>();

export const setThemeModeEffect = StateEffect.define<ThemeMode>();
export const setSettledBlockEffect = StateEffect.define<{
  blockIndex: number | null;
  justSettled: boolean;
}>();
export const clearJustSettledEffect = StateEffect.define<null>();

export const highlightCompartment = new Compartment();

interface SyntaxPalette {
  meta: string;
  link: string;
  heading: string;
  keyword: string;
  atom: string;
  literal: string;
  string: string;
  regexp: string;
  definitionVar: string;
  localVar: string;
  typeClass: string;
  specialVar: string;
  definitionProp: string;
  comment: string;
  invalid: string;
}

// Calibrated to design.md §2.2 with WCAG AA >= 4.5:1 contrast on both canvas and raw-block surfaces.
const DARK_STONE_SYNTAX: SyntaxPalette = {
  meta: '#9E9B93',
  link: '#6EA89E',
  heading: '#ECEAE4',
  keyword: '#B898C9',
  atom: '#7FB3A8',
  literal: '#A9B88C',
  string: '#C8A878',
  regexp: '#D48A78',
  definitionVar: '#7FB3A8',
  localVar: '#ECEAE4',
  typeClass: '#7FB3A8',
  specialVar: '#7FB3A8',
  definitionProp: '#7FB3A8',
  comment: '#8E8B82',
  invalid: '#E07F78',
};

const WARM_STONE_SYNTAX: SyntaxPalette = {
  meta: '#6E6A62',
  link: '#2F6F65',
  heading: '#1F1E1B',
  keyword: '#7D4E96',
  atom: '#2F6F65',
  literal: '#4E6333',
  string: '#7C5926',
  regexp: '#9C4835',
  definitionVar: '#2F6F65',
  localVar: '#1F1E1B',
  typeClass: '#2F6F65',
  specialVar: '#2F6F65',
  definitionProp: '#2F6F65',
  comment: '#6E6A62',
  invalid: '#A63F38',
};

function buildStoneHighlightStyle(palette: SyntaxPalette): HighlightStyle {
  type Spec = (typeof defaultHighlightStyle.specs)[number];
  const specs: Spec[] = defaultHighlightStyle.specs.map((spec) => {
    const key = Array.isArray(spec.tag)
      ? spec.tag.map((t) => String(t)).join(',')
      : String(spec.tag);

    switch (key) {
      case 'meta':
        return { tag: spec.tag, color: palette.meta };
      case 'link':
        return { tag: spec.tag, color: palette.link, textDecoration: 'underline' };
      case 'heading':
        return {
          tag: spec.tag,
          color: palette.heading,
          fontWeight: '600',
          textDecoration: 'none',
        };
      case 'emphasis':
        return { tag: spec.tag, fontStyle: 'italic' };
      case 'strong':
        return { tag: spec.tag, fontWeight: '600' };
      case 'strikethrough':
        return { tag: spec.tag, textDecoration: 'line-through' };
      case 'keyword':
        return { tag: spec.tag, color: palette.keyword };
      case 'atom,bool,url,contentSeparator,labelName':
        return { tag: spec.tag, color: palette.atom };
      case 'literal,inserted':
        return { tag: spec.tag, color: palette.literal };
      case 'string,deleted':
        return { tag: spec.tag, color: palette.string };
      case 'regexp,escape,special(string)':
        return { tag: spec.tag, color: palette.regexp };
      case 'definition(variableName)':
        return { tag: spec.tag, color: palette.definitionVar };
      case 'local(variableName)':
        return { tag: spec.tag, color: palette.localVar };
      case 'typeName,namespace':
      case 'className':
        return { tag: spec.tag, color: palette.typeClass };
      case 'special(variableName),macroName':
        return { tag: spec.tag, color: palette.specialVar };
      case 'definition(propertyName)':
        return { tag: spec.tag, color: palette.definitionProp };
      case 'comment':
        return { tag: spec.tag, color: palette.comment, fontStyle: 'italic' };
      case 'invalid':
        return { tag: spec.tag, color: palette.invalid };
      default:
        return spec;
    }
  });
  return HighlightStyle.define(specs);
}

const darkStoneHighlightStyle = buildStoneHighlightStyle(DARK_STONE_SYNTAX);
const warmStoneHighlightStyle = buildStoneHighlightStyle(WARM_STONE_SYNTAX);

export function buildSyntaxHighlightExtension(themeMode: ThemeMode): Extension {
  return syntaxHighlighting(
    themeMode === 'dark' ? darkStoneHighlightStyle : warmStoneHighlightStyle,
  );
}

export interface FormatUndoRecord {
  from: number;
  to: number;
  rawText: string;
  formattedText: string;
  isLatestEdit: boolean;
}

export function mapFormatUndoThroughUpdate(
  record: FormatUndoRecord | null,
  update: Pick<ViewUpdate, 'transactions'>,
): FormatUndoRecord | null {
  if (!record) return null;
  let current: FormatUndoRecord | null = record;
  for (const tr of update.transactions) {
    if (
      tr.annotation(driftExternalSyncAnnotation) ||
      tr.annotation(driftScopedSyncAnnotation)
    ) {
      return null;
    }
    if (tr.annotation(driftFormatUndoAnnotation) || tr.annotation(driftAutoFormatAnnotation)) {
      continue;
    }
    if (tr.docChanged && current) {
      // Right-leaning start and left-leaning end keep insertions at either boundary outside the range.
      const prev: FormatUndoRecord = current;
      const nextFrom: number = tr.changes.mapPos(prev.from, 1);
      const nextTo: number = tr.changes.mapPos(prev.to, -1);
      current = {
        ...prev,
        from: Math.min(nextFrom, nextTo),
        to: Math.max(nextFrom, nextTo),
        isLatestEdit: false,
      };
    }
  }
  return current;
}

const EMPTY_IDLE_SNAPSHOT: IdleSnapshot = {
  phase: 'IDLE',
  activeBlockId: null,
  dirtyBlockId: null,
  showCountdown: false,
  progress: 0,
  remainingMs: 0,
  shouldConvert: false,
};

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
    highlightCompartment.of(buildSyntaxHighlightExtension(opts.initialTheme)),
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
    let rawPluginInstance: RawActionsPlugin | null = null;

    class RawActionsPlugin {
      private readonly view: EditorView;
      private readonly unsubStore: () => void;
      private docVersion = 0;
      private destroyed = false;
      private lastFormatUndo: FormatUndoRecord | null = null;

      constructor(view: EditorView) {
        this.view = view;
        rawPluginInstance = this;
        useEditorStore.getState().registerEditorActions({
          undoFormat: (latestOnly) => this.performFormatUndo(latestOnly),
          forceConvert: () => {
            void this.formatEntireDocument();
          },
          formatDocument: () => this.formatEntireDocument(),
          applyScopedEdit: (nextText) => this.applyScopedEdit(nextText),
        });

        this.unsubStore = useEditorStore.subscribe((next, prev) => {
          if (next.aiPolishRequestId !== prev.aiPolishRequestId) {
            this.performAiPolish();
          }
        });
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.docVersion += 1;
        }
        const prevFormatUndo = this.lastFormatUndo;
        this.lastFormatUndo = mapFormatUndoThroughUpdate(this.lastFormatUndo, update);
        if (prevFormatUndo && !this.lastFormatUndo) {
          useEditorStore.getState().dismissUndoBanner();
        }
      }

      performAiPolish(): void {
        void this.formatEntireDocument({ engineModeOverride: 'local_ollama', showAiNote: true });
      }

      applyScopedEdit(nextText: string): boolean {
        const current = this.view.state.doc.toString();
        if (current === nextText) return true;
        const head = Math.min(this.view.state.selection.main.head, nextText.length);
        this.view.dispatch({
          changes: { from: 0, to: current.length, insert: nextText },
          selection: { anchor: head },
          annotations: [
            driftScopedSyncAnnotation.of(true),
            isolateHistory.of('full'),
            Transaction.addToHistory.of(true),
          ],
        });
        return true;
      }

      performFormatUndo(latestOnly = false): boolean {
        const rec = this.lastFormatUndo;
        if (!rec || (latestOnly && !rec.isLatestEdit)) return false;

        let ok = false;
        if (rec.isLatestEdit) {
          ok = undo(this.view);
        } else {
          const docLen = this.view.state.doc.length;
          const safeFrom = Math.max(0, Math.min(rec.from, docLen));
          const safeTo = Math.max(safeFrom, Math.min(rec.to, docLen));
          this.view.dispatch({
            changes: { from: safeFrom, to: safeTo, insert: rec.rawText },
            selection: { anchor: safeFrom + rec.rawText.length },
            annotations: [
              driftFormatUndoAnnotation.of(true),
              isolateHistory.of('full'),
              Transaction.addToHistory.of(true),
            ],
          });
          ok = true;
        }

        if (ok) {
          this.lastFormatUndo = null;
          useEditorStore.getState().dismissUndoBanner();
          this.view.focus();
        }
        return ok;
      }

      async formatEntireDocument(opts?: {
        engineModeOverride?: 'local_instant' | 'local_ollama';
        showAiNote?: boolean;
      }): Promise<void> {
        const capturedVersion = this.docVersion;
        const store = useEditorStore.getState();
        const current = this.view.state.doc.toString();
        if (!current.trim()) return;
        const baseConfig = store.getConversionConfig();
        const config = opts?.engineModeOverride
          ? { ...baseConfig, engineMode: opts.engineModeOverride }
          : baseConfig;
        try {
          const result = await invokeConvertDocument(current, config, store.languageHint);
          if (this.destroyed || this.docVersion !== capturedVersion) return;
          const res = await reviewHeading(current, result);
          if (this.destroyed || this.docVersion !== capturedVersion) {
            return;
          }
          if (res.detectedLanguage) {
            store.setDetectedLanguage(res.detectedLanguage);
          }
          const changed = res.changed && res.markdown !== current;
          if (changed) {
            this.view.dispatch({
              changes: { from: 0, to: current.length, insert: res.markdown },
              selection: {
                anchor: res.suggestHeading
                  ? this.view.state.selection.main.head + 3
                  : Math.min(res.markdown.length, this.view.state.selection.main.head),
              },
              annotations: [
                driftAutoFormatAnnotation.of(true),
                isolateHistory.of('full'),
                Transaction.addToHistory.of(true),
              ],
            });
            this.lastFormatUndo = {
              from: 0,
              to: res.markdown.length,
              rawText: current,
              formattedText: res.markdown,
              isLatestEdit: true,
            };
            store.showUndoBanner(1);

            const ws = useWorkspaceStore.getState();
            const activeFile = ws.getActiveFile();
            if (ws.rootPath && activeFile) {
              void invokeRecordHistorySnapshot(ws.rootPath, {
                blockId: 'document',
                filePath: activeFile.path,
                beforeRaw: current,
                afterMarkdown: res.markdown,
                timestampMs: Date.now(),
              });
            }
          }
          if (res.fallbackNote) {
            store.showStatusNote(res.fallbackNote);
          } else if (opts?.showAiNote || config.engineMode === 'local_ollama') {
            store.showStatusNote(changed ? 'Formatting applied' : 'Note unchanged');
          } else if (!changed) {
            store.showStatusNote('No changes needed');
          }
        } catch {
          if (!this.destroyed && this.docVersion === capturedVersion) {
            store.showStatusNote('Formatting failed · note unchanged');
          }
        }
      }

      destroy() {
        this.destroyed = true;
        this.unsubStore();
        if (rawPluginInstance === this) {
          rawPluginInstance = null;
          useEditorStore.getState().registerEditorActions(null);
        }
      }
    }

    const rawActionsPlugin = ViewPlugin.fromClass(RawActionsPlugin);
    const rawKeymap = Prec.high(
      keymap.of([
        {
          key: 'Mod-Shift-a',
          run: () => {
            rawPluginInstance?.performAiPolish();
            return true;
          },
        },
        {
          key: 'Mod-Shift-A',
          run: () => {
            rawPluginInstance?.performAiPolish();
            return true;
          },
        },
      ]),
    );

    extensions.push(lineNumbers(), highlightActiveLine(), rawActionsPlugin, rawKeymap, keymap.of([...defaultKeymap, ...historyKeymap]));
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
    private lastFormatUndo: FormatUndoRecord | null = null;
    // Preserve the edited extent for selection updates, without sending outer blank lines to the formatter.
    private pending: (DocumentBlock & { editFrom: number; editTo: number }) | null = null;
    private lastPushedSnapKey: string | null = null;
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
          this.pushIdleSnapshot(snap);
          this.syncOverlay(snap);
          if (!this.machine.isAutoBlocked() && snap.dirtyBlockId) {
            this.ensureTicking();
          }
        }
        if (next.aiPolishRequestId !== prev.aiPolishRequestId) {
          this.performAiPolish();
        }
      });

      useEditorStore.getState().registerEditorActions({
        undoFormat: (latestOnly) => this.performFormatUndo(latestOnly),
        forceConvert: () => this.performForceConvert(),
        formatDocument: () => this.performFormatDocument(),
        applyScopedEdit: (nextText) => this.applyScopedEdit(nextText),
      });
    }

    private pushIdleSnapshot(snap: IdleSnapshot, force = false) {
      const remainingSec = snap.showCountdown
        ? Math.max(1, Math.ceil(snap.remainingMs / 1000))
        : 0;
      const progressBucket = snap.showCountdown ? Math.round(snap.progress * 20) : 0;
      const key = `${snap.phase}|${snap.activeBlockId ?? ''}|${snap.showCountdown ? 1 : 0}|${remainingSec}|${progressBucket}`;
      if (!force && this.lastPushedSnapKey === key) {
        return;
      }
      this.lastPushedSnapKey = key;
      useEditorStore.getState().setIdleSnapshot(snap);
    }

    update(update: ViewUpdate) {
      const isExternal = update.transactions.some((tr) =>
        tr.annotation(driftExternalSyncAnnotation),
      );
      const isAutoFormat = update.transactions.some((tr) =>
        tr.annotation(driftAutoFormatAnnotation),
      );
      const isFormatUndo = update.transactions.some((tr) =>
        tr.annotation(driftFormatUndoAnnotation),
      );
      const isScopedSync = update.transactions.some((tr) =>
        tr.annotation(driftScopedSyncAnnotation),
      );

      if (update.docChanged) {
        this.docVersion += 1;
      }

      const prevFormatUndo = this.lastFormatUndo;
      this.lastFormatUndo = mapFormatUndoThroughUpdate(this.lastFormatUndo, update);
      if (prevFormatUndo && !this.lastFormatUndo) {
        useEditorStore.getState().dismissUndoBanner();
      }

      if (isExternal || isAutoFormat || isFormatUndo || isScopedSync) this.pending = null;
      if (isExternal) {
        const snap = this.machine.onFormatUndo(null);
        this.pushIdleSnapshot(snap, true);
        this.hideOverlay();
        return;
      }

      if (isAutoFormat || isFormatUndo || isScopedSync) {
        this.hideOverlay();
        return;
      }

      const now = performance.now();
      const head = update.state.selection.main.head;
      const docText = update.state.doc.toString();
      const activeBlock = update.docChanged ? null : findBlockAtPos(docText, head);

      if (update.docChanged) {
        // Keep a contiguous typing/paste run dirty across paragraph breaks.
        let from = head;
        let to = head;
        update.changes.iterChangedRanges((_a, _b, start, end) => {
          if (start <= head && head <= end) {
            from = start;
            to = end;
          }
        });
        if (this.pending) {
          const start = update.changes.mapPos(this.pending.from, -1);
          const end = update.changes.mapPos(this.pending.to, 1);
          if (!docText.slice(end, from).trim() && !docText.slice(to, start).trim()) {
            from = Math.min(from, start);
            to = Math.max(to, end);
          }
        }
        const touched = findBlocks(docText).filter(b => b.to >= from && b.from <= to);
        const first = touched[0];
        const last = touched[touched.length - 1];
        this.pending = first && last ? {
          ...first,
          to: last.to,
          text: docText.slice(first.from, last.to),
          editFrom: Math.min(first.from, from),
          editTo: Math.max(last.to, to),
        } : null;
        const snap = this.machine.onEdit(this.pending?.id ?? null, now);
        this.pushIdleSnapshot(snap);
        this.syncOverlay(snap);
        if (this.pending) {
          this.ensureTicking();
        }
      } else if (update.selectionSet) {
        if (this.pending && (head < this.pending.editFrom || head > this.pending.editTo)) {
          this.pending = null;
        }
        const snap = this.machine.onSelectionChange(this.pending?.id ?? activeBlock?.id ?? null, now);
        this.pushIdleSnapshot(snap);
        this.syncOverlay(snap);
      } else if (update.geometryChanged && this.overlayEl.style.display !== 'none') {
        this.positionOverlay(activeBlock);
      }
    }

    public performFormatUndo(latestOnly = false): boolean {
      const rec = this.lastFormatUndo;
      if (!rec || (latestOnly && !rec.isLatestEdit)) return false;

      let ok = false;
      if (rec.isLatestEdit) {
        ok = undo(this.view);
      } else {
        const docLen = this.view.state.doc.length;
        const safeFrom = Math.max(0, Math.min(rec.from, docLen));
        const safeTo = Math.max(safeFrom, Math.min(rec.to, docLen));
        this.view.dispatch({
          changes: { from: safeFrom, to: safeTo, insert: rec.rawText },
          selection: { anchor: safeFrom + rec.rawText.length },
          annotations: [
            driftFormatUndoAnnotation.of(true),
            isolateHistory.of('full'),
            Transaction.addToHistory.of(true),
          ],
          effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
        });
        ok = true;
      }

      if (ok) {
        this.lastFormatUndo = null;
        this.pending = null;
        const docText = this.view.state.doc.toString();
        const block = findBlockAtPos(docText, this.view.state.selection.main.head);
        const snap = this.machine.onFormatUndo(block?.id ?? null);
        this.pushIdleSnapshot(snap, true);
        useEditorStore.getState().dismissUndoBanner();
        this.hideOverlay();
        this.view.focus();
      }
      return ok;
    }

    public isLastEditAutoFormat(): boolean {
      return Boolean(this.lastFormatUndo?.isLatestEdit);
    }

    public applyScopedEdit(nextText: string): boolean {
      // Never mutate CodeMirror document state while the user is actively typing (RAW_ACTIVE).
      if (useEditorStore.getState().idlePhase === 'RAW_ACTIVE') {
        return false;
      }
      const current = this.view.state.doc.toString();
      if (current === nextText) return true;
      const head = Math.min(this.view.state.selection.main.head, nextText.length);
      this.view.dispatch({
        changes: { from: 0, to: current.length, insert: nextText },
        selection: { anchor: head },
        annotations: [
          driftScopedSyncAnnotation.of(true),
          isolateHistory.of('full'),
          Transaction.addToHistory.of(true),
        ],
      });
      return true;
    }

    public performForceConvert(): void {
      const docText = this.view.state.doc.toString();
      const activeBlock = findBlockAtPos(docText, this.view.state.selection.main.head);
      if (!activeBlock) return;
      const snap = this.machine.forceConvert(activeBlock.id);
      this.pushIdleSnapshot(snap, true);
      if (snap.shouldConvert) {
        void this.runConversion(activeBlock);
      }
    }

    public performAiPolish(): void {
      const docText = this.view.state.doc.toString();
      const activeBlock = this.pending ?? findBlockAtPos(docText, this.view.state.selection.main.head);
      if (activeBlock) {
        const snap = this.machine.forceConvert(activeBlock.id);
        this.pushIdleSnapshot(snap, true);
        if (snap.shouldConvert) {
          void this.runConversion(activeBlock, {
            engineModeOverride: 'local_ollama',
            showAiNote: true,
          });
        }
        return;
      }
      if (docText.trim().length > 0) {
        void this.performFormatDocument({
          engineModeOverride: 'local_ollama',
          showAiNote: true,
        });
      }
    }

    public async performFormatDocument(opts?: {
      engineModeOverride?: 'local_instant' | 'local_ollama';
      showAiNote?: boolean;
    }): Promise<void> {
      const capturedVersion = this.docVersion;
      const store = useEditorStore.getState();
      const rawDoc = this.view.state.doc.toString();
      if (!rawDoc.trim()) return;

      const baseConfig = store.getConversionConfig();
      const config = opts?.engineModeOverride
        ? { ...baseConfig, engineMode: opts.engineModeOverride }
        : baseConfig;

      try {
        const result = await invokeConvertDocument(rawDoc, config, store.languageHint);
        if (this.destroyed || this.docVersion !== capturedVersion) return;
        const res = await reviewHeading(rawDoc, result);

        if (this.destroyed || this.docVersion !== capturedVersion) {
          return;
        }

        if (res.detectedLanguage) {
          store.setDetectedLanguage(res.detectedLanguage);
        }

        const changed = res.changed && res.markdown !== rawDoc;
        if (changed) {
          const head = this.view.state.selection.main.head;
          const anchor = res.suggestHeading ? head + 3
            : head === rawDoc.length ? res.markdown.length : Math.min(res.markdown.length, head);
          this.view.dispatch({
            changes: { from: 0, to: rawDoc.length, insert: res.markdown },
            selection: { anchor },
            effects: setSettledBlockEffect.of({
              blockIndex: findBlockAtPos(res.markdown, anchor)?.index ?? null,
              justSettled: false,
            }),
            annotations: [
              driftAutoFormatAnnotation.of(true),
              isolateHistory.of('full'),
              Transaction.addToHistory.of(true),
            ],
          });

          this.lastFormatUndo = {
            from: 0,
            to: res.markdown.length,
            rawText: rawDoc,
            formattedText: res.markdown,
            isLatestEdit: true,
          };
          const settledSnap = this.machine.onConversionComplete();
          this.pushIdleSnapshot(settledSnap, true);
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
        if (res.fallbackNote) {
          store.showStatusNote(res.fallbackNote);
        } else if (opts?.showAiNote || config.engineMode === 'local_ollama') {
          store.showStatusNote(changed ? 'Formatting applied' : 'Note unchanged');
        } else if (!changed) {
          store.showStatusNote('No changes needed');
        }
      } catch {
        if (!this.destroyed && this.docVersion === capturedVersion) {
          store.showStatusNote('Formatting failed · note unchanged');
        }
      }
    }

    private ensureTicking() {
      if (this.rafId !== null || this.destroyed) return;
      const loop = () => {
        if (this.destroyed) return;
        this.rafId = null;

        const now = performance.now();
        const snap = this.machine.tick(now);
        this.pushIdleSnapshot(snap);
        this.syncOverlay(snap);

        if (snap.shouldConvert) {
          const block = this.pending;
          if (block) {
            void this.runConversion(block, { engineModeOverride: 'local_instant' });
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

    private async runConversion(
      targetBlock: DocumentBlock,
      opts?: {
        engineModeOverride?: 'local_instant' | 'local_ollama';
        showAiNote?: boolean;
      },
    ): Promise<void> {
      const capturedVersion = this.docVersion;
      const store = useEditorStore.getState();
      const baseConfig = store.getConversionConfig();
      const config = opts?.engineModeOverride
        ? { ...baseConfig, engineMode: opts.engineModeOverride }
        : baseConfig;

      try {
        const result = await invokeConvertBlock({
          blockId: targetBlock.id,
          rawText: targetBlock.text,
          languageHint: store.languageHint,
          config,
        });
        if (this.destroyed || this.docVersion !== capturedVersion) return;
        const res = await reviewHeading(
          targetBlock.text, result, this.view.state.doc.toString(), targetBlock.from,
        );

        if (this.destroyed || this.docVersion !== capturedVersion) return;
        this.pending = null;

        if (res.detectedLanguage) {
          useEditorStore.getState().setDetectedLanguage(res.detectedLanguage);
        }

        const currentDoc = this.view.state.doc.toString();
        const currentSlice = currentDoc.slice(targetBlock.from, targetBlock.to);
        if (currentSlice !== targetBlock.text) {
          this.machine.onConversionCancelled();
          return;
        }

        const changed = res.changed && res.markdown !== targetBlock.text;
        if (changed) {
          const nextDoc = currentDoc.slice(0, targetBlock.from) + res.markdown + currentDoc.slice(targetBlock.to);
          const head = this.view.state.selection.main.head;
          const anchor = res.suggestHeading
            ? head + (head >= targetBlock.from ? 3 : 0)
            : head >= targetBlock.to
            ? head + res.markdown.length - targetBlock.text.length
            : Math.min(head, targetBlock.from + res.markdown.length);
          this.view.dispatch({
            changes: {
              from: targetBlock.from,
              to: targetBlock.to,
              insert: res.markdown,
            },
            selection: { anchor },
            annotations: [
              driftAutoFormatAnnotation.of(true),
              isolateHistory.of('full'),
              Transaction.addToHistory.of(true),
            ],
            effects: [
              setSettledBlockEffect.of({
                blockIndex: findBlockAtPos(nextDoc, anchor)?.index ?? null,
                justSettled: true,
              }),
            ],
          });

          this.lastFormatUndo = {
            from: targetBlock.from,
            to: targetBlock.from + res.markdown.length,
            rawText: targetBlock.text,
            formattedText: res.markdown,
            isLatestEdit: true,
          };
          const settledSnap = this.machine.onConversionComplete();
          this.pushIdleSnapshot(settledSnap, true);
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
                blockIndex: findBlockAtPos(currentDoc, this.view.state.selection.main.head)?.index ?? null,
                justSettled: false,
              }),
            ],
          });
          const settledSnap = this.machine.onConversionComplete();
          this.pushIdleSnapshot(settledSnap, true);
        }

        if (res.fallbackNote) {
          useEditorStore.getState().showStatusNote(res.fallbackNote);
        } else if (opts?.showAiNote || config.engineMode === 'local_ollama') {
          useEditorStore.getState().showStatusNote(changed ? 'Formatting applied' : 'Note unchanged');
        }
      } catch {
        if (!this.destroyed && this.docVersion === capturedVersion) {
          this.pushIdleSnapshot(this.machine.onConversionCancelled(), true);
          useEditorStore.getState().showStatusNote('Formatting failed · note unchanged');
        }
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
        useEditorStore.getState().setIdleSnapshot(EMPTY_IDLE_SNAPSHOT);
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
        key: 'Mod-Shift-a',
        run: () => {
          pluginInstance?.performAiPolish();
          return true;
        },
      },
      {
        key: 'Mod-Shift-A',
        run: () => {
          pluginInstance?.performAiPolish();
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
