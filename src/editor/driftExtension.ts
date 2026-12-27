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
  cursorCharLeft,
  cursorCharRight,
  cursorLineBoundaryBackward,
  cursorLineBoundaryForward,
  cursorLineDown,
  cursorLineUp,
  defaultKeymap,
  history,
  historyKeymap,
  insertNewlineKeepIndent,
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

export interface FormatUndoSegment {
  from: number;
  to: number;
  rawText: string;
}

export interface FormatUndoRecord {
  segments: FormatUndoSegment[];
  isLatestEdit: boolean;
}

interface PendingDirtyRange {
  from: number;
  to: number;
}

function mergeDirtyRanges(ranges: PendingDirtyRange[]): PendingDirtyRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: PendingDirtyRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const next = sorted[i];
    if (next.from <= prev.to) {
      prev.to = Math.max(prev.to, next.to);
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
}

/**
 * Resolves dirty offset ranges to document blocks, coalescing contiguous dirty
 * blocks (separated only by blank lines with no untouched block in between) into
 * one span while keeping disjoint dirty blocks separate.
 */
export function resolveDirtyBlockSpans(
  docText: string,
  ranges: PendingDirtyRange[],
): DocumentBlock[] {
  if (ranges.length === 0) return [];
  const blocks = findBlocks(docText);
  if (blocks.length === 0) return [];

  const spans: DocumentBlock[] = [];
  let runStart: DocumentBlock | null = null;
  let runEnd: DocumentBlock | null = null;

  for (const block of blocks) {
    const isDirty = ranges.some((r) => block.to >= r.from && block.from <= r.to);
    if (isDirty) {
      if (!runStart) runStart = block;
      runEnd = block;
    } else if (runStart && runEnd) {
      spans.push({
        ...runStart,
        to: runEnd.to,
        text: docText.slice(runStart.from, runEnd.to),
      });
      runStart = null;
      runEnd = null;
    }
  }

  if (runStart && runEnd) {
    spans.push({
      ...runStart,
      to: runEnd.to,
      text: docText.slice(runStart.from, runEnd.to),
    });
  }

  return spans;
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
      current = {
        segments: current.segments.map((seg) => {
          const nextFrom = tr.changes.mapPos(seg.from, 1);
          const nextTo = tr.changes.mapPos(seg.to, -1);
          return {
            ...seg,
            from: Math.min(nextFrom, nextTo),
            to: Math.max(nextFrom, nextTo),
          };
        }),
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
  onUnfold: (pos: number, clickX?: number) => void,
): DecorationSet {
  const docText = state.doc.toString();
  const blocks = findBlocks(docText);
  const head = state.selection.main.head;
  const headLine = state.doc.lineAt(head);
  const headLineIsEmpty = headLine.text.trim().length === 0;
  const nextLineIsBlankOrEof =
    headLine.number === state.doc.lines ||
    state.doc.line(headLine.number + 1).text.trim().length === 0;
  const builder = new RangeSetBuilder<Decoration>();

  let headDecorated = false;

  const addStandaloneEmptyActiveLine = () => {
    builder.add(
      headLine.from,
      headLine.from,
      Decoration.line({
        attributes: {
          class: 'drift-cm-active-line drift-cm-active-first drift-cm-active-last',
        },
      }),
    );
    headDecorated = true;
  };

  for (const block of blocks) {
    if (!headDecorated && headLineIsEmpty && headLine.from < block.from) {
      addStandaloneEmptyActiveLine();
    }

    const startLine = state.doc.lineAt(block.from);
    const endLine = state.doc.lineAt(block.to);
    const cursorInBlock = head >= block.from && head <= block.to;
    // Keep the active block open when pressing Enter / Shift+Enter once at its end,
    // landing on the immediately adjacent empty line (with no blank separator between).
    const cursorOnTrailingNextLine =
      headLineIsEmpty &&
      headLine.number === endLine.number + 1 &&
      nextLineIsBlankOrEof;
    const isActiveRaw =
      (cursorInBlock || cursorOnTrailingNextLine) && settledBlockIndex !== block.index;

    if (isActiveRaw) {
      const activeEndLineNo = cursorOnTrailingNextLine ? headLine.number : endLine.number;
      for (let lineNo = startLine.number; lineNo <= activeEndLineNo; lineNo++) {
        const line = state.doc.line(lineNo);
        const classes = ['drift-cm-active-line'];
        if (lineNo === startLine.number) classes.push('drift-cm-active-first');
        if (lineNo === activeEndLineNo) classes.push('drift-cm-active-last');
        builder.add(
          line.from,
          line.from,
          Decoration.line({ attributes: { class: classes.join(' ') } }),
        );
      }
      if (headLine.number >= startLine.number && headLine.number <= activeEndLineNo) {
        headDecorated = true;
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

  if (!headDecorated && headLineIsEmpty) {
    addStandaloneEmptyActiveLine();
  }

  return builder.finish();
}

function createFlowDecorationField(
  initialTheme: ThemeMode,
  getView: () => EditorView | null,
): StateField<FlowDecorationState> {
  const handleUnfold = (pos: number, clickX?: number) => {
    const view = getView();
    if (!view) return;
    const safePos = Math.max(0, Math.min(pos, view.state.doc.length));
    view.dispatch({
      selection: { anchor: safePos },
      effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
      scrollIntoView: true,
    });
    view.focus();

    if (clickX !== undefined) {
      const line = view.state.doc.lineAt(safePos);
      const coords = view.coordsAtPos(line.from);
      if (coords) {
        const y = (coords.top + coords.bottom) / 2;
        const hit = view.posAtCoords({ x: clickX, y }, false);
        if (hit !== null) {
          const clamped = Math.max(line.from, Math.min(line.to, hit));
          if (clamped !== safePos) {
            view.dispatch({
              selection: { anchor: clamped },
              scrollIntoView: true,
            });
          }
        }
      }
    }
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
      let needsRebuild = tr.docChanged || tr.selection != null;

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
      // Ignore no-op DOMObserver selection syncs (same anchor & head) after Decoration.replace at EOF.
      const selectionMoved =
        tr.selection != null &&
        (tr.selection.main.head !== tr.startState.selection.main.head ||
          tr.selection.main.anchor !== tr.startState.selection.main.anchor);
      const isAutoFormat = Boolean(tr.annotation(driftAutoFormatAnnotation));
      if (!isAutoFormat && (tr.docChanged || selectionMoved)) {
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
    markdown({ addKeymap: false }),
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
          const changes = rec.segments.map((seg) => {
            const safeFrom = Math.max(0, Math.min(seg.from, docLen));
            const safeTo = Math.max(safeFrom, Math.min(seg.to, docLen));
            return { from: safeFrom, to: safeTo, insert: seg.rawText };
          });
          const lastChange = changes[changes.length - 1];
          const deltaBeforeLast = changes
            .slice(0, -1)
            .reduce((sum, c) => sum + c.insert.length - (c.to - c.from), 0);
          const anchor = lastChange
            ? Math.max(0, lastChange.from + deltaBeforeLast + lastChange.insert.length)
            : this.view.state.selection.main.head;
          this.view.dispatch({
            changes,
            selection: { anchor },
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
              segments: [{ from: 0, to: res.markdown.length, rawText: current }],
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
          key: 'Shift-Enter',
          run: insertNewlineKeepIndent,
        },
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
    // Track all dirty ranges across edits & cursor moves so earlier edited blocks never drop before settle.
    private pendingRanges: PendingDirtyRange[] = [];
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

      if (isExternal || isAutoFormat || isFormatUndo || isScopedSync) {
        this.pendingRanges = [];
      }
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
      const activeBlock = findBlockAtPos(docText, head);

      if (update.docChanged) {
        const mapped: PendingDirtyRange[] = [];
        for (const range of this.pendingRanges) {
          const from = update.changes.mapPos(range.from, -1);
          const to = update.changes.mapPos(range.to, 1);
          if (from <= to) mapped.push({ from, to });
        }
        update.changes.iterChangedRanges((_a, _b, start, end) => {
          mapped.push({ from: start, to: end });
        });

        const dirtySpans = resolveDirtyBlockSpans(docText, mapped);
        this.pendingRanges = mergeDirtyRanges(
          dirtySpans.map((span) => ({ from: span.from, to: span.to })),
        );
        const dirtyKey = dirtySpans.length > 0 ? dirtySpans.map((s) => s.id).join(',') : null;
        const snap = this.machine.onEdit(dirtyKey, now);
        this.pushIdleSnapshot(snap);
        this.syncOverlay(snap);
        if (dirtyKey) {
          this.ensureTicking();
        }
      } else if (update.selectionSet) {
        const dirtySpans = resolveDirtyBlockSpans(docText, this.pendingRanges);
        this.pendingRanges = mergeDirtyRanges(
          dirtySpans.map((span) => ({ from: span.from, to: span.to })),
        );
        const dirtyKey = dirtySpans.length > 0 ? dirtySpans.map((s) => s.id).join(',') : null;
        const snap = this.machine.onSelectionChange(dirtyKey ?? activeBlock?.id ?? null, now);
        this.pushIdleSnapshot(snap);
        this.syncOverlay(snap);
        if (dirtyKey) {
          this.ensureTicking();
        }
      } else if (update.geometryChanged && this.overlayEl.style.display !== 'none') {
        const dirtySpans = resolveDirtyBlockSpans(docText, this.pendingRanges);
        this.positionOverlay(activeBlock ?? dirtySpans[dirtySpans.length - 1] ?? null);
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
        const changes = rec.segments.map((seg) => {
          const safeFrom = Math.max(0, Math.min(seg.from, docLen));
          const safeTo = Math.max(safeFrom, Math.min(seg.to, docLen));
          return { from: safeFrom, to: safeTo, insert: seg.rawText };
        });
        const lastChange = changes[changes.length - 1];
        const deltaBeforeLast = changes
          .slice(0, -1)
          .reduce((sum, c) => sum + c.insert.length - (c.to - c.from), 0);
        const anchor = lastChange
          ? Math.max(0, lastChange.from + deltaBeforeLast + lastChange.insert.length)
          : this.view.state.selection.main.head;
        this.view.dispatch({
          changes,
          selection: { anchor },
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
        this.pendingRanges = [];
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
      const head = this.view.state.selection.main.head;
      const dirtySpans = resolveDirtyBlockSpans(docText, this.pendingRanges);
      const activeBlock = findBlockAtPos(docText, head);
      const targets =
        dirtySpans.length > 0
          ? dirtySpans
          : activeBlock
            ? [activeBlock]
            : head > 0
              ? (() => {
                  const prev = findBlockAtPos(docText, head - 1);
                  return prev ? [prev] : [];
                })()
              : [];
      if (targets.length === 0) return;
      const snap = this.machine.forceConvert(targets.map((b) => b.id).join(','));
      this.pushIdleSnapshot(snap, true);
      if (snap.shouldConvert) {
        void this.runConversions(targets);
      }
    }

    public performAiPolish(): void {
      const docText = this.view.state.doc.toString();
      const head = this.view.state.selection.main.head;
      const dirtySpans = resolveDirtyBlockSpans(docText, this.pendingRanges);
      const activeBlock = findBlockAtPos(docText, head);
      const targets =
        dirtySpans.length > 0 ? dirtySpans : activeBlock ? [activeBlock] : [];
      if (targets.length > 0) {
        const snap = this.machine.forceConvert(targets.map((b) => b.id).join(','));
        this.pushIdleSnapshot(snap, true);
        if (snap.shouldConvert) {
          void this.runConversions(targets, {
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
            segments: [{ from: 0, to: res.markdown.length, rawText: rawDoc }],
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
          const spans = resolveDirtyBlockSpans(
            this.view.state.doc.toString(),
            this.pendingRanges,
          );
          if (spans.length > 0) {
            void this.runConversions(spans, { engineModeOverride: 'local_instant' });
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

    private async runConversions(
      targetSpans: DocumentBlock[],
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
        const results = [];
        for (const targetBlock of targetSpans) {
          const result = await invokeConvertBlock({
            blockId: targetBlock.id,
            rawText: targetBlock.text,
            languageHint: store.languageHint,
            config,
          });
          if (this.destroyed || this.docVersion !== capturedVersion) return;
          const reviewed = await reviewHeading(
            targetBlock.text,
            result,
            this.view.state.doc.toString(),
            targetBlock.from,
          );
          if (this.destroyed || this.docVersion !== capturedVersion) return;
          results.push(reviewed);
        }

        this.pendingRanges = [];

        let lastDetectedLanguage: string | null = null;
        let lastFallbackNote: string | undefined;
        for (const res of results) {
          if (res.detectedLanguage) lastDetectedLanguage = res.detectedLanguage;
          if (res.fallbackNote) lastFallbackNote = res.fallbackNote;
        }
        if (lastDetectedLanguage) {
          useEditorStore.getState().setDetectedLanguage(lastDetectedLanguage);
        }

        const currentDoc = this.view.state.doc.toString();
        const changeSpecs: Array<{ from: number; to: number; insert: string }> = [];
        const undoSegments: FormatUndoSegment[] = [];
        const historyTargets: Array<{ block: DocumentBlock; markdown: string }> = [];
        let offsetDelta = 0;

        for (let i = 0; i < targetSpans.length; i++) {
          const span = targetSpans[i];
          const res = results[i];
          if (currentDoc.slice(span.from, span.to) !== span.text) {
            this.machine.onConversionCancelled();
            return;
          }
          if (res.changed && res.markdown !== span.text) {
            changeSpecs.push({ from: span.from, to: span.to, insert: res.markdown });
            const nextFrom = span.from + offsetDelta;
            undoSegments.push({
              from: nextFrom,
              to: nextFrom + res.markdown.length,
              rawText: span.text,
            });
            offsetDelta += res.markdown.length - span.text.length;
            historyTargets.push({ block: span, markdown: res.markdown });
          }
        }

        const changed = changeSpecs.length > 0;
        if (changed) {
          const changeSet = this.view.state.changes(changeSpecs);
          const nextDoc = changeSet.apply(this.view.state.doc).toString();
          const head = this.view.state.selection.main.head;

          let anchor = head;
          let cumulativeDelta = 0;
          for (let i = 0; i < targetSpans.length; i++) {
            const span = targetSpans[i];
            const res = results[i];
            if (!res.changed || res.markdown === span.text) continue;
            const delta = res.markdown.length - span.text.length;
            if (head >= span.to) {
              cumulativeDelta += delta;
            } else if (head >= span.from) {
              anchor = res.suggestHeading
                ? head + cumulativeDelta + 3
                : Math.min(
                    head + cumulativeDelta,
                    span.from + cumulativeDelta + res.markdown.length,
                  );
              cumulativeDelta = 0;
              break;
            } else {
              break;
            }
          }
          anchor = Math.max(0, Math.min(nextDoc.length, anchor + cumulativeDelta));

          const anchorInConverted = undoSegments.some(
            (seg) =>
              (anchor >= seg.from && anchor <= seg.to) ||
              (anchor === seg.to + 1 && nextDoc[anchor - 1] === '\n'),
          );
          const settledTarget = anchorInConverted
            ? (findBlockAtPos(nextDoc, anchor) ??
                (anchor > 0 && nextDoc[anchor - 1] === '\n'
                  ? findBlockAtPos(nextDoc, anchor - 1)
                  : null))
            : null;

          this.view.dispatch({
            changes: changeSpecs,
            selection: { anchor },
            annotations: [
              driftAutoFormatAnnotation.of(true),
              isolateHistory.of('full'),
              Transaction.addToHistory.of(true),
            ],
            effects: [
              setSettledBlockEffect.of({
                blockIndex: settledTarget?.index ?? null,
                justSettled: true,
              }),
            ],
          });

          this.lastFormatUndo = {
            segments: undoSegments,
            isLatestEdit: true,
          };
          const settledSnap = this.machine.onConversionComplete();
          this.pushIdleSnapshot(settledSnap, true);
          useEditorStore.getState().showUndoBanner(changeSpecs.length);

          const ws = useWorkspaceStore.getState();
          const activeFile = ws.getActiveFile();
          if (ws.rootPath && activeFile) {
            for (const item of historyTargets) {
              void invokeRecordHistorySnapshot(ws.rootPath, {
                blockId: item.block.id,
                filePath: activeFile.path,
                beforeRaw: item.block.text,
                afterMarkdown: item.markdown,
                timestampMs: Date.now(),
              });
            }
          }

          if (this.washTimer !== null) window.clearTimeout(this.washTimer);
          this.washTimer = window.setTimeout(() => {
            if (!this.destroyed) {
              this.view.dispatch({ effects: [clearJustSettledEffect.of(null)] });
            }
          }, 340);
        } else {
          // Even if already valid Markdown (idempotent), settle the block cleanly without adding an empty undo step.
          const head = this.view.state.selection.main.head;
          const settledTarget =
            findBlockAtPos(currentDoc, head) ??
            (head > 0 && currentDoc[head - 1] === '\n'
              ? findBlockAtPos(currentDoc, head - 1)
              : null);
          this.view.dispatch({
            effects: [
              setSettledBlockEffect.of({
                blockIndex: settledTarget?.index ?? null,
                justSettled: false,
              }),
            ],
          });
          const settledSnap = this.machine.onConversionComplete();
          this.pushIdleSnapshot(settledSnap, true);
        }

        if (lastFallbackNote) {
          useEditorStore.getState().showStatusNote(lastFallbackNote);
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
      const dirtySpans = resolveDirtyBlockSpans(docText, this.pendingRanges);
      const block =
        findBlockAtPos(docText, this.view.state.selection.main.head) ??
        dirtySpans[dirtySpans.length - 1] ??
        null;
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

  const unfoldOnBoundaryMove = (move: (view: EditorView) => boolean) => (view: EditorView): boolean => {
    const flowState = view.state.field(flowField, false);
    const beforeHead = view.state.selection.main.head;
    const moved = move(view);
    if (
      flowState &&
      flowState.settledBlockIndex !== null &&
      view.state.selection.main.head === beforeHead
    ) {
      view.dispatch({
        effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
        scrollIntoView: true,
      });
      return true;
    }
    return moved;
  };

  const flowMouseHandler = EditorView.domEventHandlers({
    keydown(event, view) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false;
      if (
        event.key.length === 1 ||
        event.key === 'Enter' ||
        event.key === 'Backspace' ||
        event.key === 'Delete'
      ) {
        const flowState = view.state.field(flowField, false);
        if (flowState && flowState.settledBlockIndex !== null) {
          view.dispatch({
            effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
            scrollIntoView: true,
          });
        }
      }
      return false;
    },
    beforeinput(event, view) {
      const flowState = view.state.field(flowField, false);
      if (!flowState || flowState.settledBlockIndex === null) return false;
      if (event.inputType === 'insertText' && event.data) {
        event.preventDefault();
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: event.data },
          selection: { anchor: from + event.data.length },
          effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
          scrollIntoView: true,
          userEvent: 'input.type',
        });
        return true;
      }
      view.dispatch({
        effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
        scrollIntoView: true,
      });
      return false;
    },
    mousedown(event, view) {
      if (event.button !== 0) return false;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-settled-block="true"], .cm-line')) return false;
      const flowState = view.state.field(flowField, false);
      if (flowState && flowState.settledBlockIndex !== null) {
        const end = view.state.doc.length;
        view.dispatch({
          selection: { anchor: end },
          effects: [setSettledBlockEffect.of({ blockIndex: null, justSettled: false })],
          scrollIntoView: true,
        });
        view.focus();
      }
      return false;
    },
  });

  const driftKeymap = Prec.high(
    keymap.of([
      {
        key: 'Shift-Enter',
        run: insertNewlineKeepIndent,
      },
      {
        key: 'ArrowRight',
        run: unfoldOnBoundaryMove(cursorCharRight),
      },
      {
        key: 'ArrowLeft',
        run: unfoldOnBoundaryMove(cursorCharLeft),
      },
      {
        key: 'ArrowDown',
        run: unfoldOnBoundaryMove(cursorLineDown),
      },
      {
        key: 'ArrowUp',
        run: unfoldOnBoundaryMove(cursorLineUp),
      },
      {
        key: 'End',
        run: unfoldOnBoundaryMove(cursorLineBoundaryForward),
      },
      {
        key: 'Home',
        run: unfoldOnBoundaryMove(cursorLineBoundaryBackward),
      },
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
    flowMouseHandler,
    driftKeymap,
    keymap.of([...defaultKeymap, ...historyKeymap]),
  );

  return extensions;
}
