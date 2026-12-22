export type EngineMode = "local_instant" | "local_ollama";

export type ViewMode = "flow" | "split" | "raw";

export type ThemeMode = "dark" | "light";

export interface ConversionConfig {
  idleTimeoutMs: number;          // 1000..30000
  autoFormatEnabled: boolean;
  pauseLocked: boolean;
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
}

export interface WorkspaceFile {
  id: string;
  name: string;
  path: string;
  linkedSource?: string;
  wordCount: number;
}
