import {
  DEFAULT_CONVERSION_CONFIG,
  type ConversionConfig,
  type ConvertBlockRequest,
  type ConvertBlockResponse,
  type FilePayload,
  type HistorySnapshot,
  type IpcError,
  type IpcErrorCode,
  type NoteFileChangedEvent,
  type SourceFileUpdatedEvent,
  type WorkspaceFile,
  type WorkspaceTree,
  type WriteFileResult,
} from '../types/ipc';

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<IpcErrorCode>([
  'not_found',
  'already_exists',
  'permission_denied',
  'trash_unavailable',
  'workspace_locked',
  'invalid_utf8',
  'invalid_input',
  'io_error',
]);

export class DriftIpcError extends Error {
  readonly code: IpcErrorCode;
  readonly path?: string;
  readonly detail?: string;

  constructor(err: IpcError) {
    super(err.message);
    this.name = 'DriftIpcError';
    this.code = err.code;
    this.path = err.path;
    this.detail = err.detail;
  }
}

export function parseIpcError(err: unknown, fallback = 'Operation failed'): DriftIpcError {
  if (err instanceof DriftIpcError) {
    return err;
  }
  if (err && typeof err === 'object') {
    const candidate = err as Partial<IpcError> & { message?: unknown };
    if (
      typeof candidate.code === 'string' &&
      KNOWN_ERROR_CODES.has(candidate.code) &&
      typeof candidate.message === 'string'
    ) {
      return new DriftIpcError({
        code: candidate.code as IpcErrorCode,
        message: candidate.message,
        path: typeof candidate.path === 'string' ? candidate.path : undefined,
        detail: typeof candidate.detail === 'string' ? candidate.detail : undefined,
      });
    }
    if (err instanceof Error) {
      return new DriftIpcError({
        code: 'io_error',
        message: err.message || fallback,
      });
    }
  }
  if (typeof err === 'string' && err.trim()) {
    try {
      const parsed = JSON.parse(err) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parseIpcError(parsed, fallback);
      }
    } catch {
      // Plain string error from Rust or mock.
    }
    return new DriftIpcError({
      code: 'io_error',
      message: err,
    });
  }
  return new DriftIpcError({
    code: 'io_error',
    message: fallback,
  });
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function invokeTauri<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw parseIpcError(err, `Command failed: ${cmd}`);
  }
}

/**
 * Calls the Rust `convert_block` Tauri IPC command.
 * In plain browser preview (outside Tauri), returns an unchanged no-op response cleanly.
 */
export async function invokeConvertBlock(
  req: ConvertBlockRequest,
): Promise<ConvertBlockResponse> {
  if (!isTauriRuntime()) {
    return {
      blockId: req.blockId,
      markdown: req.rawText,
      detectedLanguage: req.languageHint || null,
      rulesApplied: [],
      durationMs: 0,
      changed: false,
    };
  }
  return invokeTauri<ConvertBlockResponse>('convert_block', {
    req: {
      ...req,
      languageHint: req.languageHint || undefined,
    },
  });
}

export async function invokeConvertDocument(
  rawText: string,
  config: ConversionConfig,
  languageHint?: string,
): Promise<ConvertBlockResponse> {
  if (!isTauriRuntime()) {
    return {
      blockId: 'document',
      markdown: rawText,
      detectedLanguage: languageHint || null,
      rulesApplied: [],
      durationMs: 0,
      changed: false,
    };
  }
  return invokeTauri<ConvertBlockResponse>('convert_document', {
    rawText,
    config,
    languageHint: languageHint || null,
  });
}

export async function invokeLoadConfig(): Promise<ConversionConfig> {
  if (!isTauriRuntime()) {
    return { ...DEFAULT_CONVERSION_CONFIG };
  }
  try {
    return await invokeTauri<ConversionConfig>('load_config');
  } catch {
    return { ...DEFAULT_CONVERSION_CONFIG };
  }
}

export async function invokeSaveConfig(config: ConversionConfig): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  try {
    await invokeTauri<void>('save_config', { config });
  } catch {
    // Non-fatal persistence failure; keep UI responsive.
  }
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Open DriftMD Workspace Folder',
  });
  return typeof selected === 'string' ? selected : null;
}

