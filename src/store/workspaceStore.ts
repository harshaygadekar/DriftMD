import { create } from 'zustand';
import {
  RAW_JS_SOURCE_LINES,
  RAW_MARKDOWN_CONTENT,
  WORKSPACE_FILES as DEMO_FILES,
  WORKSPACE_NAME as DEMO_WORKSPACE_NAME,
} from '../data/patternsPlaceholder';
import type {
  ConflictReason,
  LineEnding,
  NoteFileChangedEvent,
  SourceFileEntry,
  SourceFileUpdatedEvent,
  WorkspaceFile,
  WriteFileResult,
} from '../types/ipc';
import {
  applyLineEnding,
  detectLineEnding,
  normalizeToLf,
  resolveSaveLineEnding,
  type SaveLineEnding,
} from '../utils/lineEndings';
import {
  applySyncRegionUpdate,
  insertSyncRegion,
} from '../utils/syncRegion';
import {
  DriftIpcError,
  invokeConvertDocument,
  invokeCreateNote,
  invokeOpenWorkspaceFolder,
  invokeReadFile,
  invokeRenameOrDeleteNote,
  invokeSaveNoteCopy,
  invokeStopWatching,
  invokeStopWatchingNote,
  invokeWatchNoteFile,
  invokeWatchSourceFile,
  invokeWriteFile,
  isTauriRuntime,
  parseIpcError,
  pickWorkspaceFolder,
} from '../utils/tauriIpc';
import { countWords, useEditorStore } from './editorStore';

const AUTO_SAVE_DEBOUNCE_MS = 500;

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'conflict' | 'error';

export interface NoteConflictState {
  path: string;
  fileName: string;
  reason: ConflictReason;
  expectedRevision: string | null;
  diskRevision: string | null;
  diskContent: string | null;
  diskLineEnding: LineEnding | null;
  diskError: string | null;
  localContent: string;
  staleNotice: string | null;
  detectedAt: number;
}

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

