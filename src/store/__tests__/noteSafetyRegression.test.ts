import { EditorState } from '@codemirror/state';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  driftExternalSyncAnnotation,
  driftScopedSyncAnnotation,
  mapFormatUndoThroughUpdate,
} from '../../editor/driftExtension';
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
      sourceConflict: null,
      isResolvingSourceConflict: false,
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

  it('PR#12 #9: mapFormatUndoThroughUpdate clears format-undo record on driftScopedSyncAnnotation', () => {
    const state = EditorState.create({ doc: 'Intro\n\n## Formatted\n\nOutro' });
    const record = {
      from: 7,
      to: 19,
      rawText: 'Formatted',
      formattedText: '## Formatted',
      isLatestEdit: true,
    };

    // Normal user edit preserves and maps the record.
    const normalTr = state.update({
      changes: { from: 0, to: 0, insert: 'Prefix ' },
    });
    const mapped = mapFormatUndoThroughUpdate(record, { transactions: [normalTr] });
    expect(mapped).not.toBeNull();
    expect(mapped?.from).toBe(14);
    expect(mapped?.to).toBe(26);
    expect(mapped?.isLatestEdit).toBe(false);

    // Scoped sync full-document replacement clears the record so format-undo cannot clobber the note.
    const scopedTr = state.update({
      changes: { from: 0, to: state.doc.length, insert: 'Intro\n\n## Formatted\n\nSynced' },
      annotations: [driftScopedSyncAnnotation.of(true)],
    });
    expect(mapFormatUndoThroughUpdate(record, { transactions: [scopedTr] })).toBeNull();

    // External sync also clears the record.
    const extTr = state.update({
      changes: { from: 0, to: state.doc.length, insert: 'External disk text' },
      annotations: [driftExternalSyncAnnotation.of(true)],
    });
    expect(mapFormatUndoThroughUpdate(record, { transactions: [extTr] })).toBeNull();
  });

  it('PR#12 #10: write conflict preserves newer edits typed while write was in flight', async () => {
    let resolveWrite!: (value: import('../../types/ipc').WriteFileResult) => void;
    vi.mocked(tauriIpc.invokeWriteFile).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveWrite = resolve;
        }),
    );

    useWorkspaceStore.getState().scheduleAutoSave('DRAFT_1');
    const flushPromise = flushPendingEdits();
    await Promise.resolve();

    // User types more text while the first write is still in flight.
    useWorkspaceStore.getState().scheduleAutoSave('DRAFT_2_LATEST');

    resolveWrite({
      status: 'conflict',
      reason: 'modified',
      diskRevision: 'sha256:disk2',
      diskContent: 'DISK_VERSION',
      diskLineEnding: 'lf',
    });

    expect(await flushPromise).toBe(false);
    const conflict = useWorkspaceStore.getState().noteConflict;
    expect(conflict).not.toBeNull();
    expect(conflict?.localContent).toBe('DRAFT_2_LATEST');

    // Save a copy writes the latest draft, not DRAFT_1.
    vi.mocked(tauriIpc.invokeSaveNoteCopy).mockResolvedValueOnce({
      id: '/tmp/notes/closures (conflict).md',
      name: 'closures (conflict).md',
      path: '/tmp/notes/closures (conflict).md',
      wordCount: 1,
    });
    vi.mocked(tauriIpc.invokeReadFile).mockResolvedValueOnce({
      path: '/tmp/notes/closures (conflict).md',
      content: 'DRAFT_2_LATEST',
      wordCount: 1,
      revision: 'sha256:copy1',
      lineEnding: 'lf',
    });
    vi.mocked(tauriIpc.invokeWatchNoteFile).mockResolvedValueOnce();
    vi.mocked(tauriIpc.invokeStopWatching).mockResolvedValueOnce();

    const savedCopy = await useWorkspaceStore.getState().resolveConflictSaveCopy();
    expect(savedCopy).toBe(true);
    expect(tauriIpc.invokeSaveNoteCopy).toHaveBeenCalledWith(
      '/tmp/notes/closures.md',
      'DRAFT_2_LATEST',
    );
  });

  it('PR#12 #11: source write conflict exposes reload and overwrite recovery and unblocks flush/unlink', async () => {
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValueOnce({
      status: 'conflict',
      reason: 'modified',
      diskRevision: 'sha256:src_disk2',
      diskContent: 'const value = 99;',
      diskLineEnding: 'lf',
    });

    useWorkspaceStore.getState().updateWatchedSourceContent('const value = 42;');
    expect(await flushPendingEdits()).toBe(false);

    const conflict = useWorkspaceStore.getState().sourceConflict;
    expect(conflict).not.toBeNull();
    expect(conflict?.diskRevision).toBe('sha256:src_disk2');
    expect(conflict?.localContent).toBe('const value = 42;');
    expect(useWorkspaceStore.getState().saveStatus).toBe('conflict');

    // Calling flushPendingEdits while sourceConflict is active returns false without re-sending doomed write.
    expect(await flushPendingEdits()).toBe(false);
    expect(tauriIpc.invokeWriteFile).toHaveBeenCalledTimes(1);

    // Overwrite uses diskRevision and catches a second stale conflict, then succeeds with latest revision.
    vi.mocked(tauriIpc.invokeWriteFile)
      .mockResolvedValueOnce({
        status: 'conflict',
        reason: 'modified',
        diskRevision: 'sha256:src_disk3',
        diskContent: 'const value = 100;',
        diskLineEnding: 'lf',
      })
      .mockResolvedValueOnce({
        status: 'saved',
        revision: 'sha256:src_saved',
        wordCount: 4,
        lineEnding: 'lf',
      });

    expect(await useWorkspaceStore.getState().resolveSourceConflictOverwrite()).toBe(false);
    expect(tauriIpc.invokeWriteFile).toHaveBeenNthCalledWith(
      2,
      '/tmp/notes/closures.js',
      'const value = 42;',
      'sha256:src_disk2',
    );
    expect(useWorkspaceStore.getState().sourceConflict?.diskRevision).toBe('sha256:src_disk3');

    expect(await useWorkspaceStore.getState().resolveSourceConflictOverwrite()).toBe(true);
    expect(tauriIpc.invokeWriteFile).toHaveBeenNthCalledWith(
      3,
      '/tmp/notes/closures.js',
      'const value = 42;',
      'sha256:src_disk3',
    );
    expect(useWorkspaceStore.getState().sourceConflict).toBeNull();
    expect(useWorkspaceStore.getState().watchedSourceRevision).toBe('sha256:src_saved');
    expect(useWorkspaceStore.getState().saveStatus).toBe('saved');
    expect(await flushPendingEdits()).toBe(true);

    // Also verify reload recovery clears pending source edit and allows unlink.
    vi.mocked(tauriIpc.invokeWriteFile).mockResolvedValueOnce({
      status: 'conflict',
      reason: 'modified',
      diskRevision: 'sha256:src_disk4',
      diskContent: 'const fresh = true;',
      diskLineEnding: 'lf',
    });
    useWorkspaceStore.getState().updateWatchedSourceContent('const stale = true;');
    expect(await flushPendingEdits()).toBe(false);
    expect(useWorkspaceStore.getState().sourceConflict).not.toBeNull();

    vi.mocked(tauriIpc.invokeReadFile).mockResolvedValueOnce({
      path: '/tmp/notes/closures.js',
      content: 'const fresh = true;',
      wordCount: 4,
      revision: 'sha256:src_disk4',
      lineEnding: 'lf',
    });
    expect(await useWorkspaceStore.getState().resolveSourceConflictReload()).toBe(true);
    expect(useWorkspaceStore.getState().sourceConflict).toBeNull();
    expect(useWorkspaceStore.getState().watchedSourceContent).toBe('const fresh = true;');
    expect(useWorkspaceStore.getState().watchedSourceRevision).toBe('sha256:src_disk4');
    expect(await flushPendingEdits()).toBe(true);

    vi.mocked(tauriIpc.invokeStopWatching).mockResolvedValueOnce();
    await useWorkspaceStore.getState().linkSourceFile(null);
    expect(useWorkspaceStore.getState().watchedSourcePath).toBeNull();
  });

  it('PR#12 #12: openFolderPath re-acquires previous folder lock if new edits arrive mid-flight', async () => {
    let resolveOpen!: (tree: import('../../types/ipc').WorkspaceTree) => void;
    vi.mocked(tauriIpc.invokeOpenWorkspaceFolder)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOpen = resolve;
          }),
      )
      .mockResolvedValueOnce({
        rootPath: '/tmp/notes',
        folderName: 'notes',
        files: [],
        sourceFiles: [],
      });

    const openPromise = useWorkspaceStore.getState().openFolderPath('/tmp/other-notes');
    await Promise.resolve();
    useWorkspaceStore.getState().scheduleAutoSave('UNSAVED EDIT DURING SWITCH');

    resolveOpen({
      rootPath: '/tmp/other-notes',
      folderName: 'other-notes',
      files: [],
      sourceFiles: [],
    });

    await openPromise;
    expect(useWorkspaceStore.getState().rootPath).toBe('/tmp/notes');
    expect(tauriIpc.invokeOpenWorkspaceFolder).toHaveBeenNthCalledWith(1, '/tmp/other-notes');
    expect(tauriIpc.invokeOpenWorkspaceFolder).toHaveBeenNthCalledWith(2, '/tmp/notes');
    expect(tauriIpc.invokeStopWatchingNote).not.toHaveBeenCalled();
  });

  it('PR#12 #13: insertLinkedSyncSection re-reads fresh documentText and aborts if note/source changed during conversion', async () => {
    let resolveConvert!: (res: import('../../types/ipc').ConvertBlockResponse) => void;
    vi.mocked(tauriIpc.invokeConvertDocument).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConvert = resolve;
        }),
    );

    useEditorStore.setState({ documentText: 'INITIAL NOTE' });
    const insertPromise = useWorkspaceStore.getState().insertLinkedSyncSection();

    // User types more text while conversion is in flight.
    useEditorStore.getState().setDocumentText('INITIAL NOTE\nTYPED DURING CONVERT');

    resolveConvert({
      blockId: 'document',
      markdown: '```js\nconst value = 1;\n```',
      detectedLanguage: 'js',
      rulesApplied: [],
      durationMs: 2,
      changed: true,
    });

    expect(await insertPromise).toBe(true);
    const updatedDoc = useEditorStore.getState().documentText;
    expect(updatedDoc).toContain('TYPED DURING CONVERT');
    expect(updatedDoc).toContain('const value = 1;');

    // Now verify abort when active note changes during conversion.
    let resolveConvert2!: (res: import('../../types/ipc').ConvertBlockResponse) => void;
    vi.mocked(tauriIpc.invokeConvertDocument).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveConvert2 = resolve;
        }),
    );

    useWorkspaceStore.setState((s) => ({
      files: [
        ...s.files,
        {
          id: '/tmp/notes/other.md',
          name: 'other.md',
          path: '/tmp/notes/other.md',
          wordCount: 2,
        },
      ],
      lastConvertedSourceMarkdown: null,
    }));
    useEditorStore.setState({ documentText: 'NOTE A' });
    const insertPromise2 = useWorkspaceStore.getState().insertLinkedSyncSection();

    // Switch active note while conversion is still in flight.
    useWorkspaceStore.setState({ activeFileId: '/tmp/notes/other.md' });
    useEditorStore.getState().setDocumentText('NOTE B MUST STAY CLEAN');

    resolveConvert2({
      blockId: 'document',
      markdown: '```js\nconst value = 1;\n```',
      detectedLanguage: 'js',
      rulesApplied: [],
      durationMs: 2,
      changed: true,
    });

    expect(await insertPromise2).toBe(false);
    expect(useEditorStore.getState().documentText).toBe('NOTE B MUST STAY CLEAN');
  });

  it('PR#12 #14: deferred source update during RAW_ACTIVE replays safely once idlePhase leaves RAW_ACTIVE', async () => {
    const inserted = insertSyncRegion(
      'HANDWRITTEN KEEP ME',
      'closures.js',
      '```js\nconst value = 1;\n```',
      'lf',
    );
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const scopedSpy = vi.fn((next: string) => {
      useEditorStore.getState().setDocumentText(next);
      useWorkspaceStore.getState().scheduleAutoSave(next);
      return true;
    });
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

    // Two updates arrive while typing; only the latest should replay after RAW_ACTIVE ends.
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
    await useWorkspaceStore.getState().applySourceFileUpdate({
      sourcePath: '/tmp/notes/closures.js',
      targetMdPath: '/tmp/notes/closures.md',
      sourceContent: 'const value = 3;',
      convertedMarkdown: '```js\nconst value = 3;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
      sourceRevision: 'sha256:src3',
      sourceLineEnding: 'lf',
    });

    expect(scopedSpy).not.toHaveBeenCalled();
    expect(useEditorStore.getState().documentText).toContain('const value = 1;');

    // Leave RAW_ACTIVE -> deferred update replays safely.
    useEditorStore.setState({ idlePhase: 'SETTLED' });

    expect(scopedSpy).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().documentText).toContain('HANDWRITTEN KEEP ME');
    expect(useEditorStore.getState().documentText).toContain('const value = 3;');
    expect(useEditorStore.getState().documentText).not.toContain('const value = 1;');

    // If user hand-edits inside the sync region while RAW_ACTIVE, replay respects edited_by_hand.
    useEditorStore.setState({ idlePhase: 'RAW_ACTIVE' });
    await useWorkspaceStore.getState().applySourceFileUpdate({
      sourcePath: '/tmp/notes/closures.js',
      targetMdPath: '/tmp/notes/closures.md',
      sourceContent: 'const value = 4;',
      convertedMarkdown: '```js\nconst value = 4;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
      sourceRevision: 'sha256:src4',
      sourceLineEnding: 'lf',
    });
    const handEdited = useEditorStore
      .getState()
      .documentText.replace('const value = 3;', 'const value = 3; // hand edited');
    useEditorStore.setState({ documentText: handEdited });

    useEditorStore.setState({ idlePhase: 'IDLE' });

    expect(scopedSpy).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().documentText).toContain('// hand edited');
    expect(useEditorStore.getState().documentText).not.toContain('const value = 4;');
  });
});
