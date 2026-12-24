import { create } from 'zustand';
import {
  RAW_JS_SOURCE_LINES,
  RAW_MARKDOWN_CONTENT,
  WORKSPACE_FILES as DEMO_FILES,
  WORKSPACE_NAME as DEMO_WORKSPACE_NAME,
} from '../data/patternsPlaceholder';
import type {
  SourceFileEntry,
  SourceFileUpdatedEvent,
  WorkspaceFile,
} from '../types/ipc';
import {
  invokeCreateNote,
  invokeConvertDocument,
  invokeOpenWorkspaceFolder,
  invokeReadFile,
  invokeRenameOrDeleteNote,
  invokeStopWatching,
  invokeWatchSourceFile,
  invokeWriteFile,
  isTauriRuntime,
  pickWorkspaceFolder,
} from '../utils/tauriIpc';
import { countWords, useEditorStore } from './editorStore';

const AUTO_SAVE_DEBOUNCE_MS = 500;

export type SaveStatus = 'saved' | 'saving' | 'unsaved';

const INITIAL_DEMO_FILES: WorkspaceFile[] = DEMO_FILES.map((f) => ({
  id: f.id,
  name: f.name,
  path: `${DEMO_WORKSPACE_NAME}/${f.name}`,
  linkedSource: f.linkedSource,
  linkedSourcePath: f.linkedSource
    ? `${DEMO_WORKSPACE_NAME}/${f.linkedSource}`
    : undefined,
  wordCount: f.wordCount,
}));

const INITIAL_DEMO_CONTENTS: Record<string, string> = {
  patterns: RAW_MARKDOWN_CONTENT,
  'object-iteration':
    '# Object Iteration Patterns\n\n## Layer 1: Traversing Keys & Entries\n\nUse `Object.entries(obj)` to iterate key-value pairs cleanly.\n',
  'class-static-inheritance':
    '# Class Static & Inheritance\n\nStatic methods belong to the constructor, not instances.\n',
  'array-object':
    '# Array & Object Transforms\n\nCombine `.filter()`, `.map()`, and `.reduce()` for composable pipelines.\n',
};

function inferLangHintFromName(name?: string): string | null {
  if (!name) return null;
  const dotIndex = name.lastIndexOf('.');
  if (dotIndex === -1) return null;
  const ext = name.slice(dotIndex + 1).toLowerCase();
  switch (ext) {
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'js';
    case 'ts':
    case 'tsx':
      return 'ts';
    case 'py':
      return 'py';
    case 'rs':
      return 'rs';
    case 'sql':
      return 'sql';
    case 'sh':
    case 'bash':
      return 'bash';
    case 'json':
      return 'json';
    case 'html':
      return 'html';
    case 'css':
      return 'css';
    default:
      return null;
  }
}

function syncEditorLanguage(sourceName?: string | null): void {
  const lang = inferLangHintFromName(sourceName ?? undefined);
  const editor = useEditorStore.getState();
  editor.setLanguageHint(lang ?? '');
  editor.setDetectedLanguage(lang);
}

export interface WorkspaceState {
  isDemoWorkspace: boolean;
  rootPath: string | null;
  folderName: string;
  files: WorkspaceFile[];
  sourceFiles: SourceFileEntry[];
  activeFileId: string;
  saveStatus: SaveStatus;
  watchedSourceName: string | null;
  watchedSourcePath: string | null;
  watchedSourceContent: string;
  lastWatchSyncAt: number | null;
  errorMessage: string | null;

  getActiveFile: () => WorkspaceFile | null;
  openFolderDialog: () => Promise<void>;
  openFolderPath: (path: string) => Promise<void>;
  selectFile: (fileId: string) => Promise<void>;
  createNewNote: (name: string) => Promise<void>;
  renameNote: (fileId: string, newName: string) => Promise<void>;
  deleteNote: (fileId: string) => Promise<void>;
  linkSourceFile: (sourcePath: string | null) => Promise<void>;
  scheduleAutoSave: (content: string) => void;
  updateWatchedSourceContent: (content: string) => void;
  applySourceFileUpdate: (payload: SourceFileUpdatedEvent) => void;
  clearError: () => void;
}

