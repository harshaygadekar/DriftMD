import {
  DEFAULT_CONVERSION_CONFIG,
  type ConversionConfig,
  type ConvertBlockRequest,
  type ConvertBlockResponse,
} from '../types/ipc';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function invokeTauri<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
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
      detectedLanguage: req.languageHint ?? null,
      rulesApplied: [],
      durationMs: 0,
      changed: false,
    };
  }
  return invokeTauri<ConvertBlockResponse>('convert_block', { req });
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
      detectedLanguage: languageHint ?? null,
      rulesApplied: [],
      durationMs: 0,
      changed: false,
    };
  }
  return invokeTauri<ConvertBlockResponse>('convert_document', {
    rawText,
    config,
    languageHint: languageHint ?? null,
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