function samePath(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

function fileNameFromPath(filePath: string): string {
  const cleaned = filePath.replace(/\\/g, '/');
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function formatIpcFailure(err: unknown, context: string): string {
  const ipc = parseIpcError(err, context);
  if (ipc.code === 'workspace_locked') {
    return 'This folder is already open in another DriftMD window. Switch to that window or close it first.';
  }
  if (ipc.code === 'invalid_utf8' && ipc.detail) {
    return `${ipc.message} (${ipc.detail})`;
  }
  return ipc.message || context;
}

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
  activeFileRevision: string | null;
  activeFileLineEnding: LineEnding;
  activeFileSaveLineEnding: SaveLineEnding;
  saveStatus: SaveStatus;
  canRetrySave: boolean;
  noteConflict: NoteConflictState | null;
  isResolvingConflict: boolean;
  watchedSourceName: string | null;
  watchedSourcePath: string | null;
  watchedSourceContent: string;
  watchedSourceRevision: string | null;
  watchedSourceLineEnding: LineEnding;
  watchedSourceSaveLineEnding: SaveLineEnding;
  lastConvertedSourceMarkdown: string | null;
  lastWatchSyncAt: number | null;
  errorMessage: string | null;

  getActiveFile: () => WorkspaceFile | null;
  openFolderDialog: () => Promise<void>;
  openFolderPath: (path: string) => Promise<void>;
  selectFile: (fileId: string) => Promise<void>;
  createNewNote: (name: string) => Promise<void>;
  renameNote: (fileId: string, newName: string) => Promise<void>;
  deleteNote: (fileId: string) => Promise<boolean>;
  linkSourceFile: (sourcePath: string | null) => Promise<void>;
  insertLinkedSyncSection: () => Promise<boolean>;
  scheduleAutoSave: (content: string) => void;
  retrySave: () => Promise<boolean>;
  updateWatchedSourceContent: (content: string) => void;
  applySourceFileUpdate: (payload: SourceFileUpdatedEvent) => Promise<void>;
  handleNoteFileChanged: (event: NoteFileChangedEvent) => void;
  resolveConflictReload: () => Promise<boolean>;
  resolveConflictSaveCopy: () => Promise<boolean>;
  resolveConflictOverwrite: () => Promise<boolean>;
  resolveConflictDiscardDeleted: () => Promise<boolean>;
  clearError: () => void;
}

const demoBuffers: Record<string, string> = { ...INITIAL_DEMO_CONTENTS };

interface SaveQueueOptions {
  kind: 'note' | 'source';
  getExpectedRevision: (path: string) => string | null;
  onSaved: (path: string, revision: string, wordCount: number, lineEnding: LineEnding) => void;
  onConflict: (
    path: string,
    localContent: string,
    expectedRevision: string | null,
    result: Extract<WriteFileResult, { status: 'conflict' }>,
  ) => void;
}

function computeIdleSaveStatus(): SaveStatus {
  const s = useWorkspaceStore.getState();
  if (s.noteConflict) return 'conflict';
  if (s.canRetrySave) return 'error';
  return hasPendingEdits() ? 'unsaved' : 'saved';
}

function createSaveQueue(opts: SaveQueueOptions) {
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
    const expectedRevision = opts.getExpectedRevision(edit.path);
    useWorkspaceStore.setState({ saveStatus: 'saving' });

    writing = invokeWriteFile(edit.path, edit.content, expectedRevision)
      .then((result) => {
        if (result.status === 'conflict') {
          opts.onConflict(edit.path, edit.content, expectedRevision, result);
          return false;
        }
        opts.onSaved(edit.path, result.revision, result.wordCount, result.lineEnding);
        if (pending === edit) pending = null;
        if (saveError && useWorkspaceStore.getState().errorMessage === saveError) {
          useWorkspaceStore.getState().clearError();
        }
        saveError = null;
        useWorkspaceStore.setState({ canRetrySave: false });
        return true;
      })
      .catch((err) => {
        const ipc = parseIpcError(err, edit.path);
        const reason = ipc.message || edit.path;
        saveError = `Not saved: ${reason}. Check write permissions and free space, then edit or close again to retry.`;
        useWorkspaceStore.setState({
          errorMessage: saveError,
          canRetrySave: true,
        });
        return false;
      })
      .finally(() => {
        writing = null;
        useWorkspaceStore.setState({ saveStatus: computeIdleSaveStatus() });
      });

    return writing;
  }

  return {
    hasPending: () => pending !== null,
    isWriting: () => writing !== null,
    getPending: () => pending,
    pause() {
      clearTimeout(timer);
    },
    async suspend() {
      clearTimeout(timer);
      await writing;
    },
    discard(path: string) {
      if (!pending || !samePath(pending.path, path)) return;
      clearTimeout(timer);
      pending = null;
      if (saveError && useWorkspaceStore.getState().errorMessage === saveError) {
        useWorkspaceStore.getState().clearError();
      }
      saveError = null;
      useWorkspaceStore.setState({ canRetrySave: false });
    },
    clear() {
      clearTimeout(timer);
      pending = null;
      saveError = null;
    },
    flush,
    schedule(path: string, content: string) {
      clearTimeout(timer);
      pending = { path, content };
      useWorkspaceStore.setState({
        saveStatus: useWorkspaceStore.getState().noteConflict ? 'conflict' : 'unsaved',
      });
      timer = setTimeout(() => void flush(), AUTO_SAVE_DEBOUNCE_MS);
    },
  };
}

const notes = createSaveQueue({
  kind: 'note',
  getExpectedRevision: (path) => {
    const s = useWorkspaceStore.getState();
    const active = s.getActiveFile();
    return active && samePath(active.path, path) ? s.activeFileRevision : null;
  },
  onSaved: (path, revision, wordCount, lineEnding) => {
    const s = useWorkspaceStore.getState();
    const active = s.getActiveFile();
    if (!active || !samePath(active.path, path)) return;
    useWorkspaceStore.setState((prev) => ({
      activeFileRevision: revision,
      activeFileLineEnding: lineEnding,
      activeFileSaveLineEnding: resolveSaveLineEnding(lineEnding),
      files: prev.files.map((f) =>
        samePath(f.path, path) ? { ...f, wordCount } : f,
      ),
    }));
  },
  onConflict: (path, localContent, expectedRevision, result) => {
    notes.pause();
    const s = useWorkspaceStore.getState();
    const active = s.files.find((f) => samePath(f.path, path));
    useWorkspaceStore.setState({
      noteConflict: {
        path,
        fileName: active?.name ?? fileNameFromPath(path),
        reason: result.reason,
        expectedRevision,
        diskRevision: result.diskRevision,
        diskContent: result.diskContent,
        diskLineEnding: result.diskLineEnding ?? null,
        diskError: result.diskError ?? null,
        localContent,
        staleNotice: s.noteConflict
          ? 'The file changed on disk again. Review the latest disk version before choosing.'
          : null,
        detectedAt: Date.now(),
      },
      saveStatus: 'conflict',
      canRetrySave: false,
    });
  },
});