const demoBuffers: Record<string, string> = { ...INITIAL_DEMO_CONTENTS };

function createSaveQueue() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { path: string; content: string } | null = null;
  let saveError: string | null = null;
  let writing: Promise<boolean> | null = null;

  async function flush(): Promise<boolean> {
    clearTimeout(timer);
    while (writing) {
      if (!(await writing)) return false;
    }
    if (!pending) return true;
    const edit = pending;
    useWorkspaceStore.setState({ saveStatus: 'saving' });
    writing = invokeWriteFile(edit.path, edit.content)
      .then(() => {
        if (pending === edit) pending = null;
        if (saveError && useWorkspaceStore.getState().errorMessage === saveError) {
          useWorkspaceStore.getState().clearError();
        }
        saveError = null;
        return true;
      })
      .catch((err) => {
        const reason = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
        saveError = `Not saved: ${reason || edit.path}. Check write permissions and free space, then edit or close again to retry.`;
        useWorkspaceStore.setState({ errorMessage: saveError });
        return false;
      })
      .finally(() => {
        writing = null;
        useWorkspaceStore.setState({ saveStatus: hasPendingEdits() ? 'unsaved' : 'saved' });
      });
    return writing;
  }

  return {
    hasPending: () => pending !== null,
    async suspend() {
      clearTimeout(timer);
      await writing;
    },
    discard(path: string) {
      if (pending?.path !== path) return;
      clearTimeout(timer);
      pending = null;
    },
    flush,
    schedule(path: string, content: string) {
      clearTimeout(timer);
      pending = { path, content };
      useWorkspaceStore.setState({ saveStatus: 'unsaved' });
      timer = setTimeout(() => void flush(), AUTO_SAVE_DEBOUNCE_MS);
    },
  };
}

const notes = createSaveQueue();
const sources = createSaveQueue();
const hasPendingEdits = () => notes.hasPending() || sources.hasPending();
let pendingPreview: { source: string; target: string; content: string } | null = null;

// The native watcher debounces for 250 ms. Switching or closing stops it, so
// request its current conversion before leaving a freshly edited source.
async function finishSourceEdit() {
  while (sources.hasPending()) {
    if (!(await sources.flush())) return false;
  }
  const edit = pendingPreview;
  if (!edit) return true;
  const editor = useEditorStore.getState();
  if (editor.pauseLocked || editor.isManualMode || !editor.autoFormatEnabled) {
    pendingPreview = null;
    return true;
  }
  try {
    const update = await invokeWatchSourceFile(edit.source, edit.target, editor.getConversionConfig());
    if (pendingPreview === edit && update?.sourceContent === edit.content) {
      await useWorkspaceStore.getState().applySourceFileUpdate(update);
    }
    if (pendingPreview === edit) pendingPreview = null;
    return true;
  } catch (err) {
    useWorkspaceStore.setState({ errorMessage: err instanceof Error ? err.message : 'Source sync failed' });
    return false;
  }
}

