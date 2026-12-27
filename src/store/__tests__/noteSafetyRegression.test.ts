import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../editorStore';
import {
  flushPendingEdits,
  resetWorkspaceQueuesForTest,
  useWorkspaceStore,
} from '../workspaceStore';
import { insertSyncRegion } from '../../utils/syncRegion';
import * as tauriIpc from '../../utils/tauriIpc';

vi.mock('../../utils/tauriIpc', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/tauriIpc')>();
  return {
    ...actual,
    isTauriRuntime: vi.fn(() => true),
    pickWorkspaceFolder: vi.fn(),
    invokeOpenWorkspaceFolder: vi.fn(),
    invokeReadFile: vi.fn(),
    invokeWriteFile: vi.fn(),
    invokeSaveNoteCopy: vi.fn(),
    invokeCreateNote: vi.fn(),
    invokeRenameOrDeleteNote: vi.fn(),
    invokeWatchNoteFile: vi.fn(),
    invokeStopWatchingNote: vi.fn(),
    invokeWatchSourceFile: vi.fn(),
    invokeStopWatching: vi.fn(),
    invokeConvertBlock: vi.fn(),
    invokeConvertDocument: vi.fn(),
    invokeLoadConfig: vi.fn(),
    invokeSaveConfig: vi.fn(),
    invokeRecordHistorySnapshot: vi.fn(),
    invokeCheckOllamaStatus: vi.fn(),
    listenSourceFileUpdated: vi.fn(),
    listenNoteFileChanged: vi.fn(),
  };
});