const sources = createSaveQueue({
  kind: 'source',
  getExpectedRevision: (path) => {
    const s = useWorkspaceStore.getState();
    return samePath(s.watchedSourcePath, path) ? s.watchedSourceRevision : null;
  },
  onSaved: (path, revision, _wordCount, lineEnding) => {
    const s = useWorkspaceStore.getState();
    if (!samePath(s.watchedSourcePath, path)) return;
    useWorkspaceStore.setState({
      watchedSourceRevision: revision,
      watchedSourceLineEnding: lineEnding,
      watchedSourceSaveLineEnding: resolveSaveLineEnding(lineEnding),
    });
  },
  onConflict: (path) => {
    sources.pause();
    pendingPreview = null;
    useWorkspaceStore.setState({
      errorMessage: `${fileNameFromPath(path)} changed externally on disk. Your source edit was paused to avoid overwriting external changes.`,
      canRetrySave: false,
    });
  },
});

const hasPendingEdits = () => notes.hasPending() || sources.hasPending();
let pendingPreview: { source: string; target: string; content: string } | null = null;

function serializeActiveNote(): string {
  const s = useWorkspaceStore.getState();
  const lf = useEditorStore.getState().documentText;
  return applyLineEnding(lf, s.activeFileSaveLineEnding);
}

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
    if (pendingPreview === edit && update && normalizeToLf(update.sourceContent) === normalizeToLf(edit.content)) {
      await useWorkspaceStore.getState().applySourceFileUpdate(update);
    }
    if (pendingPreview === edit) pendingPreview = null;
    return true;
  } catch (err) {
    useWorkspaceStore.setState({ errorMessage: formatIpcFailure(err, 'Source sync failed') });
    return false;
  }
}

export async function flushPendingEdits() {
  if (useWorkspaceStore.getState().noteConflict) return false;
  // An edit can arrive while IPC is in flight. Never replace a dirty buffer.
  while (hasPendingEdits() || pendingPreview) {
    if (useWorkspaceStore.getState().noteConflict) return false;
    if (!(await finishSourceEdit()) || !(await notes.flush())) return false;
  }
  return !useWorkspaceStore.getState().noteConflict;
}

