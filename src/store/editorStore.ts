import { create } from 'zustand';
import { RAW_MARKDOWN_CONTENT } from '../data/patternsPlaceholder';
import {
  DEFAULT_CONVERSION_CONFIG,
  type ConversionConfig,
  type EngineMode,
} from '../types/ipc';
import type { IdlePhase, IdleSnapshot } from '../editor/idleStateMachine';
import {
  invokeCheckOllamaStatus,
  invokeConvertDocument,
  invokeLoadConfig,
  invokeSaveConfig,
} from '../utils/tauriIpc';

export type OllamaStatus = 'idle' | 'checking' | 'online' | 'offline';

export const MIN_IDLE_TIMEOUT_SEC = 1;
export const MAX_IDLE_TIMEOUT_SEC = 30;
const UNDO_BANNER_DURATION_MS = 4000;
const SAVE_DEBOUNCE_MS = 150;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export interface EditorActionsBridge {
  undoFormat: () => boolean;
  forceConvert: () => void;
  formatDocument: () => Promise<void>;
}

export interface UndoBannerState {
  visible: boolean;
  message: string;
  hovered: boolean;
  blockCount: number;
}

export interface EditorState {
  // Persisted ConversionConfig fields
  idleTimeoutMs: number;
  autoFormatEnabled: boolean;
  pauseLocked: boolean;
  isManualMode: boolean;
  engineMode: EngineMode;
  stripCodeComments: boolean;
  arrowsToTables: boolean;
  ollamaUrl: string;
  ollamaModel: string;
  ollamaStatus: OllamaStatus;
  configHydrated: boolean;

  // Live document & metrics
  documentText: string;
  languageHint: string;
  wordCount: number;
  detectedLanguage: string | null;

  // Live idle state snapshot
  idlePhase: IdlePhase;
  activeBlockId: string | null;
  settlingProgress: number;
  settlingRemainingMs: number;
  showCountdown: boolean;

  // Transient 4-second undo banner & quiet status note (e.g. Ollama fallback / watch sync)
  undoBanner: UndoBannerState;
  statusNote: string | null;

  // Imperative bridge to active CodeMirror view
  editorActions: EditorActionsBridge | null;
  aiPolishRequestId: number;

  // Hydration & persistence helpers
  getConversionConfig: () => ConversionConfig;
  hydrateConfig: () => Promise<void>;
  checkOllamaStatus: () => Promise<boolean>;

  // Persisted settings mutators
  setAutoFormatEnabled: (enabled: boolean) => void;
  togglePauseLocked: () => void;
  setPauseLocked: (locked: boolean) => void;
  setIdleTimeoutSec: (sec: number) => void;
  setManualMode: (manual?: boolean) => void;
  setEngineMode: (mode: EngineMode) => void;
  setStripCodeComments: (v: boolean) => void;
  setArrowsToTables: (v: boolean) => void;
  setOllamaUrl: (url: string) => void;
  setOllamaModel: (model: string) => void;

  // Document & editor telemetry actions
  setDocumentText: (text: string) => void;
  setLanguageHint: (hint: string) => void;
  setDetectedLanguage: (lang: string | null) => void;
  setIdleSnapshot: (snap: IdleSnapshot) => void;
  showUndoBanner: (blockCount?: number) => void;
  setUndoBannerHovered: (hovered: boolean) => void;
  dismissUndoBanner: () => void;
  showStatusNote: (note: string) => void;
  clearStatusNote: () => void;
  registerEditorActions: (actions: EditorActionsBridge | null) => void;
  triggerUndoFormat: () => boolean;
  triggerForceConvert: () => void;
  triggerAiPolish: () => void;
  triggerFormatDocument: () => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let undoBannerTimer: ReturnType<typeof setTimeout> | null = null;
let statusNoteTimer: ReturnType<typeof setTimeout> | null = null;
let ollamaCheckSeq = 0;

function schedulePersistConfig(get: () => EditorState, immediate = false): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const persist = () => {
    void invokeSaveConfig(get().getConversionConfig());
  };
  if (immediate) {
    persist();
  } else {
    saveTimer = setTimeout(() => {
      saveTimer = null;
      persist();
    }, SAVE_DEBOUNCE_MS);
  }
}

function clearUndoBannerTimer(): void {
  if (undoBannerTimer !== null) {
    clearTimeout(undoBannerTimer);
    undoBannerTimer = null;
  }
}