export async function flushPendingEdits() {
  // An edit can arrive while IPC is in flight. Never replace a dirty buffer.
  while (hasPendingEdits() || pendingPreview) {
    if (!(await finishSourceEdit()) || !(await notes.flush())) return false;
  }
  return true;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  isDemoWorkspace: true,
  rootPath: null,
  folderName: DEMO_WORKSPACE_NAME,
  files: INITIAL_DEMO_FILES,
  sourceFiles: [
    {
      name: 'patterns.js',
      path: `${DEMO_WORKSPACE_NAME}/patterns.js`,
      extension: 'js',
    },
  ],
  activeFileId: INITIAL_DEMO_FILES[0].id,
  saveStatus: 'saved',
  watchedSourceName: 'patterns.js',
  watchedSourcePath: `${DEMO_WORKSPACE_NAME}/patterns.js`,
  watchedSourceContent: RAW_JS_SOURCE_LINES.join('\n'),
  lastWatchSyncAt: null,
  errorMessage: null,

  getActiveFile: () => {
    const s = get();
    return s.files.find((f) => f.id === s.activeFileId) ?? null;
  },

  openFolderDialog: async () => {
    if (!isTauriRuntime()) {
      set({ errorMessage: 'Open DriftMD on desktop to choose a folder. Browser notes are temporary.' });
      return;
    }
    try {
      const selected = await pickWorkspaceFolder();
      if (!selected) return;
      await get().openFolderPath(selected);
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : 'Failed to open folder dialog',
      });
    }
  },

  openFolderPath: async (path: string) => {
    if (!(await flushPendingEdits())) return;
    await invokeStopWatching();

    try {
      const tree = await invokeOpenWorkspaceFolder(path);
      if (hasPendingEdits()) return;
      const firstFile = tree.files[0] ?? null;

      set({
        isDemoWorkspace: false,
        rootPath: tree.rootPath,
        folderName: tree.folderName,
        files: tree.files,
        sourceFiles: tree.sourceFiles,
        // Mount the editor only once selectFile has the new note's text.
        activeFileId: '',
        saveStatus: 'saved',
        watchedSourceName: null,
        watchedSourcePath: null,
        watchedSourceContent: '',
        lastWatchSyncAt: null,
        errorMessage: null,
      });

      if (firstFile) {
        await get().selectFile(firstFile.id);
      } else {
        useEditorStore.getState().setDocumentText('');
        syncEditorLanguage(null);
      }
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : 'Failed to open workspace folder',
      });
    }
  },

  selectFile: async (fileId: string) => {
    const state = get();
    const target = state.files.find((f) => f.id === fileId);
    if (!target) return;

    if (!(await flushPendingEdits())) return;

    if (state.isDemoWorkspace) {
      const prevId = state.activeFileId;
      if (prevId) {
        demoBuffers[prevId] = useEditorStore.getState().documentText;
      }
      const nextContent = demoBuffers[target.id] ?? `# ${target.name}\n\n`;
      set({
        activeFileId: target.id,
        saveStatus: 'saved',
        watchedSourceName: target.linkedSource ?? null,
        watchedSourcePath: target.linkedSourcePath ?? null,
        watchedSourceContent: target.linkedSource
          ? RAW_JS_SOURCE_LINES.join('\n')
          : '',
      });
      useEditorStore.getState().setDocumentText(nextContent);
      syncEditorLanguage(target.linkedSource);
      return;
    }

    try {
      const payload = await invokeReadFile(target.path);
      if (hasPendingEdits() || get().rootPath !== state.rootPath || get().activeFileId !== state.activeFileId) return;
      set({
        activeFileId: target.id,
        saveStatus: 'saved',
        errorMessage: null,
      });
      useEditorStore.getState().setDocumentText(payload.content);
      syncEditorLanguage(target.linkedSource);

      // Auto-start companion watcher if a matched source file exists (e.g. patterns.js <-> patterns.md).
      if (target.linkedSourcePath) {
        await get().linkSourceFile(target.linkedSourcePath);
      } else {
        await invokeStopWatching();
        set({
          watchedSourceName: null,
          watchedSourcePath: null,
          watchedSourceContent: '',
        });
      }
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : `Failed to read ${target.name}`,
      });
    }
  },

  createNewNote: async (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const state = get();

    if (state.isDemoWorkspace || !state.rootPath) {
      const prevId = state.activeFileId;
      if (prevId) {
        demoBuffers[prevId] = useEditorStore.getState().documentText;
      }
      const filename = trimmed.toLowerCase().endsWith('.md')
        ? trimmed
        : `${trimmed}.md`;
      const id = `demo-${Date.now()}`;
      const stem = filename.replace(/\.md$/i, '');
      const initial = `# ${stem}\n\n`;
      const newFile: WorkspaceFile = {
        id,
        name: filename,
        path: `${state.folderName}/${filename}`,
        wordCount: countWords(initial),
      };
      demoBuffers[id] = initial;
      set((s) => ({
        files: [...s.files, newFile],
        activeFileId: id,
        saveStatus: 'saved',
        watchedSourceName: null,
        watchedSourcePath: null,
        watchedSourceContent: '',
      }));
      useEditorStore.getState().setDocumentText(initial);
      syncEditorLanguage(null);
      return;
    }

    try {
      const created = await invokeCreateNote(state.rootPath, trimmed);
      set((s) => ({
        files: [...s.files, created].sort((a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
        ),
        errorMessage: null,
      }));
      await get().selectFile(created.id);
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : 'Failed to create note',
      });
    }
  },

  renameNote: async (fileId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const state = get();
    const target = state.files.find((f) => f.id === fileId);
    if (!target) return;

    if (state.isDemoWorkspace) {
      const filename = trimmed.toLowerCase().endsWith('.md')
        ? trimmed
        : `${trimmed}.md`;
      set((s) => ({
        files: s.files.map((f) =>
          f.id === fileId
            ? { ...f, name: filename, path: `${s.folderName}/${filename}` }
            : f,
        ),
      }));
      return;
    }

    try {
      if (state.activeFileId === fileId && !(await flushPendingEdits())) return;
      const updated = await invokeRenameOrDeleteNote(
        target.path,
        'rename',
        trimmed,
      );
      if (!updated) return;
      const wasActive = state.activeFileId === fileId;
      set((s) => ({
        files: s.files
          .map((f) =>
            f.id === fileId
              ? {
                  ...updated,
                  linkedSource: updated.linkedSource,
                  linkedSourcePath: updated.linkedSourcePath,
                }
              : f,
          )
          .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
        activeFileId: wasActive ? updated.id : s.activeFileId,
        errorMessage: null,
      }));

      if (wasActive) {
        if (updated.linkedSourcePath) {
          await get().linkSourceFile(updated.linkedSourcePath);
        } else {
          await invokeStopWatching();
          set({
            watchedSourceName: null,
            watchedSourcePath: null,
            watchedSourceContent: '',
          });
          syncEditorLanguage(null);
        }
      }
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : 'Failed to rename note',
      });
    }
  },

  deleteNote: async (fileId: string) => {
    const state = get();
    const target = state.files.find((f) => f.id === fileId);
    if (!target) return;

    const wasActive = state.activeFileId === fileId;
    if (wasActive) {
      while (sources.hasPending()) {
        if (!(await sources.flush())) return;
      }
      await notes.suspend();
    }

    if (!state.isDemoWorkspace) {
      try {
        await invokeRenameOrDeleteNote(target.path, 'delete');
        if (wasActive) {
          notes.discard(target.path);
          pendingPreview = null;
          set({ saveStatus: 'saved' });
        }
      } catch (err) {
        if (wasActive) void notes.flush();
        set({
          errorMessage:
            err instanceof Error ? err.message : 'Failed to delete note',
        });
        return;
      }
    }

    const remaining = state.files.filter((f) => f.id !== fileId);
    set({
      files: remaining,
      activeFileId: wasActive ? '' : state.activeFileId,
      errorMessage: null,
    });

    if (wasActive) {
      if (remaining[0]) {
        await get().selectFile(remaining[0].id);
      } else {
        await invokeStopWatching();
        set({
          watchedSourceName: null,
          watchedSourcePath: null,
          watchedSourceContent: '',
        });
        useEditorStore.getState().setDocumentText('');
        syncEditorLanguage(null);
      }
    }
  },

  linkSourceFile: async (sourcePath: string | null) => {
    const state = get();
    const active = state.getActiveFile();
    if (!active) return;

    if (!(await flushPendingEdits()) || get().activeFileId !== active.id) return;

    if (!sourcePath) {
      await invokeStopWatching();
      set((s) => ({
        watchedSourceName: null,
        watchedSourcePath: null,
        watchedSourceContent: '',
        files: s.files.map((f) =>
          f.id === active.id
            ? { ...f, linkedSource: undefined, linkedSourcePath: undefined }
            : f,
        ),
      }));
      syncEditorLanguage(null);
      return;
    }

    const entry = state.sourceFiles.find((sf) => sf.path === sourcePath);
    const sourceName =
      entry?.name ?? sourcePath.split(/[\\/]/).pop() ?? 'source';

    set((s) => ({
      watchedSourceName: sourceName,
      watchedSourcePath: sourcePath,
      files: s.files.map((f) =>
        f.id === active.id
          ? { ...f, linkedSource: sourceName, linkedSourcePath: sourcePath }
          : f,
      ),
    }));

    syncEditorLanguage(sourceName);

    if (state.isDemoWorkspace || !isTauriRuntime()) {
      set({ watchedSourceContent: RAW_JS_SOURCE_LINES.join('\n') });
      return;
    }

    try {
      const initial = await invokeWatchSourceFile(
        sourcePath,
        active.path,
        useEditorStore.getState().getConversionConfig(),
      );
      if (initial && get().activeFileId === active.id && get().watchedSourcePath === sourcePath &&
          !sources.hasPending()) {
        set({
          watchedSourceContent: initial.sourceContent,
          lastWatchSyncAt: Date.now(),
        });
      }
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : `Failed to watch ${sourceName}`,
      });
    }
  },

  scheduleAutoSave: (content: string) => {
    const state = get();
    const active = state.getActiveFile();
    if (!active) return;

    const words = countWords(content);
    set((s) => ({
      saveStatus: s.isDemoWorkspace ? 'saved' : 'unsaved',
      files: s.files.map((f) =>
        f.id === active.id ? { ...f, wordCount: words } : f,
      ),
    }));

    if (state.isDemoWorkspace) {
      demoBuffers[active.id] = content;
      return;
    }

    pendingPreview = null;
    notes.schedule(active.path, content);
  },

  updateWatchedSourceContent: (content: string) => {
    const state = get();
    set({
      watchedSourceContent: content,
      lastWatchSyncAt: Date.now(),
    });

    if (state.isDemoWorkspace || !state.watchedSourcePath) {
      return;
    }

    const active = state.getActiveFile();
    if (active) pendingPreview = { source: state.watchedSourcePath, target: active.path, content };
    sources.schedule(state.watchedSourcePath, content);
  },

  applySourceFileUpdate: async (payload: SourceFileUpdatedEvent) => {
    const state = get();
    if (payload.sourcePath !== state.watchedSourcePath ||
        payload.targetMdPath.toLowerCase() !== state.getActiveFile()?.path.toLowerCase()) return;
    if ((pendingPreview || sources.hasPending()) && state.watchedSourceContent !== payload.sourceContent) return;
    set({
      watchedSourceContent: payload.sourceContent,
      lastWatchSyncAt: Date.now(),
    });

    if (payload.detectedLanguage) {
      useEditorStore.getState().setDetectedLanguage(payload.detectedLanguage);
    }

    const editor = useEditorStore.getState();
    if (!payload.convertedMarkdown.trim() || editor.pauseLocked ||
        !editor.autoFormatEnabled || editor.isManualMode) {
      pendingPreview = null;
      if (editor.pauseLocked) {
        editor.showStatusNote(`Auto-sync paused for ${state.watchedSourceName ?? 'source'}`);
      }
      return;
    }
    let markdown = payload.convertedMarkdown;
    let note = `Synced from ${state.watchedSourceName ?? 'source'}`;
    if (editor.engineMode === 'local_ollama') {
      try {
        const res = await invokeConvertDocument(markdown, editor.getConversionConfig(), editor.languageHint);
        markdown = res.markdown;
        note = res.fallbackNote ?? note;
      } catch {
        note = 'Ollama unavailable · using Local Instant';
      }
      const current = useEditorStore.getState();
      const workspace = get();
      if (
        current.pauseLocked || current.isManualMode || !current.autoFormatEnabled ||
        current.engineMode !== editor.engineMode || current.documentText !== editor.documentText ||
        workspace.activeFileId !== state.activeFileId || workspace.watchedSourcePath !== payload.sourcePath ||
        workspace.watchedSourceContent !== payload.sourceContent
      ) return;
    }
    editor.setDocumentText(markdown);
    get().scheduleAutoSave(markdown);
    editor.showStatusNote(note);
  },

  clearError: () => set({ errorMessage: null }),
}));

// Seed editor language metadata from the initial demo file (patterns.md <-> patterns.js).
syncEditorLanguage(INITIAL_DEMO_FILES[0]?.linkedSource);