export function resetWorkspaceQueuesForTest(): void {
  notes.clear();
  sources.clear();
  pendingPreview = null;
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
  activeFileRevision: null,
  activeFileLineEnding: 'lf',
  activeFileSaveLineEnding: 'lf',
  saveStatus: 'saved',
  canRetrySave: false,
  noteConflict: null,
  isResolvingConflict: false,
  watchedSourceName: 'patterns.js',
  watchedSourcePath: `${DEMO_WORKSPACE_NAME}/patterns.js`,
  watchedSourceContent: RAW_JS_SOURCE_LINES.join('\n'),
  watchedSourceRevision: null,
  watchedSourceLineEnding: 'lf',
  watchedSourceSaveLineEnding: 'lf',
  lastConvertedSourceMarkdown: null,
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
        errorMessage: formatIpcFailure(err, 'Failed to open folder dialog'),
      });
    }
  },

  openFolderPath: async (path: string) => {
    if (!(await flushPendingEdits())) return;

    try {
      const tree = await invokeOpenWorkspaceFolder(path);
      if (hasPendingEdits()) return;

      // Stop previous workspace watchers only after the new folder opens cleanly so
      // a failed switch (e.g. workspace_locked) keeps the current workspace guarded.
      await invokeStopWatching();
      await invokeStopWatchingNote();

      const firstFile = tree.files[0] ?? null;

      set({
        isDemoWorkspace: false,
        rootPath: tree.rootPath,
        folderName: tree.folderName,
        files: tree.files,
        sourceFiles: tree.sourceFiles,
        // Mount the editor only once selectFile has the new note's text.
        activeFileId: '',
        activeFileRevision: null,
        activeFileLineEnding: 'lf',
        activeFileSaveLineEnding: 'lf',
        saveStatus: 'saved',
        canRetrySave: false,
        noteConflict: null,
        watchedSourceName: null,
        watchedSourcePath: null,
        watchedSourceContent: '',
        watchedSourceRevision: null,
        watchedSourceLineEnding: 'lf',
        watchedSourceSaveLineEnding: 'lf',
        lastConvertedSourceMarkdown: null,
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
        errorMessage: formatIpcFailure(err, 'Failed to open workspace folder'),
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
        activeFileRevision: null,
        activeFileLineEnding: 'lf',
        activeFileSaveLineEnding: 'lf',
        saveStatus: 'saved',
        canRetrySave: false,
        noteConflict: null,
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

      const lineEnding = payload.lineEnding ?? detectLineEnding(payload.content);
      const saveLineEnding = resolveSaveLineEnding(lineEnding, payload.content);

      set({
        activeFileId: target.id,
        activeFileRevision: payload.revision,
        activeFileLineEnding: lineEnding,
        activeFileSaveLineEnding: saveLineEnding,
        saveStatus: 'saved',
        canRetrySave: false,
        noteConflict: null,
        errorMessage: null,
      });
      useEditorStore.getState().setDocumentText(normalizeToLf(payload.content));
      syncEditorLanguage(target.linkedSource);

      try {
        await invokeWatchNoteFile(target.path);
      } catch {
        // Active note watcher is best-effort; write-time revision verification still guards every write.
      }

      if (target.linkedSourcePath) {
        await get().linkSourceFile(target.linkedSourcePath);
      } else {
        await invokeStopWatching();
        set({
          watchedSourceName: null,
          watchedSourcePath: null,
          watchedSourceContent: '',
          watchedSourceRevision: null,
          watchedSourceLineEnding: 'lf',
          watchedSourceSaveLineEnding: 'lf',
          lastConvertedSourceMarkdown: null,
        });
      }
    } catch (err) {
      set({
        errorMessage: formatIpcFailure(err, `Failed to read ${target.name}`),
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

    if (!(await flushPendingEdits())) return;

    try {
      const created = await invokeCreateNote(state.rootPath, trimmed);
      set((s) => ({
        files: [...s.files, created].sort((a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
        ),
        errorMessage: null,
      }));
      // selectFile reads the newly created file from disk so activeFileRevision & lineEnding are initialized.
      await get().selectFile(created.id);
    } catch (err) {
      set({
        errorMessage: formatIpcFailure(err, 'Failed to create note'),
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

    const wasActive = state.activeFileId === fileId;
    if (wasActive && !(await flushPendingEdits())) return;

    // Stop active note watcher before our own rename so we never trigger a false external-deletion conflict.
    if (wasActive) {
      await invokeStopWatchingNote();
    }

    try {
      const updated = await invokeRenameOrDeleteNote(
        target.path,
        'rename',
        trimmed,
      );
      if (!updated) {
        if (wasActive) void invokeWatchNoteFile(target.path);
        return;
      }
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
        try {
          await invokeWatchNoteFile(updated.path);
        } catch {
          // Best-effort watcher restart.
        }
        if (updated.linkedSourcePath) {
          await get().linkSourceFile(updated.linkedSourcePath);
        } else {
          await invokeStopWatching();
          set({
            watchedSourceName: null,
            watchedSourcePath: null,
            watchedSourceContent: '',
            watchedSourceRevision: null,
            watchedSourceLineEnding: 'lf',
            watchedSourceSaveLineEnding: 'lf',
            lastConvertedSourceMarkdown: null,
          });
          syncEditorLanguage(null);
        }
      }
    } catch (err) {
      if (wasActive) {
        void invokeWatchNoteFile(target.path);
      }
      set({
        errorMessage: formatIpcFailure(err, 'Failed to rename note'),
      });
    }
  },

  deleteNote: async (fileId: string): Promise<boolean> => {
    const state = get();
    const target = state.files.find((f) => f.id === fileId);
    if (!target) return false;

    const wasActive = state.activeFileId === fileId;
    if (wasActive) {
      while (sources.hasPending()) {
        if (!(await sources.flush())) return false;
      }
      await notes.suspend();
    }

    if (!state.isDemoWorkspace) {
      // Stop active note watcher before moving our own file to Trash to avoid a false external-deletion conflict.
      if (wasActive) {
        await invokeStopWatchingNote();
      }
      try {
        await invokeRenameOrDeleteNote(target.path, 'delete');
        if (wasActive) {
          notes.discard(target.path);
          pendingPreview = null;
          set({
            saveStatus: 'saved',
            canRetrySave: false,
            noteConflict: null,
          });
        }
      } catch (err) {
        const ipc = parseIpcError(err, `Failed to move ${target.name} to Trash`);
        if (wasActive) {
          void invokeWatchNoteFile(target.path);
        }
        const message =
          ipc.code === 'trash_unavailable'
            ? `Could not move ${target.name} to Trash: ${ipc.message}. The file was not deleted.`
            : `Could not delete ${target.name}: ${ipc.message}. The file was not deleted.`;
        set({
          errorMessage: message,
          saveStatus: computeIdleSaveStatus(),
        });
        return false;
      }
    }

    const remaining = state.files.filter((f) => f.id !== fileId);
    set({
      files: remaining,
      activeFileId: wasActive ? '' : state.activeFileId,
      activeFileRevision: wasActive ? null : state.activeFileRevision,
      errorMessage: null,
    });

    if (wasActive) {
      if (remaining[0]) {
        await get().selectFile(remaining[0].id);
      } else {
        await invokeStopWatching();
        await invokeStopWatchingNote();
        set({
          watchedSourceName: null,
          watchedSourcePath: null,
          watchedSourceContent: '',
          watchedSourceRevision: null,
          watchedSourceLineEnding: 'lf',
          watchedSourceSaveLineEnding: 'lf',
          lastConvertedSourceMarkdown: null,
        });
        useEditorStore.getState().setDocumentText('');
        syncEditorLanguage(null);
      }
    }
    return true;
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
        watchedSourceRevision: null,
        watchedSourceLineEnding: 'lf',
        watchedSourceSaveLineEnding: 'lf',
        lastConvertedSourceMarkdown: null,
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
      set({
        watchedSourceContent: RAW_JS_SOURCE_LINES.join('\n'),
        watchedSourceRevision: null,
        watchedSourceLineEnding: 'lf',
        watchedSourceSaveLineEnding: 'lf',
      });
      return;
    }

    try {
      const initial = await invokeWatchSourceFile(
        sourcePath,
        active.path,
        useEditorStore.getState().getConversionConfig(),
      );
      if (
        initial &&
        get().activeFileId === active.id &&
        samePath(get().watchedSourcePath, sourcePath) &&
        !sources.hasPending()
      ) {
        const srcLineEnding = initial.sourceLineEnding ?? detectLineEnding(initial.sourceContent);
        set({
          watchedSourceContent: normalizeToLf(initial.sourceContent),
          watchedSourceRevision: initial.sourceRevision ?? null,
          watchedSourceLineEnding: srcLineEnding,
          watchedSourceSaveLineEnding: resolveSaveLineEnding(srcLineEnding, initial.sourceContent),
          lastConvertedSourceMarkdown: initial.convertedMarkdown,
          lastWatchSyncAt: Date.now(),
        });
      }
    } catch (err) {
      set({
        errorMessage: formatIpcFailure(err, `Failed to watch ${sourceName}`),
      });
    }
  },

  insertLinkedSyncSection: async (): Promise<boolean> => {
    const state = get();
    const active = state.getActiveFile();
    if (!active || !state.watchedSourceName || state.noteConflict) return false;

    const editor = useEditorStore.getState();
    let converted = state.lastConvertedSourceMarkdown;
    if (!converted) {
      const res = await invokeConvertDocument(
        state.watchedSourceContent,
        { ...editor.getConversionConfig(), engineMode: 'local_instant' },
        inferLangHintFromName(state.watchedSourceName) ?? undefined,
      );
      converted = res.markdown;
    }

    const currentLf = editor.documentText;
    const inserted = insertSyncRegion(currentLf, state.watchedSourceName, converted, 'lf');
    if (!inserted.ok) {
      editor.showStatusNote(
        inserted.reason === 'already_exists'
          ? 'A synced section already exists in this note'
          : 'Existing sync markers are invalid — fix or remove them first',
      );
      return false;
    }

    if (editor.editorActions?.applyScopedEdit) {
      if (!editor.editorActions.applyScopedEdit(inserted.note)) {
        return false;
      }
    } else {
      editor.setDocumentText(inserted.note);
      get().scheduleAutoSave(inserted.note);
    }
    editor.showStatusNote(`Inserted synced section for ${state.watchedSourceName}`);
    return true;
  },

  scheduleAutoSave: (content: string) => {
    const state = get();
    const active = state.getActiveFile();
    if (!active) return;

    const lfContent = normalizeToLf(content);
    const words = countWords(lfContent);
    set((s) => ({
      saveStatus: s.isDemoWorkspace
        ? 'saved'
        : s.noteConflict
          ? 'conflict'
          : 'unsaved',
      files: s.files.map((f) =>
        f.id === active.id ? { ...f, wordCount: words } : f,
      ),
    }));

    if (state.isDemoWorkspace) {
      demoBuffers[active.id] = lfContent;
      return;
    }

    pendingPreview = null;
    const serialized = applyLineEnding(lfContent, state.activeFileSaveLineEnding);
    if (state.noteConflict) {
      set((s) =>
        s.noteConflict
          ? { noteConflict: { ...s.noteConflict, localContent: serialized } }
          : {},
      );
      return;
    }
    notes.schedule(active.path, serialized);
  },

  retrySave: async (): Promise<boolean> => {
    const state = get();
    if (state.noteConflict) return false;
    const ok = await flushPendingEdits();
    if (ok) {
      set({ canRetrySave: false, errorMessage: null, saveStatus: 'saved' });
    }
    return ok;
  },

  updateWatchedSourceContent: (content: string) => {
    const state = get();
    const lfContent = normalizeToLf(content);
    set({
      watchedSourceContent: lfContent,
      lastWatchSyncAt: Date.now(),
    });

    if (state.isDemoWorkspace || !state.watchedSourcePath) {
      return;
    }

    const active = state.getActiveFile();
    if (active) {
      pendingPreview = { source: state.watchedSourcePath, target: active.path, content: lfContent };
    }
    const serialized = applyLineEnding(lfContent, state.watchedSourceSaveLineEnding);
    sources.schedule(state.watchedSourcePath, serialized);
  },

  applySourceFileUpdate: async (payload: SourceFileUpdatedEvent) => {
    const state = get();
    const active = state.getActiveFile();
    if (
      !active ||
      !samePath(payload.sourcePath, state.watchedSourcePath) ||
      !samePath(payload.targetMdPath, active.path)
    ) {
      return;
    }
    const incomingSourceLf = normalizeToLf(payload.sourceContent);
    if (
      (pendingPreview || sources.hasPending()) &&
      state.watchedSourceContent !== incomingSourceLf
    ) {
      return;
    }

    const srcLineEnding = payload.sourceLineEnding ?? detectLineEnding(payload.sourceContent);
    set({
      watchedSourceContent: incomingSourceLf,
      watchedSourceRevision: payload.sourceRevision ?? state.watchedSourceRevision,
      watchedSourceLineEnding: srcLineEnding,
      watchedSourceSaveLineEnding: resolveSaveLineEnding(srcLineEnding, payload.sourceContent),
      lastConvertedSourceMarkdown: payload.convertedMarkdown,
      lastWatchSyncAt: Date.now(),
    });

    if (payload.detectedLanguage) {
      useEditorStore.getState().setDetectedLanguage(payload.detectedLanguage);
    }

    const editor = useEditorStore.getState();
    if (
      !payload.convertedMarkdown.trim() ||
      editor.pauseLocked ||
      !editor.autoFormatEnabled ||
      editor.isManualMode ||
      editor.idlePhase === 'RAW_ACTIVE' ||
      state.noteConflict
    ) {
      pendingPreview = null;
      if (editor.idlePhase === 'RAW_ACTIVE') {
        editor.showStatusNote('Source changed · sync paused while typing');
      } else if (editor.pauseLocked) {
        editor.showStatusNote(`Auto-sync paused for ${state.watchedSourceName ?? 'source'}`);
      }
      return;
    }

    // Track A1: NEVER replace an entire Markdown note. Update ONLY an explicit,
    // unambiguous, unedited sync region for this exact source file.
    const currentLf = editor.documentText;
    const sourceLabel = state.watchedSourceName ?? fileNameFromPath(payload.sourcePath);
    const update = applySyncRegionUpdate(
      currentLf,
      sourceLabel,
      payload.convertedMarkdown,
      'lf',
    );

    if (update.status === 'skipped') {
      pendingPreview = null;
      if (update.reason === 'edited_by_hand') {
        editor.showStatusNote(`Synced section edited manually · ${sourceLabel} sync paused`);
      } else if (update.reason === 'source_mismatch') {
        editor.showStatusNote(`Sync section targets a different source · skipped`);
      } else if (update.reason !== 'no_region') {
        editor.showStatusNote(`Sync markers are invalid or ambiguous · skipped`);
      }
      return;
    }

    if (!update.changed) return;

    if (editor.editorActions?.applyScopedEdit) {
      if (!editor.editorActions.applyScopedEdit(update.note)) {
        editor.showStatusNote('Source changed · sync paused while typing');
        return;
      }
    } else {
      editor.setDocumentText(update.note);
      get().scheduleAutoSave(update.note);
    }
    editor.showStatusNote(`Synced section from ${sourceLabel}`);
  },

  handleNoteFileChanged: (event: NoteFileChangedEvent) => {
    const state = get();
    const active = state.getActiveFile();
    if (state.isDemoWorkspace || !active || !samePath(event.path, active.path)) {
      return;
    }

    // Ignore self-writes whose revision matches what DriftMD just saved.
    if (event.exists && event.revision && event.revision === state.activeFileRevision) {
      return;
    }

    if (!event.exists) {
      notes.pause();
      set({
        noteConflict: {
          path: active.path,
          fileName: active.name,
          reason: 'deleted',
          expectedRevision: state.activeFileRevision,
          diskRevision: null,
          diskContent: null,
          diskLineEnding: null,
          diskError: null,
          localContent: serializeActiveNote(),
          staleNotice: state.noteConflict
            ? 'The file was deleted on disk while this dialog was open.'
            : null,
          detectedAt: Date.now(),
        },
        saveStatus: 'conflict',
        canRetrySave: false,
      });
      return;
    }

    if (event.error || event.content === null || event.revision === null) {
      notes.pause();
      set({
        noteConflict: {
          path: active.path,
          fileName: active.name,
          reason: 'modified',
          expectedRevision: state.activeFileRevision,
          diskRevision: event.revision,
          diskContent: null,
          diskLineEnding: event.lineEnding ?? null,
          diskError: event.error ?? 'The file on disk could not be read as UTF-8.',
          localContent: serializeActiveNote(),
          staleNotice: state.noteConflict
            ? 'The file changed on disk again while this dialog was open.'
            : null,
          detectedAt: Date.now(),
        },
        saveStatus: 'conflict',
        canRetrySave: false,
      });
      return;
    }

    const isClean =
      !notes.hasPending() &&
      !notes.isWriting() &&
      !state.noteConflict &&
      state.saveStatus === 'saved';

    if (isClean) {
      const lineEnding = event.lineEnding ?? detectLineEnding(event.content);
      const saveLineEnding = resolveSaveLineEnding(lineEnding, event.content);
      const lfContent = normalizeToLf(event.content);
      set((s) => ({
        activeFileRevision: event.revision,
        activeFileLineEnding: lineEnding,
        activeFileSaveLineEnding: saveLineEnding,
        files: s.files.map((f) =>
          f.id === active.id
            ? { ...f, wordCount: event.wordCount ?? countWords(lfContent) }
            : f,
        ),
      }));
      useEditorStore.getState().setDocumentText(lfContent);
      useEditorStore.getState().showStatusNote('Reloaded external changes');
      return;
    }

    // Dirty buffer or conflict already open: never overwrite local or external changes.
    notes.pause();
    const diskLineEnding = event.lineEnding ?? detectLineEnding(event.content);
    set({
      noteConflict: {
        path: active.path,
        fileName: active.name,
        reason: 'modified',
        expectedRevision: state.activeFileRevision,
        diskRevision: event.revision,
        diskContent: event.content,
        diskLineEnding,
        diskError: null,
        localContent: serializeActiveNote(),
        staleNotice: state.noteConflict
          ? 'The file changed on disk again while this dialog was open.'
          : null,
        detectedAt: Date.now(),
      },
      saveStatus: 'conflict',
      canRetrySave: false,
    });
  },

  resolveConflictReload: async (): Promise<boolean> => {
    const conflict = get().noteConflict;
    if (!conflict || get().isResolvingConflict) return false;
    set({ isResolvingConflict: true });
    try {
      const fresh = await invokeReadFile(conflict.path);
      notes.discard(conflict.path);
      const lineEnding = fresh.lineEnding ?? detectLineEnding(fresh.content);
      const saveLineEnding = resolveSaveLineEnding(lineEnding, fresh.content);
      const lfContent = normalizeToLf(fresh.content);
      set((s) => ({
        activeFileRevision: fresh.revision,
        activeFileLineEnding: lineEnding,
        activeFileSaveLineEnding: saveLineEnding,
        noteConflict: null,
        saveStatus: 'saved',
        canRetrySave: false,
        errorMessage: null,
        files: s.files.map((f) =>
          samePath(f.path, conflict.path)
            ? { ...f, wordCount: fresh.wordCount }
            : f,
        ),
      }));
      useEditorStore.getState().setDocumentText(lfContent);
      useEditorStore.getState().showStatusNote('Reloaded latest version from disk');
      return true;
    } catch (err) {
      const ipc = parseIpcError(err, `Failed to reload ${conflict.fileName}`);
      if (ipc.code === 'not_found') {
        set((s) => ({
          noteConflict: s.noteConflict
            ? {
                ...s.noteConflict,
                reason: 'deleted',
                diskRevision: null,
                diskContent: null,
                diskError: null,
                staleNotice: 'The file was deleted on disk before it could be reloaded.',
              }
            : null,
        }));
      } else {
        set({ errorMessage: formatIpcFailure(ipc, `Failed to reload ${conflict.fileName}`) });
      }
      return false;
    } finally {
      set({ isResolvingConflict: false });
    }
  },

  resolveConflictSaveCopy: async (): Promise<boolean> => {
    const conflict = get().noteConflict;
    if (!conflict || get().isResolvingConflict) return false;
    set({ isResolvingConflict: true });
    try {
      const copy = await invokeSaveNoteCopy(conflict.path, conflict.localContent);
      notes.discard(conflict.path);
      set((s) => ({
        files: [...s.files.filter((f) => f.id !== copy.id), copy].sort((a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
        ),
        noteConflict: null,
        saveStatus: 'saved',
        canRetrySave: false,
        errorMessage: null,
      }));
      // Switch to the saved copy via selectFile so it loads with a fresh disk revision & watcher.
      await get().selectFile(copy.id);
      useEditorStore.getState().showStatusNote(`Saved copy as ${copy.name}`);
      return true;
    } catch (err) {
      set({
        errorMessage: formatIpcFailure(err, `Failed to save a copy of ${conflict.fileName}`),
      });
      return false;
    } finally {
      set({ isResolvingConflict: false });
    }
  },

  resolveConflictOverwrite: async (): Promise<boolean> => {
    const conflict = get().noteConflict;
    if (!conflict || get().isResolvingConflict) return false;
    set({ isResolvingConflict: true });
    try {
      // Pass the exact disk revision the user reviewed (or null if recreating a deleted file)
      // so stale conflict resolutions are caught if disk changed again in the meantime.
      const expectedRev = conflict.reason === 'deleted' ? null : conflict.diskRevision;
      const result = await invokeWriteFile(conflict.path, conflict.localContent, expectedRev);
      if (result.status === 'conflict') {
        set((s) => ({
          noteConflict: s.noteConflict
            ? {
                ...s.noteConflict,
                reason: result.reason,
                diskRevision: result.diskRevision,
                diskContent: result.diskContent,
                diskLineEnding: result.diskLineEnding ?? null,
                diskError: result.diskError ?? null,
                staleNotice:
                  'The file changed on disk again before your overwrite completed. Review the latest disk version and try again.',
                detectedAt: Date.now(),
              }
            : null,
          saveStatus: 'conflict',
        }));
        return false;
      }

      notes.discard(conflict.path);
      const saveLineEnding = resolveSaveLineEnding(result.lineEnding, conflict.localContent);
      set((s) => ({
        activeFileRevision: result.revision,
        activeFileLineEnding: result.lineEnding,
        activeFileSaveLineEnding: saveLineEnding,
        noteConflict: null,
        saveStatus: 'saved',
        canRetrySave: false,
        errorMessage: null,
        files: s.files.map((f) =>
          samePath(f.path, conflict.path)
            ? { ...f, wordCount: result.wordCount }
            : f,
        ),
      }));
      try {
        await invokeWatchNoteFile(conflict.path);
      } catch {
        // Best-effort watcher ensure after recreate.
      }
      useEditorStore
        .getState()
        .showStatusNote(
          conflict.reason === 'deleted' ? 'Recreated file on disk' : 'Overwrote disk file',
        );
      return true;
    } catch (err) {
      set({
        errorMessage: formatIpcFailure(err, `Failed to write ${conflict.fileName}`),
      });
      return false;
    } finally {
      set({ isResolvingConflict: false });
    }
  },

  resolveConflictDiscardDeleted: async (): Promise<boolean> => {
    const conflict = get().noteConflict;
    if (!conflict || get().isResolvingConflict) return false;
    set({ isResolvingConflict: true });
    try {
      await invokeStopWatchingNote();
      notes.discard(conflict.path);
      const remaining = get().files.filter((f) => !samePath(f.path, conflict.path));
      set({
        files: remaining,
        activeFileId: '',
        activeFileRevision: null,
        noteConflict: null,
        saveStatus: 'saved',
        canRetrySave: false,
        errorMessage: null,
      });
      if (remaining[0]) {
        await get().selectFile(remaining[0].id);
      } else {
        await invokeStopWatching();
        set({
          watchedSourceName: null,
          watchedSourcePath: null,
          watchedSourceContent: '',
          watchedSourceRevision: null,
          lastConvertedSourceMarkdown: null,
        });
        useEditorStore.getState().setDocumentText('');
        syncEditorLanguage(null);
      }
      return true;
    } finally {
      set({ isResolvingConflict: false });
    }
  },

  clearError: () => set({ errorMessage: null }),
}));

// Seed editor language metadata from the initial demo file (patterns.md <-> patterns.js).
syncEditorLanguage(INITIAL_DEMO_FILES[0]?.linkedSource);

// Re-export DriftIpcError for callers inspecting structured error codes.
export { DriftIpcError };
