export type EngineMode = "local_instant" | "local_ollama";

export type ViewMode = "flow" | "split" | "raw";

export type ThemeMode = "dark" | "light";

export type LineEnding = "lf" | "crlf" | "mixed";

export type IpcErrorCode =
  | "not_found"
  | "already_exists"
  | "permission_denied"
  | "trash_unavailable"
  | "workspace_locked"
  | "invalid_utf8"
  | "invalid_input"
  | "io_error";

export interface IpcError {
  code: IpcErrorCode;
  message: string;
  path?: string;
  detail?: string;
}

export type ConflictReason = "modified" | "deleted";

export type WriteFileResult =
  | {
      status: "saved";
      revision: string;
      wordCount: number;
      lineEnding: LineEnding;
    }
  | {
      status: "conflict";
      reason: ConflictReason;
      diskRevision: string | null;
      diskContent: string | null;
      diskLineEnding?: LineEnding | null;
      diskError?: string | null;
    };

export interface NoteFileChangedEvent {
  path: string;
  exists: boolean;
  revision: string | null;
  content: string | null;
  wordCount: number;
  lineEnding?: LineEnding | null;
  error?: string | null;
}

export interface ConversionConfig {
  idleTimeoutMs: number;          // 1000..30000
  autoFormatEnabled: boolean;
  pauseLocked: boolean;
  isManualMode?: boolean;
  engineMode: EngineMode;
  stripCodeComments: boolean;
  arrowsToTables: boolean;
  ollamaUrl: string;              // default: "http://localhost:11434"
  ollamaModel: string;            // default: "qwen2.5:3b"
}

export const DEFAULT_CONVERSION_CONFIG: ConversionConfig = {
  idleTimeoutMs: 5000,
  autoFormatEnabled: true,
  pauseLocked: false,
  isManualMode: false,
  engineMode: "local_instant",
  stripCodeComments: true,
  arrowsToTables: true,
  ollamaUrl: "http://localhost:11434",
  ollamaModel: "qwen2.5:3b",
};

export interface ConvertBlockRequest {
  blockId: string;
  rawText: string;
  languageHint?: string;          // e.g. "js" when linked to patterns.js
  config: ConversionConfig;
}

export interface ConvertBlockResponse {
  blockId: string;
  markdown: string;
  detectedLanguage: string | null;
  rulesApplied: string[];         // e.g. ["strip_comment", "arrow_table", "inline_code"]
  durationMs: number;
  changed: boolean;
  fallbackNote?: string;
  suggestHeading?: boolean;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  path: string;
  linkedSource?: string;
  linkedSourcePath?: string;
  wordCount: number;
}

export interface SourceFileEntry {
  name: string;
  path: string;
  extension: string;
}

export interface WorkspaceTree {
  rootPath: string;
  folderName: string;
  files: WorkspaceFile[];
  sourceFiles: SourceFileEntry[];
}

export interface FilePayload {
  path: string;
  content: string;
  wordCount: number;
  revision: string;
  lineEnding: LineEnding;
}

export interface HistorySnapshot {
  blockId: string;
  filePath: string;
  beforeRaw: string;
  afterMarkdown: string;
  timestampMs: number;
}

export interface SourceFileUpdatedEvent {
  sourcePath: string;
  targetMdPath: string;
  sourceContent: string;
  convertedMarkdown: string;
  detectedLanguage: string | null;
  durationMs: number;
  sourceRevision: string;
  sourceLineEnding: LineEnding;
}