describe('Track A note safety store behavior (A1–A4 + CRLF)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetWorkspaceQueuesForTest();
    useEditorStore.setState({
      documentText: 'HANDWRITTEN KEEP ME',
      autoFormatEnabled: true,
      pauseLocked: false,
      isManualMode: false,
      idlePhase: 'IDLE',
      statusNote: null,
      editorActions: null,
    });
    useWorkspaceStore.setState({
      isDemoWorkspace: false,
      rootPath: '/tmp/notes',
      folderName: 'notes',
      files: [
        {
          id: '/tmp/notes/closures.md',
          name: 'closures.md',
          path: '/tmp/notes/closures.md',
          linkedSource: 'closures.js',
          linkedSourcePath: '/tmp/notes/closures.js',
          wordCount: 3,
        },
      ],
      sourceFiles: [
        {
          name: 'closures.js',
          path: '/tmp/notes/closures.js',
          extension: 'js',
        },
      ],
      activeFileId: '/tmp/notes/closures.md',
      activeFileRevision: 'sha256:rev1',
      activeFileLineEnding: 'lf',
      activeFileSaveLineEnding: 'lf',
      saveStatus: 'saved',
      canRetrySave: false,
      noteConflict: null,
      isResolvingConflict: false,
      watchedSourceName: 'closures.js',
      watchedSourcePath: '/tmp/notes/closures.js',
      watchedSourceContent: 'const value = 1;',
      watchedSourceRevision: 'sha256:src1',
      watchedSourceLineEnding: 'lf',
      watchedSourceSaveLineEnding: 'lf',
      lastConvertedSourceMarkdown: null,
      lastWatchSyncAt: null,
      errorMessage: null,
    });
  });

  it('A1: source-file-updated without an explicit sync section NEVER modifies handwritten Markdown bytes', async () => {
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValue({
      status: 'saved',
      revision: 'sha256:rev2',
      wordCount: 3,
      lineEnding: 'lf',
    });

    await useWorkspaceStore.getState().applySourceFileUpdate({
      sourcePath: '/tmp/notes/closures.js',
      targetMdPath: '/tmp/notes/closures.md',
      sourceContent: 'const value = 2;',
      convertedMarkdown: '```js\nconst value = 2;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
      sourceRevision: 'sha256:src2',
      sourceLineEnding: 'lf',
    });
    await flushPendingEdits();

    expect(useEditorStore.getState().documentText).toBe('HANDWRITTEN KEEP ME');
    expect(useWorkspaceStore.getState().watchedSourceContent).toBe('const value = 2;');
    expect(tauriIpc.invokeWriteFile).not.toHaveBeenCalled();
  });

  it('A1: explicit sync section updates ONLY the approved region and preserves outer prose + undo', async () => {
    const inserted = insertSyncRegion(
      'HANDWRITTEN KEEP ME',
      'closures.js',
      '```js\nconst value = 1;\n```',
      'lf',
    );
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    useEditorStore.setState({ documentText: inserted.note });
    const scopedSpy = vi.fn((next: string) => {
      useEditorStore.getState().setDocumentText(next);
      useWorkspaceStore.getState().scheduleAutoSave(next);
      return true;
    });
    useEditorStore.getState().registerEditorActions({
      undoFormat: () => false,
      forceConvert: () => {},
      formatDocument: async () => {},
      applyScopedEdit: scopedSpy,
    });
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValue({
      status: 'saved',
      revision: 'sha256:rev2',
      wordCount: 8,
      lineEnding: 'lf',
    });

    await useWorkspaceStore.getState().applySourceFileUpdate({
      sourcePath: '/tmp/notes/closures.js',
      targetMdPath: '/tmp/notes/closures.md',
      sourceContent: 'const value = 2;',
      convertedMarkdown: '```js\nconst value = 2;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
      sourceRevision: 'sha256:src2',
      sourceLineEnding: 'lf',
    });
    await flushPendingEdits();

    expect(scopedSpy).toHaveBeenCalledTimes(1);
    const updated = useEditorStore.getState().documentText;
    expect(updated).toContain('HANDWRITTEN KEEP ME');
    expect(updated).toContain('const value = 2;');
    expect(updated).not.toContain('const value = 1;');
  });

  it('A2: write_file passes expectedRevision and updates activeFileRevision on save', async () => {
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValue({
      status: 'saved',
      revision: 'sha256:rev2',
      wordCount: 4,
      lineEnding: 'lf',
    });

    useWorkspaceStore.getState().scheduleAutoSave('HANDWRITTEN KEEP ME\nLOCAL');
    const ok = await flushPendingEdits();

    expect(ok).toBe(true);
    expect(tauriIpc.invokeWriteFile).toHaveBeenCalledWith(
      '/tmp/notes/closures.md',
      'HANDWRITTEN KEEP ME\nLOCAL',
      'sha256:rev1',
    );
    expect(useWorkspaceStore.getState().activeFileRevision).toBe('sha256:rev2');
  });

  it('A2: write_file conflict stops flush, preserves both versions, and catches stale overwrite', async () => {
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValueOnce({
      status: 'conflict',
      reason: 'modified',
      diskRevision: 'sha256:ext2',
      diskContent: 'HANDWRITTEN KEEP ME\nEXTERNAL',
      diskLineEnding: 'lf',
    });

    useWorkspaceStore.getState().scheduleAutoSave('HANDWRITTEN KEEP ME\nLOCAL');
    const ok = await flushPendingEdits();

    expect(ok).toBe(false);
    const conflict = useWorkspaceStore.getState().noteConflict;
    expect(conflict).not.toBeNull();
    expect(conflict?.diskRevision).toBe('sha256:ext2');
    expect(conflict?.diskContent).toBe('HANDWRITTEN KEEP ME\nEXTERNAL');
    expect(conflict?.localContent).toBe('HANDWRITTEN KEEP ME\nLOCAL');

    // Simulate a second external edit arriving before overwrite completes (stale resolution).
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValueOnce({
      status: 'conflict',
      reason: 'modified',
      diskRevision: 'sha256:ext3',
      diskContent: 'HANDWRITTEN KEEP ME\nEXTERNAL_2',
      diskLineEnding: 'lf',
    });

    const overwriteOk = await useWorkspaceStore.getState().resolveConflictOverwrite();
    expect(overwriteOk).toBe(false);
    expect(tauriIpc.invokeWriteFile).toHaveBeenLastCalledWith(
      '/tmp/notes/closures.md',
      'HANDWRITTEN KEEP ME\nLOCAL',
      'sha256:ext2',
    );
    expect(useWorkspaceStore.getState().noteConflict?.diskRevision).toBe('sha256:ext3');
    expect(useWorkspaceStore.getState().noteConflict?.staleNotice).toContain('changed on disk again');
  });

  it('A2: clean buffer reloads safely on note-file-changed and ignores self-writes', () => {
    // Self-write matching activeFileRevision is ignored.
    useWorkspaceStore.getState().handleNoteFileChanged({
      path: '/tmp/notes/closures.md',
      exists: true,
      revision: 'sha256:rev1',
      content: 'HANDWRITTEN KEEP ME',
      wordCount: 3,
      lineEnding: 'lf',
    });
    expect(useWorkspaceStore.getState().noteConflict).toBeNull();

    // External modification on a clean buffer reloads safely.
    useWorkspaceStore.getState().handleNoteFileChanged({
      path: '/tmp/notes/closures.md',
      exists: true,
      revision: 'sha256:ext2',
      content: 'HANDWRITTEN KEEP ME\r\nEXTERNAL',
      wordCount: 4,
      lineEnding: 'crlf',
    });

    expect(useEditorStore.getState().documentText).toBe('HANDWRITTEN KEEP ME\nEXTERNAL');
    expect(useWorkspaceStore.getState().activeFileRevision).toBe('sha256:ext2');
    expect(useWorkspaceStore.getState().activeFileLineEnding).toBe('crlf');
    expect(useWorkspaceStore.getState().activeFileSaveLineEnding).toBe('crlf');
    expect(useWorkspaceStore.getState().noteConflict).toBeNull();
  });

  it('CRLF: saves re-apply original CRLF line endings even though CodeMirror uses LF', async () => {
    useWorkspaceStore.setState({
      activeFileLineEnding: 'crlf',
      activeFileSaveLineEnding: 'crlf',
    });
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValue({
      status: 'saved',
      revision: 'sha256:rev2',
      wordCount: 4,
      lineEnding: 'crlf',
    });

    useWorkspaceStore.getState().scheduleAutoSave('Line 1\nLine 2\n');
    await flushPendingEdits();

    expect(tauriIpc.invokeWriteFile).toHaveBeenCalledWith(
      '/tmp/notes/closures.md',
      'Line 1\r\nLine 2\r\n',
      'sha256:rev1',
    );
  });

  it('A3: trash_unavailable keeps file in sidebar, stops/restarts note watcher, and reports non-destructive error', async () => {
    vi.mocked(tauriIpc.invokeStopWatchingNote).mockResolvedValue();
    vi.mocked(tauriIpc.invokeWatchNoteFile).mockResolvedValue();
    vi.mocked(tauriIpc.invokeRenameOrDeleteNote).mockRejectedValue(
      new tauriIpc.DriftIpcError({
        code: 'trash_unavailable',
        message: 'Trash service unavailable',
        path: '/tmp/notes/closures.md',
      }),
    );

    const deleted = await useWorkspaceStore.getState().deleteNote('/tmp/notes/closures.md');

    expect(deleted).toBe(false);
    expect(tauriIpc.invokeStopWatchingNote).toHaveBeenCalledTimes(1);
    expect(tauriIpc.invokeWatchNoteFile).toHaveBeenCalledWith('/tmp/notes/closures.md');
    expect(useWorkspaceStore.getState().files).toHaveLength(1);
    expect(useWorkspaceStore.getState().errorMessage).toContain('Could not move closures.md to Trash');
    expect(useWorkspaceStore.getState().errorMessage).toContain('not deleted');
  });

  it('A4: failed write keeps buffer dirty, exposes retry, and succeeds on retry', async () => {
    vi.mocked(tauriIpc.invokeWriteFile).mockRejectedValueOnce(
      new tauriIpc.DriftIpcError({ code: 'io_error', message: 'Disk full' }),
    );

    useWorkspaceStore.getState().scheduleAutoSave('HANDWRITTEN KEEP ME\nRETRY ME');
    const first = await flushPendingEdits();

    expect(first).toBe(false);
    expect(useWorkspaceStore.getState().canRetrySave).toBe(true);
    expect(useWorkspaceStore.getState().saveStatus).toBe('error');
    expect(useWorkspaceStore.getState().activeFileRevision).toBe('sha256:rev1');

    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValueOnce({
      status: 'saved',
      revision: 'sha256:rev2',
      wordCount: 5,
      lineEnding: 'lf',
    });

    const retried = await useWorkspaceStore.getState().retrySave();
    expect(retried).toBe(true);
    expect(useWorkspaceStore.getState().canRetrySave).toBe(false);
    expect(useWorkspaceStore.getState().saveStatus).toBe('saved');
    expect(useWorkspaceStore.getState().activeFileRevision).toBe('sha256:rev2');
  });

  it('A2/A5: failed openFolderPath (workspace_locked) preserves current workspace watchers and shows lock message', async () => {
    vi.mocked(tauriIpc.invokeOpenWorkspaceFolder).mockRejectedValueOnce(
      new tauriIpc.DriftIpcError({
        code: 'workspace_locked',
        message: 'Workspace already locked by another instance',
        path: '/tmp/other-notes',
      }),
    );

    await useWorkspaceStore.getState().openFolderPath('/tmp/other-notes');

    expect(tauriIpc.invokeStopWatchingNote).not.toHaveBeenCalled();
    expect(tauriIpc.invokeStopWatching).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().rootPath).toBe('/tmp/notes');
    expect(useWorkspaceStore.getState().activeFileId).toBe('/tmp/notes/closures.md');
    expect(useWorkspaceStore.getState().errorMessage).toContain('already open in another DriftMD window');
  });

  it('A1/editor-core: applySourceFileUpdate NEVER mutates note while idlePhase is RAW_ACTIVE', async () => {
    const inserted = insertSyncRegion(
      'HANDWRITTEN KEEP ME',
      'closures.js',
      '```js\nconst value = 1;\n```',
      'lf',
    );
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const scopedSpy = vi.fn(() => true);
    useEditorStore.setState({
      documentText: inserted.note,
      idlePhase: 'RAW_ACTIVE',
    });
    useEditorStore.getState().registerEditorActions({
      undoFormat: () => false,
      forceConvert: () => {},
      formatDocument: async () => {},
      applyScopedEdit: scopedSpy,
    });

    await useWorkspaceStore.getState().applySourceFileUpdate({
      sourcePath: '/tmp/notes/closures.js',
      targetMdPath: '/tmp/notes/closures.md',
      sourceContent: 'const value = 2;',
      convertedMarkdown: '```js\nconst value = 2;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
      sourceRevision: 'sha256:src2',
      sourceLineEnding: 'lf',
    });
    await flushPendingEdits();

    expect(scopedSpy).not.toHaveBeenCalled();
    expect(tauriIpc.invokeWriteFile).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentText).toBe(inserted.note);
    expect(useEditorStore.getState().statusNote).toContain('sync paused while typing');
  });
});