const DESKTOP_RUNTIME_ERROR =
  'Workspace disk operations require the desktop runtime.';

export async function invokeOpenWorkspaceFolder(
  path: string,
): Promise<WorkspaceTree> {
  if (!isTauriRuntime()) {
    throw new DriftIpcError({ code: 'io_error', message: DESKTOP_RUNTIME_ERROR });
  }
  return invokeTauri<WorkspaceTree>('open_workspace_folder', { path });
}

export async function invokeReadFile(path: string): Promise<FilePayload> {
  if (!isTauriRuntime()) {
    throw new DriftIpcError({ code: 'io_error', message: DESKTOP_RUNTIME_ERROR });
  }
  return invokeTauri<FilePayload>('read_file', { path });
}

export async function invokeWriteFile(
  path: string,
  content: string,
  expectedRevision: string | null,
): Promise<WriteFileResult> {
  if (!isTauriRuntime()) {
    return {
      status: 'saved',
      revision: expectedRevision ?? 'browser-demo',
      wordCount: content.trim() ? content.trim().split(/\s+/).length : 0,
      lineEnding: content.includes('\r\n') ? 'crlf' : 'lf',
    };
  }
  return invokeTauri<WriteFileResult>('write_file', {
    path,
    content,
    expectedRevision,
  });
}

export async function invokeSaveNoteCopy(
  originalPath: string,
  content: string,
): Promise<WorkspaceFile> {
  if (!isTauriRuntime()) {
    throw new DriftIpcError({ code: 'io_error', message: DESKTOP_RUNTIME_ERROR });
  }
  return invokeTauri<WorkspaceFile>('save_note_copy', {
    originalPath,
    content,
  });
}

export async function invokeCreateNote(
  folderPath: string,
  name: string,
): Promise<WorkspaceFile> {
  if (!isTauriRuntime()) {
    throw new DriftIpcError({ code: 'io_error', message: DESKTOP_RUNTIME_ERROR });
  }
  return invokeTauri<WorkspaceFile>('create_note', { folderPath, name });
}

export async function invokeRenameOrDeleteNote(
  path: string,
  action: 'rename' | 'delete',
  newName?: string,
): Promise<WorkspaceFile | null> {
  if (!isTauriRuntime()) {
    throw new DriftIpcError({ code: 'io_error', message: DESKTOP_RUNTIME_ERROR });
  }
  return invokeTauri<WorkspaceFile | null>('rename_or_delete_note', {
    path,
    action,
    newName: newName ?? null,
  });
}

export async function invokeRecordHistorySnapshot(
  workspaceRoot: string,
  snapshot: HistorySnapshot,
): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invokeTauri<void>('record_history_snapshot', {
      workspaceRoot,
      snapshot,
    });
  } catch {
    // Non-fatal snapshot error; never block writing flow.
  }
}

export async function invokeWatchNoteFile(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauri<void>('watch_note_file', { path });
}

export async function invokeStopWatchingNote(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invokeTauri<void>('stop_watching_note');
  } catch {
    // Ignore stop errors.
  }
}

export async function invokeWatchSourceFile(
  sourcePath: string,
  targetMdPath: string,
  config: ConversionConfig,
): Promise<SourceFileUpdatedEvent | null> {
  if (!isTauriRuntime()) return null;
  return invokeTauri<SourceFileUpdatedEvent>('watch_source_file', {
    sourcePath,
    targetMdPath,
    config,
  });
}

export async function invokeStopWatching(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invokeTauri<void>('stop_watching');
  } catch {
    // Ignore stop errors.
  }
}

export async function invokeCheckOllamaStatus(
  ollamaUrl: string,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    return await invokeTauri<boolean>('check_ollama_status', { ollamaUrl });
  } catch {
    return false;
  }
}

export async function listenSourceFileUpdated(
  handler: (event: SourceFileUpdatedEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<SourceFileUpdatedEvent>('source-file-updated', (ev) => {
    handler(ev.payload);
  });
}

export async function listenNoteFileChanged(
  handler: (event: NoteFileChangedEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  return listen<NoteFileChangedEvent>('note-file-changed', (ev) => {
    handler(ev.payload);
  });
}
