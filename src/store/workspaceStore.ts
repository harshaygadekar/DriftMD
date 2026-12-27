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

export interface SourceConflictState {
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
  sourceConflict: SourceConflictState | null;
  isResolvingSourceConflict: boolean;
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
  resolveSourceConflictReload: () => Promise<boolean>;
  resolveSourceConflictOverwrite: () => Promise<boolean>;
  resolveSourceConflictDiscard: () => Promise<boolean>;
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
  if (s.noteConflict || s.sourceConflict) return 'conflict';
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
          const latestContent =
            pending && samePath(pending.path, edit.path)
              ? pending.content
              : edit.content;
          opts.onConflict(edit.path, latestContent, expectedRevision, result);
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
      const s = useWorkspaceStore.getState();
      useWorkspaceStore.setState({
        saveStatus: s.noteConflict || s.sourceConflict ? 'conflict' : 'unsaved',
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
  onConflict: (path, localContent, expectedRevision, result) => {
    sources.pause();
    pendingPreview = null;
    const s = useWorkspaceStore.getState();
    useWorkspaceStore.setState({
      sourceConflict: {
        path,
        fileName: fileNameFromPath(path),
        reason: result.reason,
        expectedRevision,
        diskRevision: result.diskRevision,
        diskContent: result.diskContent,
        diskLineEnding: result.diskLineEnding ?? null,
        diskError: result.diskError ?? null,
        localContent,
        staleNotice: s.sourceConflict
          ? 'The source file changed on disk again. Reload or overwrite with the latest disk revision.'
          : null,
        detectedAt: Date.now(),
      },
      saveStatus: 'conflict',
      canRetrySave: false,
    });
  },
});

const hasPendingEdits = () => notes.hasPending() || sources.hasPending();
let pendingPreview: { source: string; target: string; content: string } | null = null;
let deferredSourceUpdate: {
  sourcePath: string;
  targetMdPath: string;
  sourceName: string;
  convertedMarkdown: string;
} | null = null;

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
  const initial = useWorkspaceStore.getState();
  if (initial.noteConflict || initial.sourceConflict) return false;
  // An edit can arrive while IPC is in flight. Never replace a dirty buffer.
  while (hasPendingEdits() || pendingPreview) {
    const cur = useWorkspaceStore.getState();
    if (cur.noteConflict || cur.sourceConflict) return false;
    if (!(await finishSourceEdit()) || !(await notes.flush())) return false;
  }
  const after = useWorkspaceStore.getState();
  return !after.noteConflict && !after.sourceConflict;
}

export function resetWorkspaceQueuesForTest(): void {
  notes.clear();
  sources.clear();
  pendingPreview = null;
  deferredSourceUpdate = null;
}

function applyConvertedSyncToActiveNote(
  sourceLabel: string,
  convertedMarkdown: string,
): 'applied' | 'unchanged' | 'skipped' | 'busy' {
  const editor = useEditorStore.getState();
  const currentLf = editor.documentText;
  const update = applySyncRegionUpdate(
    currentLf,
    sourceLabel,
    convertedMarkdown,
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
    return 'skipped';
  }

  if (!update.changed) return 'unchanged';

  if (editor.editorActions?.applyScopedEdit) {
    if (!editor.editorActions.applyScopedEdit(update.note)) {
      editor.showStatusNote('Source changed · sync paused while typing');
      return 'busy';
    }
  } else {
    editor.setDocumentText(update.note);
    useWorkspaceStore.getState().scheduleAutoSave(update.note);
  }
  editor.showStatusNote(`Synced section from ${sourceLabel}`);
  return 'applied';
}