function startUndoBannerTimer(set: (partial: Partial<EditorState>) => void): void {
  clearUndoBannerTimer();
  undoBannerTimer = setTimeout(() => {
    undoBannerTimer = null;
    set({
      undoBanner: {
        visible: false,
        message: 'Formatted 1 block',
        hovered: false,
        blockCount: 0,
      },
    });
  }, UNDO_BANNER_DURATION_MS);
}

export const useEditorStore = create<EditorState>((set, get) => ({
  idleTimeoutMs: DEFAULT_CONVERSION_CONFIG.idleTimeoutMs,
  autoFormatEnabled: DEFAULT_CONVERSION_CONFIG.autoFormatEnabled,
  pauseLocked: DEFAULT_CONVERSION_CONFIG.pauseLocked,
  isManualMode: Boolean(DEFAULT_CONVERSION_CONFIG.isManualMode),
  engineMode: DEFAULT_CONVERSION_CONFIG.engineMode,
  stripCodeComments: DEFAULT_CONVERSION_CONFIG.stripCodeComments,
  arrowsToTables: DEFAULT_CONVERSION_CONFIG.arrowsToTables,
  ollamaUrl: DEFAULT_CONVERSION_CONFIG.ollamaUrl,
  ollamaModel: DEFAULT_CONVERSION_CONFIG.ollamaModel,
  ollamaStatus: 'idle',
  configHydrated: false,

  documentText: RAW_MARKDOWN_CONTENT,
  languageHint: '',
  wordCount: countWords(RAW_MARKDOWN_CONTENT),
  detectedLanguage: null,

  idlePhase: 'IDLE',
  activeBlockId: null,
  settlingProgress: 0,
  settlingRemainingMs: DEFAULT_CONVERSION_CONFIG.idleTimeoutMs,
  showCountdown: false,

  undoBanner: {
    visible: false,
    message: 'Formatted 1 block',
    hovered: false,
    blockCount: 0,
  },
  statusNote: null,

  editorActions: null,
  aiPolishRequestId: 0,

  getConversionConfig: () => {
    const s = get();
    return {
      idleTimeoutMs: s.idleTimeoutMs,
      autoFormatEnabled: s.autoFormatEnabled,
      pauseLocked: s.pauseLocked,
      isManualMode: s.isManualMode,
      engineMode: s.engineMode,
      stripCodeComments: s.stripCodeComments,
      arrowsToTables: s.arrowsToTables,
      ollamaUrl: s.ollamaUrl,
      ollamaModel: s.ollamaModel,
    };
  },

  hydrateConfig: async () => {
    const cfg = await invokeLoadConfig();
    const clampedMs = Math.min(
      MAX_IDLE_TIMEOUT_SEC * 1000,
      Math.max(MIN_IDLE_TIMEOUT_SEC * 1000, cfg.idleTimeoutMs),
    );
    set({
      idleTimeoutMs: clampedMs,
      autoFormatEnabled: cfg.autoFormatEnabled,
      pauseLocked: cfg.pauseLocked,
      isManualMode: Boolean(cfg.isManualMode),
      engineMode: cfg.engineMode,
      stripCodeComments: cfg.stripCodeComments,
      arrowsToTables: cfg.arrowsToTables,
      ollamaUrl: cfg.ollamaUrl,
      ollamaModel: cfg.ollamaModel,
      configHydrated: true,
    });
  },

  checkOllamaStatus: async () => {
    const url = get().ollamaUrl;
    const reqId = ++ollamaCheckSeq;
    set({ ollamaStatus: 'checking' });
    try {
      const online = await invokeCheckOllamaStatus(url);
      if (reqId === ollamaCheckSeq) {
        set({ ollamaStatus: online ? 'online' : 'offline' });
      }
      return online;
    } catch {
      if (reqId === ollamaCheckSeq) {
        set({ ollamaStatus: 'offline' });
      }
      return false;
    }
  },

  setAutoFormatEnabled: (enabled) => {
    set({ autoFormatEnabled: enabled });
    schedulePersistConfig(get, true);
  },

  togglePauseLocked: () => {
    set((s) => ({ pauseLocked: !s.pauseLocked }));
    schedulePersistConfig(get, true);
  },

  setPauseLocked: (locked) => {
    set({ pauseLocked: locked });
    schedulePersistConfig(get, true);
  },

  setIdleTimeoutSec: (sec) => {
    const clampedSec = Math.min(
      MAX_IDLE_TIMEOUT_SEC,
      Math.max(MIN_IDLE_TIMEOUT_SEC, sec),
    );
    set({
      idleTimeoutMs: Math.round(clampedSec * 1000),
      isManualMode: false,
    });
    schedulePersistConfig(get, false);
  },

  setManualMode: (manual = true) => {
    set({ isManualMode: manual });
    schedulePersistConfig(get, true);
  },

  setEngineMode: (mode) => {
    set({ engineMode: mode });
    schedulePersistConfig(get, true);
  },

  setStripCodeComments: (v) => {
    set({ stripCodeComments: v });
    schedulePersistConfig(get, true);
  },

  setArrowsToTables: (v) => {
    set({ arrowsToTables: v });
    schedulePersistConfig(get, true);
  },

  setOllamaUrl: (url) => {
    set((s) => ({
      ollamaUrl: url,
      ollamaStatus: url === s.ollamaUrl ? s.ollamaStatus : 'idle',
    }));
    schedulePersistConfig(get, false);
  },

  setOllamaModel: (model) => {
    set({ ollamaModel: model });
    schedulePersistConfig(get, false);
  },

  setDocumentText: (text) => {
    set({
      documentText: text,
      wordCount: countWords(text),
    });
  },

  setLanguageHint: (hint) => set({ languageHint: hint }),

  setDetectedLanguage: (lang) => set({ detectedLanguage: lang }),

  setIdleSnapshot: (snap) =>
    set({
      idlePhase: snap.phase,
      activeBlockId: snap.activeBlockId,
      settlingProgress: snap.progress,
      settlingRemainingMs: snap.remainingMs,
      showCountdown: snap.showCountdown,
    }),

  showUndoBanner: (blockCount = 1) => {
    const label =
      blockCount === 1
        ? 'Formatted 1 block'
        : `Formatted ${blockCount} blocks`;
    set({
      undoBanner: {
        visible: true,
        message: label,
        hovered: false,
        blockCount,
      },
    });
    startUndoBannerTimer(set);
  },

  setUndoBannerHovered: (hovered) => {
    const current = get().undoBanner;
    if (!current.visible) return;
    set({
      undoBanner: {
        ...current,
        hovered,
      },
    });
    if (hovered) {
      clearUndoBannerTimer();
    } else {
      startUndoBannerTimer(set);
    }
  },

  dismissUndoBanner: () => {
    clearUndoBannerTimer();
    set({
      undoBanner: {
        visible: false,
        message: 'Formatted 1 block',
        hovered: false,
        blockCount: 0,
      },
    });
  },

  showStatusNote: (note) => {
    if (statusNoteTimer !== null) {
      clearTimeout(statusNoteTimer);
    }
    set({ statusNote: note });
    statusNoteTimer = setTimeout(() => {
      statusNoteTimer = null;
      set({ statusNote: null });
    }, 5000);
  },

  clearStatusNote: () => {
    if (statusNoteTimer !== null) {
      clearTimeout(statusNoteTimer);
      statusNoteTimer = null;
    }
    set({ statusNote: null });
  },

  registerEditorActions: (actions) => set({ editorActions: actions }),

  triggerUndoFormat: () => {
    const actions = get().editorActions;
    if (!actions) return false;
    const ok = actions.undoFormat();
    if (ok) {
      get().dismissUndoBanner();
    }
    return ok;
  },

  triggerForceConvert: () => {
    get().editorActions?.forceConvert();
  },

  triggerAiPolish: () => {
    set((s) => ({ aiPolishRequestId: s.aiPolishRequestId + 1 }));
  },

  triggerFormatDocument: async () => {
    const actions = get().editorActions;
    if (actions) {
      await actions.formatDocument();
      return;
    }
    const state = get();
    if (!state.documentText.trim()) return;
    const res = await invokeConvertDocument(
      state.documentText,
      state.getConversionConfig(),
      state.languageHint,
    );
    if (res.fallbackNote) {
      state.showStatusNote(res.fallbackNote);
    }
    if (res.detectedLanguage) {
      state.setDetectedLanguage(res.detectedLanguage);
    }
    if (res.changed && res.markdown !== state.documentText) {
      state.setDocumentText(res.markdown);
      state.showStatusNote('Formatted document');
    }
  },
}));