function replayDeferredSourceUpdate(): void {
  const deferred = deferredSourceUpdate;
  if (!deferred) return;
  const state = useWorkspaceStore.getState();
  const active = state.getActiveFile();
  const editor = useEditorStore.getState();

  if (editor.idlePhase === 'RAW_ACTIVE' || editor.idlePhase === 'CONVERTING') {
    return;
  }

  deferredSourceUpdate = null;

  if (
    !active ||
    !samePath(active.path, deferred.targetMdPath) ||
    !samePath(state.watchedSourcePath, deferred.sourcePath) ||
    state.noteConflict ||
    editor.pauseLocked ||
    !editor.autoFormatEnabled ||
    editor.isManualMode ||
    !deferred.convertedMarkdown.trim()
  ) {
    return;
  }

  const sourceLabel = state.watchedSourceName ?? deferred.sourceName;
  const outcome = applyConvertedSyncToActiveNote(sourceLabel, deferred.convertedMarkdown);
  if (outcome === 'busy') {
    deferredSourceUpdate = deferred;
  }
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
  sourceConflict: null,
  isResolvingSourceConflict: false,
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

    const prevRootPath = get().rootPath;
    const prevIsDemo = get().isDemoWorkspace;

    try {
      const tree = await invokeOpenWorkspaceFolder(path);
      if (hasPendingEdits() || get().noteConflict || get().sourceConflict) {
        if (!prevIsDemo && prevRootPath && !samePath(prevRootPath, path)) {
          try {
            await invokeOpenWorkspaceFolder(prevRootPath);
          } catch (reopenErr) {
            set({
              errorMessage: formatIpcFailure(
                reopenErr,
                'Could not restore the previous workspace lock',
              ),
            });
          }
        }
        return;
      }

      // Stop previous workspace watchers only after the new folder opens cleanly so
      // a failed switch (e.g. workspace_locked) keeps the current workspace guarded.
      deferredSourceUpdate = null;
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
        sourceConflict: null,
        isResolvingSourceConflict: false,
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
      deferredSourceUpdate = null;
      set({
        activeFileId: target.id,
        activeFileRevision: null,
        activeFileLineEnding: 'lf',
        activeFileSaveLineEnding: 'lf',
        saveStatus: 'saved',
        canRetrySave: false,
        noteConflict: null,
        sourceConflict: null,
        isResolvingSourceConflict: false,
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
      deferredSourceUpdate = null;

      set({
        activeFileId: target.id,
        activeFileRevision: payload.revision,
        activeFileLineEnding: lineEnding,
        activeFileSaveLineEnding: saveLineEnding,
        saveStatus: 'saved',
        canRetrySave: false,
        noteConflict: null,
        sourceConflict: null,
        isResolvingSourceConflict: false,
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
      if (get().sourceConflict) return false;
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
          deferredSourceUpdate = null;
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
      deferredSourceUpdate = null;
      await invokeStopWatching();
      set((s) => ({
        watchedSourceName: null,
        watchedSourcePath: null,
        watchedSourceContent: '',
        watchedSourceRevision: null,
        watchedSourceLineEnding: 'lf',
        watchedSourceSaveLineEnding: 'lf',
        lastConvertedSourceMarkdown: null,
        sourceConflict: null,
        isResolvingSourceConflict: false,
        files: s.files.map((f) =>
          f.id === active.id
            ? { ...f, linkedSource: undefined, linkedSourcePath: undefined }
            : f,
        ),
      }));
      syncEditorLanguage(null);
      return;
    }

    deferredSourceUpdate = null;
    const entry = state.sourceFiles.find((sf) => sf.path === sourcePath);
    const sourceName =
      entry?.name ?? sourcePath.split(/[\\/]/).pop() ?? 'source';

    set((s) => ({
      watchedSourceName: sourceName,
      watchedSourcePath: sourcePath,
      sourceConflict: null,
      isResolvingSourceConflict: false,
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
    const initialState = get();
    const initialActive = initialState.getActiveFile();
    if (!initialActive || !initialState.watchedSourceName || initialState.noteConflict) return false;

    const capturedNotePath = initialActive.path;
    const capturedSourcePath = initialState.watchedSourcePath;
    const capturedSourceName = initialState.watchedSourceName;

    let converted = initialState.lastConvertedSourceMarkdown;
    if (!converted) {
      const initialEditor = useEditorStore.getState();
      try {
        const res = await invokeConvertDocument(
          initialState.watchedSourceContent,
          { ...initialEditor.getConversionConfig(), engineMode: 'local_instant' },
          inferLangHintFromName(capturedSourceName) ?? undefined,
        );
        converted = res.markdown;
      } catch {
        useEditorStore.getState().showStatusNote('Failed to convert linked source');
        return false;
      }
    }

    const freshState = get();
    const freshActive = freshState.getActiveFile();
    const freshEditor = useEditorStore.getState();
    const sourceMatches = capturedSourcePath
      ? samePath(freshState.watchedSourcePath, capturedSourcePath)
      : freshState.watchedSourcePath === null;
    if (
      !freshActive ||
      !samePath(freshActive.path, capturedNotePath) ||
      !sourceMatches ||
      freshState.watchedSourceName !== capturedSourceName ||
      freshState.noteConflict
    ) {
      return false;
    }

    const currentLf = freshEditor.documentText;
    const inserted = insertSyncRegion(currentLf, capturedSourceName, converted, 'lf');
    if (!inserted.ok) {
      freshEditor.showStatusNote(
        inserted.reason === 'already_exists'
          ? 'A synced section already exists in this note'
          : inserted.reason === 'unclosed_fence'
            ? 'Close the open code fence before inserting a synced section'
            : 'Existing sync markers are invalid — fix or remove them first',
      );
      return false;
    }

    if (freshEditor.editorActions?.applyScopedEdit) {
      if (!freshEditor.editorActions.applyScopedEdit(inserted.note)) {
        return false;
      }
    } else {
      freshEditor.setDocumentText(inserted.note);
      get().scheduleAutoSave(inserted.note);
    }
    freshEditor.showStatusNote(`Inserted synced section for ${capturedSourceName}`);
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
    if (state.noteConflict || state.sourceConflict) return false;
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

    const serialized = applyLineEnding(lfContent, state.watchedSourceSaveLineEnding);
    if (state.sourceConflict && samePath(state.sourceConflict.path, state.watchedSourcePath)) {
      pendingPreview = null;
      set((s) =>
        s.sourceConflict
          ? { sourceConflict: { ...s.sourceConflict, localContent: serialized } }
          : {},
      );
      return;
    }

    const active = state.getActiveFile();
    if (active) {
      pendingPreview = { source: state.watchedSourcePath, target: active.path, content: lfContent };
    }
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

    if (state.sourceConflict && samePath(state.sourceConflict.path, payload.sourcePath)) {
      const diskLineEnding = payload.sourceLineEnding ?? detectLineEnding(payload.sourceContent);
      set((s) =>
        s.sourceConflict
          ? {
              sourceConflict: {
                ...s.sourceConflict,
                reason: 'modified',
                diskRevision: payload.sourceRevision ?? s.sourceConflict.diskRevision,
                diskContent: payload.sourceContent,
                diskLineEnding,
                diskError: null,
                staleNotice:
                  'The source file changed on disk again. Reload or overwrite with the latest disk revision.',
                detectedAt: Date.now(),
              },
            }
          : {},
      );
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
      state.noteConflict
    ) {
      pendingPreview = null;
      deferredSourceUpdate = null;
      if (editor.pauseLocked) {
        editor.showStatusNote(`Auto-sync paused for ${state.watchedSourceName ?? 'source'}`);
      }
      return;
    }

    const sourceLabel = state.watchedSourceName ?? fileNameFromPath(payload.sourcePath);
    if (editor.idlePhase === 'RAW_ACTIVE' || editor.idlePhase === 'CONVERTING') {
      pendingPreview = null;
      deferredSourceUpdate = {
        sourcePath: payload.sourcePath,
        targetMdPath: payload.targetMdPath,
        sourceName: sourceLabel,
        convertedMarkdown: payload.convertedMarkdown,
      };
      editor.showStatusNote('Source changed · sync paused while typing');
      return;
    }

    deferredSourceUpdate = null;
    // Track A1: NEVER replace an entire Markdown note. Update ONLY an explicit,
    // unambiguous, unedited sync region for this exact source file.
    const outcome = applyConvertedSyncToActiveNote(sourceLabel, payload.convertedMarkdown);
    if (outcome === 'busy') {
      deferredSourceUpdate = {
        sourcePath: payload.sourcePath,
        targetMdPath: payload.targetMdPath,
        sourceName: sourceLabel,
        convertedMarkdown: payload.convertedMarkdown,
      };
    }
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
    set({ isResolvingConflict: true, errorMessage: null });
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
    set({ isResolvingConflict: true, errorMessage: null });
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
    set({ isResolvingConflict: true, errorMessage: null });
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
    set({ isResolvingConflict: true, errorMessage: null });
    try {
      deferredSourceUpdate = null;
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

  resolveSourceConflictReload: async (): Promise<boolean> => {
    const conflict = get().sourceConflict;
    if (!conflict || get().isResolvingSourceConflict) return false;
    set({ isResolvingSourceConflict: true, errorMessage: null });
    try {
      const fresh = await invokeReadFile(conflict.path);
      sources.discard(conflict.path);
      pendingPreview = null;
      const lineEnding = fresh.lineEnding ?? detectLineEnding(fresh.content);
      const saveLineEnding = resolveSaveLineEnding(lineEnding, fresh.content);
      const lfContent = normalizeToLf(fresh.content);
      set({
        watchedSourceContent: lfContent,
        watchedSourceRevision: fresh.revision,
        watchedSourceLineEnding: lineEnding,
        watchedSourceSaveLineEnding: saveLineEnding,
        lastConvertedSourceMarkdown: null,
        lastWatchSyncAt: Date.now(),
        sourceConflict: null,
        canRetrySave: false,
        errorMessage: null,
      });
      set({ saveStatus: computeIdleSaveStatus() });
      useEditorStore.getState().showStatusNote(`Reloaded ${conflict.fileName} from disk`);
      return true;
    } catch (err) {
      const ipc = parseIpcError(err, `Failed to reload ${conflict.fileName}`);
      if (ipc.code === 'not_found') {
        set((s) => ({
          sourceConflict: s.sourceConflict
            ? {
                ...s.sourceConflict,
                reason: 'deleted',
                diskRevision: null,
                diskContent: null,
                diskError: null,
                staleNotice: 'The source file was deleted on disk before it could be reloaded.',
              }
            : null,
        }));
      } else {
        set({ errorMessage: formatIpcFailure(ipc, `Failed to reload ${conflict.fileName}`) });
      }
      return false;
    } finally {
      set({ isResolvingSourceConflict: false });
    }
  },

  resolveSourceConflictOverwrite: async (): Promise<boolean> => {
    const conflict = get().sourceConflict;
    if (!conflict || get().isResolvingSourceConflict) return false;
    set({ isResolvingSourceConflict: true, errorMessage: null });
    try {
      const expectedRev = conflict.reason === 'deleted' ? null : conflict.diskRevision;
      const result = await invokeWriteFile(conflict.path, conflict.localContent, expectedRev);
      if (result.status === 'conflict') {
        set((s) => ({
          sourceConflict: s.sourceConflict
            ? {
                ...s.sourceConflict,
                reason: result.reason,
                diskRevision: result.diskRevision,
                diskContent: result.diskContent,
                diskLineEnding: result.diskLineEnding ?? null,
                diskError: result.diskError ?? null,
                staleNotice:
                  'The source file changed on disk again before your overwrite completed. Review and try again.',
                detectedAt: Date.now(),
              }
            : null,
          saveStatus: 'conflict',
        }));
        return false;
      }

      const latestLocal = get().sourceConflict?.localContent;
      sources.discard(conflict.path);
      pendingPreview = null;
      const saveLineEnding = resolveSaveLineEnding(result.lineEnding, conflict.localContent);
      set({
        watchedSourceRevision: result.revision,
        watchedSourceLineEnding: result.lineEnding,
        watchedSourceSaveLineEnding: saveLineEnding,
        lastWatchSyncAt: Date.now(),
        sourceConflict: null,
        canRetrySave: false,
        errorMessage: null,
      });
      if (latestLocal !== undefined && latestLocal !== conflict.localContent) {
        sources.schedule(conflict.path, latestLocal);
      }
      set({ saveStatus: computeIdleSaveStatus() });
      useEditorStore
        .getState()
        .showStatusNote(
          conflict.reason === 'deleted'
            ? `Recreated ${conflict.fileName} on disk`
            : `Overwrote ${conflict.fileName} on disk`,
        );
      return true;
    } catch (err) {
      set({
        errorMessage: formatIpcFailure(err, `Failed to write ${conflict.fileName}`),
      });
      return false;
    } finally {
      set({ isResolvingSourceConflict: false });
    }
  },

  resolveSourceConflictDiscard: async (): Promise<boolean> => {
    const conflict = get().sourceConflict;
    if (!conflict || get().isResolvingSourceConflict) return false;
    set({ isResolvingSourceConflict: true, errorMessage: null });
    try {
      sources.discard(conflict.path);
      pendingPreview = null;
      deferredSourceUpdate = null;
      const active = get().getActiveFile();
      await invokeStopWatching();
      set((s) => ({
        watchedSourceName: null,
        watchedSourcePath: null,
        watchedSourceContent: '',
        watchedSourceRevision: null,
        watchedSourceLineEnding: 'lf',
        watchedSourceSaveLineEnding: 'lf',
        lastConvertedSourceMarkdown: null,
        sourceConflict: null,
        canRetrySave: false,
        errorMessage: null,
        files: active
          ? s.files.map((f) =>
              f.id === active.id
                ? { ...f, linkedSource: undefined, linkedSourcePath: undefined }
                : f,
            )
          : s.files,
      }));
      set({ saveStatus: computeIdleSaveStatus() });
      syncEditorLanguage(null);
      useEditorStore.getState().showStatusNote(`Discarded source edit and unlinked ${conflict.fileName}`);
      return true;
    } finally {
      set({ isResolvingSourceConflict: false });
    }
  },

  clearError: () => set({ errorMessage: null }),
}));

useEditorStore.subscribe((next, prev) => {
  if (
    next.idlePhase !== prev.idlePhase &&
    next.idlePhase !== 'RAW_ACTIVE' &&
    next.idlePhase !== 'CONVERTING' &&
    deferredSourceUpdate
  ) {
    replayDeferredSourceUpdate();
  }
});

// Seed editor language metadata from the initial demo file (patterns.md <-> patterns.js).
syncEditorLanguage(INITIAL_DEMO_FILES[0]?.linkedSource);

// Re-export DriftIpcError for callers inspecting structured error codes.
export { DriftIpcError };
