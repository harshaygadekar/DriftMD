import type { Page } from '@playwright/test';
import type {
  ConversionConfig,
  ConvertBlockResponse,
  EngineMode,
  HistorySnapshot,
  IpcError,
  LineEnding,
  NoteFileChangedEvent,
  SourceFileEntry,
  SourceFileUpdatedEvent,
  WorkspaceFile,
  WorkspaceTree,
  WriteFileResult,
} from '../../src/types/ipc';

export type {
  ConversionConfig,
  ConvertBlockResponse,
  EngineMode,
  HistorySnapshot,
  IpcError,
  LineEnding,
  NoteFileChangedEvent,
  SourceFileEntry,
  SourceFileUpdatedEvent,
  WorkspaceFile,
  WorkspaceTree,
  WriteFileResult,
};

export interface RecordedTauriCall {
  cmd: string;
  args: Record<string, unknown> | undefined;
  timestampMs: number;
}

export interface TauriMockOptions {
  /** Initial `ConversionConfig` returned by `load_config`. */
  initialConfig?: Partial<ConversionConfig>;
  /** Virtual workspace root directory path (default `'/mock/practice-problems'`). */
  workspaceRoot?: string;
  /** Path returned by `plugin:dialog|open` (default `workspaceRoot`; pass `null` to simulate cancel). */
  pickedFolderPath?: string | null;
  /** Map of absolute file paths (or filenames relative to `workspaceRoot`) to contents. */
  files?: Record<string, string>;
  /** Optional explicit mapping from markdown file path/name to companion source path/name. */
  links?: Record<string, string>;
  /** Whether `check_ollama_status` reports Ollama online and `local_ollama` skips fallback. */
  ollamaOnline?: boolean;
  suggestHeading?: boolean;
  /** Artificial latency (ms) applied to IPC calls (global number or per-command map). */
  commandDelayMs?: number | Record<string, number>;
  /** Inject rejections for specific IPC command names (command -> error message or structured IpcError). */
  failCommands?: Record<string, string | IpcError>;
  /** Initial maximized window state (default `false`). */
  isMaximized?: boolean;
}

interface InternalMockState {
  config: ConversionConfig;
  workspaceRoot: string;
  pickedFolderPath: string | null;
  files: Record<string, string>;
  links: Record<string, string>;
  ollamaOnline: boolean;
  suggestHeading?: boolean;
  commandDelayMs: number | Record<string, number>;
  failCommands: Record<string, string | IpcError>;
  isMaximized: boolean;
  watching: { sourcePath: string; targetMdPath: string } | null;
  watchingNote: string | null;
  history: Array<{ workspaceRoot: string; snapshot: HistorySnapshot }>;
}

interface MockBridge {
  getCalls: (command?: string) => RecordedTauriCall[];
  clearCalls: () => void;
  emitEvent: (event: string, payload: unknown) => number;
  getFiles: () => Record<string, string>;
  getHistory: () => Array<{ workspaceRoot: string; snapshot: HistorySnapshot }>;
  setOllamaOnline: (online: boolean) => void;
  setFailCommand: (cmd: string, error: string | IpcError | null) => void;
  writeExternalFile: (filePath: string, content: string, emitWatcher?: boolean) => string;
  deleteExternalFile: (filePath: string, emitWatcher?: boolean) => void;
  renameReplaceExternalFile: (filePath: string, content: string, emitWatcher?: boolean) => string;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke: (cmd: string, args?: Record<string, unknown>, options?: unknown) => Promise<unknown>;
      transformCallback: (callback?: (response: unknown) => void, once?: boolean) => number;
      unregisterCallback: (id: number) => void;
      convertFileSrc: (filePath: string, protocol?: string) => string;
      metadata: {
        currentWindow: { label: string };
        currentWebview: { label: string; windowLabel: string };
      };
    };
    __TAURI_EVENT_PLUGIN_INTERNALS__?: {
      unregisterListener: (event: string, eventId: number) => void;
    };
    __DRIFTMD_TAURI_MOCK__?: MockBridge;
  }
}

export const DEFAULT_MOCK_WORKSPACE_ROOT = '/mock/practice-problems';

export const DEFAULT_MOCK_CONFIG: ConversionConfig = {
  idleTimeoutMs: 5000,
  autoFormatEnabled: true,
  pauseLocked: false,
  engineMode: 'local_instant',
  stripCodeComments: true,
  arrowsToTables: true,
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:3b',
};

export const DEFAULT_MOCK_PATTERNS_MD = `# String Patterns & Input Cleaning

## Layer 1: String Cleaning, Transformation & Extraction

### A. Removing unnecessary spaces

use \`str.trim()\` which turns \`" Rahul sharma"\` to \`"Rahul sharma"\`.

\`\`\`js
str.trim().replace(/\\s+/g, " ")
\`\`\`

| Token | Meaning |
| :--- | :--- |
| \`//\` | defines a regex |
| \`\\s\` | matches any whitespace character |
| \`+\` | matches one or more consecutive occurrences |
| \`g\` | global flag to replace all matches in the string |

2. validate -> check user input before saving
methods: Regex + .test(), .match(), .trim()
/*
  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/
  return emailPattern.test(rawEmail.trim())
*/
`;

export const DEFAULT_MOCK_PATTERNS_JS = [
  '/*',
  'Layer 1: String cleaning, transformation & extraction',
  '',
  'A. Removing unnecessary spaces',
  'use str.trim() which turns " Rahul sharma" to "Rahul sharma".',
  '.trim().replace(/\\s+/g, " ")',
  '',
  '// -> defines a regex',
  '\\s -> matches any whitespace character',
  '+ -> matches one or more consecutive occurrences',
  'g -> global flag to replace all matches in the string',
  '*/',
  '',
  'export function normalizeName(rawName) {',
  '  return rawName.trim().replace(/\\s+/g, " ");',
  '}',
  '',
  '/*',
  '2. validate -> check user input before saving',
  'methods: Regex + .test(), .match(), .trim()',
  '*/',
  '',
  'export function isValidEmail(rawEmail) {',
  '  const emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;',
  '  return emailPattern.test(rawEmail.trim());',
  '}',
].join('\n');

export const DEFAULT_MOCK_FILES: Record<string, string> = {
  [`${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.md`]: DEFAULT_MOCK_PATTERNS_MD,
  [`${DEFAULT_MOCK_WORKSPACE_ROOT}/object-iteration.md`]: `# Object Iteration

Use \`Object.entries(obj)\` when both key and value are needed.
`,
  [`${DEFAULT_MOCK_WORKSPACE_ROOT}/class-static-inheritance.md`]: `# Class Static Methods & Inheritance

Static helpers live on the constructor rather than on instances.
`,
  [`${DEFAULT_MOCK_WORKSPACE_ROOT}/array-object.md`]: `# Array & Object Patterns

Prefer \`.map()\`, \`.filter()\`, and \`.reduce()\` for declarative pipelines.
`,
  [`${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.js`]: DEFAULT_MOCK_PATTERNS_JS,
  [`${DEFAULT_MOCK_WORKSPACE_ROOT}/helpers.py`]: `"""
Layer 2: Python string helpers
strip -> removes leading and trailing whitespace
split -> breaks a string into a list of tokens
"""

def clean_input(text: str) -> str:
    return " ".join(text.strip().split())
`,
};

function normalizeSeededFiles(
  workspaceRoot: string,
  filesOverride?: Record<string, string>,
): Record<string, string> {
  if (!filesOverride) {
    const root = workspaceRoot.replace(/\/+$/, '');
    if (root === DEFAULT_MOCK_WORKSPACE_ROOT) {
      return { ...DEFAULT_MOCK_FILES };
    }
    const rebased: Record<string, string> = {};
    for (const [fullPath, content] of Object.entries(DEFAULT_MOCK_FILES)) {
      const name = fullPath.slice(DEFAULT_MOCK_WORKSPACE_ROOT.length + 1);
      rebased[`${root}/${name}`] = content;
    }
    return rebased;
  }
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(filesOverride)) {
    const fullPath = key.startsWith('/') ? key : `${workspaceRoot.replace(/\/+$/, '')}/${key}`;
    normalized[fullPath] = value;
  }
  return normalized;
}

function normalizeSeededLinks(
  workspaceRoot: string,
  hasCustomFiles: boolean,
  linksOverride?: Record<string, string>,
): Record<string, string> {
  if (!linksOverride) {
    // Only seed the default demo link when using DEFAULT_MOCK_FILES; custom test workspaces
    // must NOT implicitly link same-stem files unless explicitly requested.
    if (hasCustomFiles) return {};
    return {
      [`${workspaceRoot}/patterns.md`]: `${workspaceRoot}/patterns.js`,
    };
  }
  const root = workspaceRoot.replace(/\/+$/, '');
  const normalized: Record<string, string> = {};
  for (const [mdKey, srcKey] of Object.entries(linksOverride)) {
    const mdPath = mdKey.startsWith('/') ? mdKey : `${root}/${mdKey}`;
    const srcPath = srcKey.startsWith('/') ? srcKey : `${root}/${srcKey}`;
    normalized[mdPath] = srcPath;
  }
  return normalized;
}

/**
 * Installs a full mock Tauri v2 runtime (`window.__TAURI_INTERNALS__` and
 * `window.__TAURI_EVENT_PLUGIN_INTERNALS__`) before page scripts execute.
 *
 * Covers all DriftMD Rust IPC commands plus `plugin:dialog|open`,
 * `plugin:event|listen`, `plugin:event|unlisten`, and `plugin:window|*`.
 */
export async function installTauriMock(
  page: Page,
  options: TauriMockOptions = {},
): Promise<void> {
  const workspaceRoot = (options.workspaceRoot ?? DEFAULT_MOCK_WORKSPACE_ROOT).replace(/\/+$/, '');
  const seed: InternalMockState = {
    config: {
      ...DEFAULT_MOCK_CONFIG,
      ...options.initialConfig,
    },
    workspaceRoot,
    pickedFolderPath:
      options.pickedFolderPath === undefined ? workspaceRoot : options.pickedFolderPath,
    files: normalizeSeededFiles(workspaceRoot, options.files),
    links: normalizeSeededLinks(workspaceRoot, Boolean(options.files), options.links),
    suggestHeading: options.suggestHeading,
    ollamaOnline: options.ollamaOnline ?? false,
    commandDelayMs: options.commandDelayMs ?? 0,
    failCommands: { ...(options.failCommands ?? {}) },
    isMaximized: options.isMaximized ?? false,
    watching: null,
    watchingNote: null,
    history: [],
  };

  await page.addInitScript((initialState: InternalMockState) => {
    const CONFIG_STORAGE_KEY = '__driftmd_tauri_mock_config__';

    let restoredConfig: Partial<ConversionConfig> | null = null;
    try {
      const raw = window.sessionStorage.getItem(CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object') {
          restoredConfig = parsed as Partial<ConversionConfig>;
        }
      }
    } catch {
      // Ignore storage access errors (e.g. about:blank opaque origin).
    }

    const state = {
      config: { ...initialState.config, ...(restoredConfig ?? {}) },
      workspaceRoot: initialState.workspaceRoot,
      pickedFolderPath: initialState.pickedFolderPath,
      files: { ...initialState.files },
      links: { ...initialState.links },
      ollamaOnline: initialState.ollamaOnline,
      commandDelayMs: initialState.commandDelayMs,
      failCommands: { ...initialState.failCommands },
      isMaximized: initialState.isMaximized,
      watching: initialState.watching,
      watchingNote: initialState.watchingNote,
      history: [] as Array<{ workspaceRoot: string; snapshot: HistorySnapshot }>,
    };

    const calls: RecordedTauriCall[] = [];
    const callbacks = new Map<number, { fn: (response: unknown) => void; once: boolean }>();
    const listeners = new Map<string, number[]>();
    let nextCallbackId = 1;

    const detectLineEnding = (text: string): LineEnding => {
      let crlf = 0;
      let lf = 0;
      for (let i = 0; i < text.length; i++) {
        if (text[i] === '\r' && text[i + 1] === '\n') {
          crlf += 1;
          i += 1;
        } else if (text[i] === '\n') {
          lf += 1;
        }
      }
      if (crlf > 0 && lf > 0) return 'mixed';
      if (crlf > 0) return 'crlf';
      return 'lf';
    };

    const revisionOf = (text: string): string => {
      // Deterministic content hash (exact bytes including CRLF vs LF) formatted like sha256:<hex>.
      let h1 = 0xcbf29ce484222325n;
      let h2 = 0x84222325cbf29ce4n;
      const prime = 0x100000001b3n;
      const mask = 0xffffffffffffffffn;
      for (let i = 0; i < text.length; i++) {
        const ch = BigInt(text.charCodeAt(i));
        h1 = ((h1 ^ ch) * prime) & mask;
        h2 = ((h2 ^ (ch + BigInt(i + 1))) * prime) & mask;
      }
      return `sha256:${h1.toString(16).padStart(16, '0')}${h2.toString(16).padStart(16, '0')}${text.length.toString(16).padStart(32, '0')}`;
    };

    const resolveMockPath = (filePath: string): string =>
      filePath.startsWith('/') ? filePath : `${state.workspaceRoot}/${filePath}`;

    const baseName = (filePath: string): string => {
      const cleaned = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
      const idx = cleaned.lastIndexOf('/');
      return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
    };

    const dirName = (filePath: string): string => {
      const cleaned = filePath.replace(/\\/g, '/').replace(/\/+$/, '');
      const idx = cleaned.lastIndexOf('/');
      return idx >= 0 ? cleaned.slice(0, idx) : '';
    };

    const stemOf = (name: string): string => {
      const dot = name.lastIndexOf('.');
      return dot > 0 ? name.slice(0, dot) : name;
    };

    const extOf = (name: string): string => {
      const dot = name.lastIndexOf('.');
      return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
    };

    const countWords = (text: string): number => {
      const trimmed = text.trim();
      if (!trimmed) return 0;
      return trimmed.split(/\s+/).length;
    };

    const isSourceExt = (ext: string): boolean =>
      ['js', 'ts', 'jsx', 'tsx', 'py', 'rs'].includes(ext);

    const inferLang = (text: string, hint?: string | null): string => {
      if (/\b(def |import |print\(|elif |None\b|True\b|False\b)/.test(text)) return 'py';
      if (/\b(const |let |var |function |export |return |=>|\.trim\(|\.replace\(|\.test\()/.test(text)) {
        return hint === 'ts' || hint === 'tsx' ? hint : 'js';
      }
      if (/\b(SELECT |FROM |WHERE |INSERT |UPDATE )/i.test(text)) return 'sql';
      if (/^\s*\{[\s\S]*\}\s*$/.test(text)) return 'json';
      return hint || 'js';
    };

    const looksLikeCodeLine = (line: string): boolean => {
      const t = line.trim();
      if (!t) return false;
      if (/^[\w$.]+\([^)]*\);?\s*\}$/.test(t)) return true;
      if (
        /^(const|let|var|function|return|export|import|def|class|if|for|while|emailPattern)\b/.test(
          t,
        )
      ) {
        return true;
      }
      if (/^\.[a-zA-Z_]\w*\(/.test(t)) return true;
      if (/[=;]/.test(t) && /[()[\]{}/.]/.test(t)) return true;
      if (/\/[^/\s]+\/[gimsuy]*/.test(t) && t.includes('(')) return true;
      return false;
    };

    const backtickInlineTokens = (line: string): string => {
      // Split by existing inline code spans so we never double-wrap backticks.
      const segments = line.split(/(`[^`]*`)/g);
      return segments
        .map((seg, idx) => {
          if (idx % 2 === 1) return seg;
          // Wrap double-quoted examples like " Rahul sharma"
          let out = seg.replace(/"([^"]+)"/g, '`$1`');
          // Wrap dot methods / function calls like str.trim(), .test(), .match()
          out = out.replace(
            /(^|[\s,(+])((?:[a-zA-Z_]\w*)?\.[a-zA-Z_]\w*\([^)]*\))/g,
            '$1`$2`',
          );
          // Wrap regex literals like /\s+/g
          out = out.replace(/(^|[\s,(])(\/[^/\s]+\/[gimsuy]*)/g, '$1`$2`');
          // Wrap core keywords when standalone
          out = out.replace(
            /\b(async\/await|try\.\.\.catch|if\/else if|Promise)\b/g,
            '`$1`',
          );
          return out;
        })
        .join('');
    };

    const shouldBacktickArrowToken = (token: string): boolean => {
      const t = token.trim();
      if (!t || (t.startsWith('`') && t.endsWith('`'))) return false;
      return /[\\/+()[\]{}.=<>:*?^$]|^g$|^i$|^m$|^s$|\.\w+\(/.test(t) || /^[a-z_][a-zA-Z0-9_]*$/.test(t);
    };

    const parseArrowLine = (line: string): { token: string; meaning: string } | null => {
      const m = /^(.+?)\s*(?:->|→)\s*(.+)$/.exec(line.trim());
      if (!m) return null;
      return { token: m[1].trim(), meaning: m[2].trim() };
    };

    const unwrapComments = (
      raw: string,
      stripComments: boolean,
      rules: Set<string>,
    ): { text: string; unwrappedCodeBlocks: string[] } => {
      if (!stripComments) {
        return { text: raw, unwrappedCodeBlocks: [] };
      }

      const unwrappedCodeBlocks: string[] = [];
      let text = raw.replace(/\/\*([\s\S]*?)\*\//g, (_match, inner: string) => {
        rules.add('strip_comment');
        const cleanedLines = inner
          .replace(/^\r?\n|\r?\n$/g, '')
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*\*\s?/, ''));
        const nonEmpty = cleanedLines.filter((l) => l.trim().length > 0);
        const allCode = nonEmpty.length > 0 && nonEmpty.every((l) => looksLikeCodeLine(l));
        if (allCode) {
          const minIndent = Math.min(
            ...nonEmpty.map((l) => (/^(\s*)/.exec(l)?.[1].length ?? 0)),
          );
          const dedented = cleanedLines
            .map((l) => l.slice(minIndent))
            .join('\n')
            .trim();
          const lang = inferLang(dedented, null);
          rules.add('code_block');
          unwrappedCodeBlocks.push(dedented);
          return `\n\`\`\`${lang}\n${dedented}\n\`\`\`\n`;
        }
        return cleanedLines.join('\n');
      });

      const lines = text.split(/\r?\n/);
      const processedLines = lines.map((line) => {
        // Preserve literal regex slash token definitions like `// -> defines a regex`.
        if (/^\s*\/\/\s*(?:->|→)\s+/.test(line)) {
          return line.trim();
        }
        if (/^\s*\/\/\s+/.test(line)) {
          rules.add('strip_comment');
          return line.replace(/^\s*\/\/\s+/, '');
        }
        return line;
      });

      text = processedLines.join('\n');
      return { text, unwrappedCodeBlocks };
    };

    const convertBlockDeterministic = (
      rawText: string,
      config: ConversionConfig,
      languageHint?: string | null,
      blockId = 'block-0',
    ): ConvertBlockResponse => {
      const started = performance.now();
      const rules = new Set<string>();
      const trimmedOriginal = rawText.replace(/\r\n/g, '\n').trim();
      if (!trimmedOriginal) {
        return {
          blockId,
          markdown: rawText,
          detectedLanguage: languageHint ?? null,
          rulesApplied: [],
          durationMs: 0,
          changed: false,
        };
      }

      const { text: unwrapped } = unwrapComments(
        rawText.replace(/\r\n/g, '\n'),
        config.stripCodeComments,
        rules,
      );

      const lines = unwrapped.split('\n');
      const out: string[] = [];
      let inFence = false;
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (/^```/.test(trimmed)) {
          if (!inFence && out.length > 0 && out[out.length - 1] !== '') {
            out.push('');
          }
          inFence = !inFence;
          out.push(line);
          i += 1;
          continue;
        }

        if (inFence) {
          out.push(line);
          i += 1;
          continue;
        }

        if (!trimmed) {
          if (out.length > 0 && out[out.length - 1] !== '') {
            out.push('');
          }
          i += 1;
          continue;
        }

        // Preserve already-converted Markdown headings, tables, and blockquotes.
        if (/^#{1,6}\s/.test(trimmed) || /^\|/.test(trimmed) || /^>/.test(trimmed)) {
          out.push(line);
          i += 1;
          continue;
        }

        // Arrow table detection: 2+ consecutive `token -> desc` lines.
        if (config.arrowsToTables) {
          const firstArrow = parseArrowLine(trimmed);
          const isNumbered = /^\d+\.\s+/.test(trimmed);
          if (firstArrow && !isNumbered) {
            const group: Array<{ token: string; meaning: string }> = [firstArrow];
            let j = i + 1;
            while (j < lines.length) {
              const nextTrimmed = lines[j].trim();
              if (!nextTrimmed || /^\d+\.\s+/.test(nextTrimmed)) break;
              const parsed = parseArrowLine(nextTrimmed);
              if (!parsed) break;
              group.push(parsed);
              j += 1;
            }
            if (group.length >= 2) {
              rules.add('arrow_table');
              if (out.length > 0 && out[out.length - 1] !== '') out.push('');
              out.push('| Token | Meaning |');
              out.push('| :--- | :--- |');
              for (const row of group) {
                const tok = shouldBacktickArrowToken(row.token)
                  ? `\`${row.token.replace(/^`|`$/g, '')}\``
                  : row.token;
                out.push(`| ${tok} | ${row.meaning} |`);
              }
              out.push('');
              i = j;
              continue;
            }
          }
        }

        // Single numbered arrow item: `1. Clean -> problem is asking...`
        const numArrow = /^(\d+\.\s+)([^->→]+?)\s*(?:->|→)\s*(.+)$/.exec(trimmed);
        if (numArrow) {
          rules.add('numbered_arrow');
          out.push(`${numArrow[1]}**${numArrow[2].trim()}** — ${numArrow[3].trim()}`);
          i += 1;
          continue;
        }

        // Layer / Part / Section headings.
        if (/^(?:Layer|Part|Section)\s+\d+\s*:\s*\S+/i.test(trimmed)) {
          rules.add('heading');
          if (out.length > 0 && out[out.length - 1] !== '') out.push('');
          out.push(`## ${trimmed}`);
          out.push('');
          i += 1;
          continue;
        }

        // Subheadings: `A. Removing unnecessary spaces`
        if (/^(?:[A-Z]|[IVX]+)\.\s+\S+/.test(trimmed) && trimmed.length < 90) {
          rules.add('subheading');
          if (out.length > 0 && out[out.length - 1] !== '') out.push('');
          out.push(`### ${trimmed}`);
          out.push('');
          i += 1;
          continue;
        }

        // Method / keyword callout lines: `methods: Regex + .test(), .match()`
        const callout = /^(methods|tools|note|tip|warn):\s*(.+)$/i.exec(trimmed);
        if (callout) {
          rules.add('callout_list');
          const prefix = callout[1].charAt(0).toUpperCase() + callout[1].slice(1).toLowerCase();
          const body = backtickInlineTokens(callout[2]);
          out.push(`**${prefix}:** ${body}`);
          i += 1;
          continue;
        }

        // Standalone code line or contiguous code block.
        const example = /^(ex(?:ample)?:)\s*(.+)$/i.exec(trimmed);
        const snippet = example?.[2] ?? line;
        if (looksLikeCodeLine(snippet)) {
          if (example) out.push(example[1]);
          const codeLines = [snippet];
          let j = i + 1;
          while (j < lines.length && lines[j].trim() && looksLikeCodeLine(lines[j])) {
            codeLines.push(lines[j]);
            j += 1;
          }
          const codeBody = codeLines.join('\n').trim();
          const lang = inferLang(codeBody, languageHint);
          rules.add('code_block');
          if (out.length > 0 && out[out.length - 1] !== '') out.push('');
          out.push(`\`\`\`${lang}`);
          out.push(codeBody);
          out.push('```');
          out.push('');
          i = j;
          continue;
        }

        // Regular prose line with inline code wrapping.
        const withInline = backtickInlineTokens(trimmed);
        if (withInline !== trimmed) {
          rules.add('inline_code');
        }
        out.push(withInline);
        i += 1;
      }

      const markdown = out
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      let fallbackNote: string | undefined;
      if (config.engineMode === 'local_ollama') {
        if (!state.ollamaOnline) {
          fallbackNote = 'Ollama offline — using Local Instant';
        }
      }

      const detectedLanguage = languageHint ?? (rules.has('code_block') ? inferLang(markdown, null) : null);
      const changed = markdown !== trimmedOriginal;
      const durationMs = Math.max(1, Math.round(performance.now() - started));

      const response: ConvertBlockResponse = {
        blockId,
        markdown: changed ? markdown : rawText,
        detectedLanguage,
        suggestHeading: Boolean(initialState.suggestHeading && !changed &&
          config.engineMode === 'local_ollama' && state.ollamaOnline),
        rulesApplied: Array.from(rules),
        durationMs,
        changed,
      };
      if (fallbackNote) {
        response.fallbackNote = fallbackNote;
      }
      return response;
    };

    const buildWorkspaceTree = (rootPath: string): WorkspaceTree => {
      const normalizedRoot = rootPath.replace(/\/+$/, '');
      const prefix = `${normalizedRoot}/`;
      const files: WorkspaceFile[] = [];
      const sourceFiles: SourceFileEntry[] = [];

      const sortedPaths = Object.keys(state.files).sort();
      for (const fullPath of sortedPaths) {
        if (!fullPath.startsWith(prefix)) continue;
        const rel = fullPath.slice(prefix.length);
        if (rel.includes('/')) continue;
        const ext = extOf(rel);
        if (ext === 'md') {
          const linkedSourcePath = state.links[fullPath];
          files.push({
            id: fullPath,
            name: rel,
            path: fullPath,
            linkedSource: linkedSourcePath ? baseName(linkedSourcePath) : undefined,
            linkedSourcePath: linkedSourcePath || undefined,
            wordCount: countWords(state.files[fullPath]),
          });
        } else if (isSourceExt(ext)) {
          sourceFiles.push({
            name: rel,
            path: fullPath,
            extension: ext,
          });
        }
      }

      return {
        rootPath: normalizedRoot,
        folderName: baseName(normalizedRoot) || normalizedRoot,
        files,
        sourceFiles,
      };
    };

    const dispatchEvent = (event: string, payload: unknown): number => {
      const ids = listeners.get(event) ?? [];
      let count = 0;
      for (const id of [...ids]) {
        const entry = callbacks.get(id);
        if (!entry) continue;
        count += 1;
        if (entry.once) {
          callbacks.delete(id);
        }
        entry.fn({ event, id, payload });
      }
      return count;
    };

    const getDelay = (cmd: string): number => {
      if (typeof state.commandDelayMs === 'number') {
        return state.commandDelayMs;
      }
      return state.commandDelayMs[cmd] ?? 0;
    };

    const sleep = (ms: number): Promise<void> =>
      ms > 0 ? new Promise((resolve) => window.setTimeout(resolve, ms)) : Promise.resolve();

    const invoke = async (
      cmd: string,
      args?: Record<string, unknown>,
    ): Promise<unknown> => {
      calls.push({
        cmd,
        args: args ? JSON.parse(JSON.stringify(args)) as Record<string, unknown> : undefined,
        timestampMs: Date.now(),
      });

      const delay = getDelay(cmd);
      if (delay > 0) {
        await sleep(delay);
      }

      const injectedError = state.failCommands[cmd];
      if (injectedError) {
        if (typeof injectedError === 'object') {
          throw injectedError;
        }
        // Rust commands return Result<_, IpcError | String>, not a JS Error.
        if (cmd === 'write_file') throw injectedError;
        throw new Error(injectedError);
      }

      switch (cmd) {
        case 'convert_block': {
          const req = (args?.req ?? {}) as {
            blockId?: string;
            rawText?: string;
            languageHint?: string;
            config?: ConversionConfig;
          };
          return convertBlockDeterministic(
            req.rawText ?? '',
            req.config ?? state.config,
            req.languageHint ?? null,
            req.blockId ?? 'block-0',
          );
        }

        case 'convert_document': {
          const rawText = String(args?.rawText ?? '');
          const cfg = (args?.config as ConversionConfig | undefined) ?? state.config;
          const languageHint = (args?.languageHint as string | null | undefined) ?? null;
          return convertBlockDeterministic(rawText, cfg, languageHint, 'document');
        }

        case 'load_config':
          return { ...state.config };

        case 'save_config': {
          const cfg = args?.config as ConversionConfig | undefined;
          if (cfg) {
            state.config = { ...cfg };
            try {
              window.sessionStorage.setItem(
                CONFIG_STORAGE_KEY,
                JSON.stringify(state.config),
              );
            } catch {
              // Ignore storage access errors.
            }
          }
          return null;
        }

        case 'open_workspace_folder': {
          const path = String(args?.path ?? state.workspaceRoot);
          state.workspaceRoot = path.replace(/\/+$/, '');
          return buildWorkspaceTree(state.workspaceRoot);
        }

        case 'read_file': {
          const path = String(args?.path ?? '');
          if (!(path in state.files)) {
            throw {
              code: 'not_found',
              message: `File not found: ${path}`,
              path,
            } satisfies IpcError;
          }
          const content = state.files[path];
          return {
            path,
            content,
            wordCount: countWords(content),
            revision: revisionOf(content),
            lineEnding: detectLineEnding(content),
          };
        }

        case 'write_file': {
          const path = String(args?.path ?? '');
          const content = String(args?.content ?? '');
          const expectedRevision =
            args && 'expectedRevision' in args
              ? (args.expectedRevision as string | null)
              : undefined;

          if (expectedRevision !== undefined) {
            const exists = path in state.files;
            if (expectedRevision === null) {
              if (exists) {
                const diskContent = state.files[path];
                return {
                  status: 'conflict',
                  reason: 'modified',
                  diskRevision: revisionOf(diskContent),
                  diskContent,
                  diskLineEnding: detectLineEnding(diskContent),
                } satisfies WriteFileResult;
              }
            } else {
              if (!exists) {
                return {
                  status: 'conflict',
                  reason: 'deleted',
                  diskRevision: null,
                  diskContent: null,
                  diskLineEnding: null,
                } satisfies WriteFileResult;
              }
              const diskContent = state.files[path];
              const diskRevision = revisionOf(diskContent);
              if (diskRevision !== expectedRevision) {
                return {
                  status: 'conflict',
                  reason: 'modified',
                  diskRevision,
                  diskContent,
                  diskLineEnding: detectLineEnding(diskContent),
                } satisfies WriteFileResult;
              }
            }
          }

          state.files[path] = content;
          return {
            status: 'saved',
            revision: revisionOf(content),
            wordCount: countWords(content),
            lineEnding: detectLineEnding(content),
          } satisfies WriteFileResult;
        }

        case 'save_note_copy': {
          const originalPath = String(args?.originalPath ?? '');
          const content = String(args?.content ?? '');
          const parent = dirName(originalPath) || state.workspaceRoot;
          const origName = baseName(originalPath) || 'note.md';
          const stem = stemOf(origName);
          let candidateName = `${stem} (conflict copy).md`;
          let candidatePath = `${parent}/${candidateName}`;
          let counter = 2;
          while (candidatePath in state.files) {
            candidateName = `${stem} (conflict copy ${counter}).md`;
            candidatePath = `${parent}/${candidateName}`;
            counter += 1;
          }
          state.files[candidatePath] = content;
          return {
            id: candidatePath,
            name: candidateName,
            path: candidatePath,
            wordCount: countWords(content),
          } satisfies WorkspaceFile;
        }

        case 'watch_note_file': {
          state.watchingNote = String(args?.path ?? '') || null;
          return null;
        }

        case 'stop_watching_note': {
          state.watchingNote = null;
          return null;
        }

        case 'create_note': {
          const folderPath = String(args?.folderPath ?? state.workspaceRoot).replace(/\/+$/, '');
          const rawName = String(args?.name ?? 'untitled.md').trim();
          const name = rawName.endsWith('.md') ? rawName : `${rawName}.md`;
          const fullPath = `${folderPath}/${name}`;
          if (fullPath in state.files) {
            throw new Error(`Note already exists: ${name}`);
          }
          const initialContent = `# ${stemOf(name)}\n\n`;
          state.files[fullPath] = initialContent;
          const created: WorkspaceFile = {
            id: fullPath,
            name,
            path: fullPath,
            wordCount: countWords(initialContent),
          };
          return created;
        }

        case 'rename_or_delete_note': {
          const path = String(args?.path ?? '');
          const action = args?.action as 'rename' | 'delete';
          if (!(path in state.files)) {
            throw new Error(`Mock file not found: ${path}`);
          }
          if (action === 'delete') {
            delete state.files[path];
            delete state.links[path];
            return null;
          }
          const rawNewName = String(args?.newName ?? '').trim();
          const newName = rawNewName.endsWith('.md') ? rawNewName : `${rawNewName}.md`;
          const newPath = `${dirName(path)}/${newName}`;
          if (newPath !== path && newPath in state.files) {
            throw new Error(`Note already exists: ${newName}`);
          }
          const content = state.files[path];
          delete state.files[path];
          state.files[newPath] = content;
          if (path in state.links) {
            state.links[newPath] = state.links[path];
            delete state.links[path];
          }
          const renamed: WorkspaceFile = {
            id: newPath,
            name: newName,
            path: newPath,
            wordCount: countWords(content),
          };
          return renamed;
        }

        case 'record_history_snapshot': {
          const workspaceRoot = String(args?.workspaceRoot ?? state.workspaceRoot);
          const snapshot = args?.snapshot as HistorySnapshot;
          if (snapshot) {
            state.history.push({ workspaceRoot, snapshot });
          }
          return null;
        }

        case 'watch_source_file': {
          const sourcePath = String(args?.sourcePath ?? '');
          const targetMdPath = String(args?.targetMdPath ?? '');
          const cfg = (args?.config as ConversionConfig | undefined) ?? state.config;
          const sourceContent = state.files[sourcePath] ?? '';
          const converted = convertBlockDeterministic(
            sourceContent,
            cfg,
            extOf(sourcePath) || null,
            'watch-sync',
          );
          state.watching = { sourcePath, targetMdPath };
          if (targetMdPath) {
            state.links[targetMdPath] = sourcePath;
          }
          const payload: SourceFileUpdatedEvent = {
            sourcePath,
            targetMdPath,
            sourceContent,
            convertedMarkdown: converted.markdown,
            detectedLanguage: converted.detectedLanguage,
            durationMs: converted.durationMs,
            sourceRevision: revisionOf(sourceContent),
            sourceLineEnding: detectLineEnding(sourceContent),
          };
          return payload;
        }

        case 'stop_watching': {
          state.watching = null;
          return null;
        }

        case 'check_ollama_status':
          return state.ollamaOnline;

        case 'plugin:dialog|open':
          return state.pickedFolderPath;

        case 'plugin:event|listen': {
          const event = String(args?.event ?? '');
          const handlerId = Number(args?.handler ?? 0);
          if (!listeners.has(event)) {
            listeners.set(event, []);
          }
          listeners.get(event)!.push(handlerId);
          return handlerId;
        }

        case 'plugin:event|unlisten': {
          const event = String(args?.event ?? '');
          const eventId = Number(args?.eventId ?? 0);
          const list = listeners.get(event);
          if (list) {
            const idx = list.indexOf(eventId);
            if (idx >= 0) list.splice(idx, 1);
          }
          return null;
        }

        case 'plugin:window|minimize':
        case 'plugin:window|close':
        case 'plugin:window|destroy':
        case 'plugin:window|start_dragging':
        case 'plugin:window|start_resize_dragging':
          return null;

        case 'plugin:window|toggle_maximize': {
          state.isMaximized = !state.isMaximized;
          dispatchEvent('tauri://resize', {
            width: state.isMaximized ? 1920 : 1440,
            height: state.isMaximized ? 1080 : 900,
          });
          return state.isMaximized;
        }

        case 'plugin:window|is_maximized':
          return state.isMaximized;

        default:
          return null;
      }
    };

    window.__TAURI_INTERNALS__ = {
      invoke,
      transformCallback: (callback, once = false) => {
        const id = nextCallbackId++;
        if (callback) {
          callbacks.set(id, { fn: callback, once });
        }
        return id;
      },
      unregisterCallback: (id) => {
        callbacks.delete(id);
      },
      convertFileSrc: (filePath, protocol = 'asset') =>
        `${protocol}://localhost/${encodeURIComponent(filePath)}`,
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main', windowLabel: 'main' },
      },
    };

    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event, eventId) => {
        const list = listeners.get(event);
        if (list) {
          const idx = list.indexOf(eventId);
          if (idx >= 0) list.splice(idx, 1);
        }
        callbacks.delete(eventId);
      },
    };

    window.__DRIFTMD_TAURI_MOCK__ = {
      getCalls: (command?: string) =>
        command ? calls.filter((c) => c.cmd === command) : [...calls],
      clearCalls: () => {
        calls.length = 0;
      },
      emitEvent: dispatchEvent,
      getFiles: () => ({ ...state.files }),
      getHistory: () => [...state.history],
      setOllamaOnline: (online: boolean) => {
        state.ollamaOnline = online;
      },
      setFailCommand: (cmd: string, error: string | IpcError | null) => {
        if (error === null) {
          delete state.failCommands[cmd];
        } else {
          state.failCommands[cmd] = error;
        }
      },
      writeExternalFile: (filePath: string, content: string, emitWatcher = true) => {
        const fullPath = resolveMockPath(filePath);
        state.files[fullPath] = content;
        const rev = revisionOf(content);
        if (emitWatcher && state.watchingNote && state.watchingNote.toLowerCase() === fullPath.toLowerCase()) {
          const ev: NoteFileChangedEvent = {
            path: fullPath,
            exists: true,
            revision: rev,
            content,
            wordCount: countWords(content),
            lineEnding: detectLineEnding(content),
          };
          dispatchEvent('note-file-changed', ev);
        }
        return rev;
      },
      deleteExternalFile: (filePath: string, emitWatcher = true) => {
        const fullPath = resolveMockPath(filePath);
        delete state.files[fullPath];
        if (emitWatcher && state.watchingNote && state.watchingNote.toLowerCase() === fullPath.toLowerCase()) {
          const ev: NoteFileChangedEvent = {
            path: fullPath,
            exists: false,
            revision: null,
            content: null,
            wordCount: 0,
            lineEnding: null,
          };
          dispatchEvent('note-file-changed', ev);
        }
      },
      renameReplaceExternalFile: (filePath: string, content: string, emitWatcher = true) => {
        const fullPath = resolveMockPath(filePath);
        delete state.files[fullPath];
        state.files[fullPath] = content;
        const rev = revisionOf(content);
        if (emitWatcher && state.watchingNote && state.watchingNote.toLowerCase() === fullPath.toLowerCase()) {
          const ev: NoteFileChangedEvent = {
            path: fullPath,
            exists: true,
            revision: rev,
            content,
            wordCount: countWords(content),
            lineEnding: detectLineEnding(content),
          };
          dispatchEvent('note-file-changed', ev);
        }
        return rev;
      },
    };
  }, seed);
}

/**
 * Returns recorded IPC calls captured by the mock runtime (optionally filtered by command name).
 */
export async function getTauriCalls(
  page: Page,
  command?: string,
): Promise<RecordedTauriCall[]> {
  return page.evaluate((cmd) => {
    const bridge = window.__DRIFTMD_TAURI_MOCK__;
    if (!bridge) {
      throw new Error('Tauri mock bridge is not installed. Call installTauriMock(page) before navigation.');
    }
    return bridge.getCalls(cmd);
  }, command);
}

/**
 * Clears all recorded IPC calls from the mock runtime.
 */
export async function clearTauriCalls(page: Page): Promise<void> {
  await page.evaluate(() => {
    const bridge = window.__DRIFTMD_TAURI_MOCK__;
    if (!bridge) {
      throw new Error('Tauri mock bridge is not installed. Call installTauriMock(page) before navigation.');
    }
    bridge.clearCalls();
  });
}

/**
 * Emits a live `source-file-updated` event to all registered Tauri event listeners.
 * Returns the number of listeners notified.
 */
export async function emitSourceFileUpdated(
  page: Page,
  payload: Omit<SourceFileUpdatedEvent, 'sourceRevision' | 'sourceLineEnding'> &
    Partial<Pick<SourceFileUpdatedEvent, 'sourceRevision' | 'sourceLineEnding'>>,
): Promise<number> {
  return page.evaluate((eventPayload) => {
    const bridge = window.__DRIFTMD_TAURI_MOCK__;
    if (!bridge) {
      throw new Error('Tauri mock bridge is not installed. Call installTauriMock(page) before navigation.');
    }
    const normalized: SourceFileUpdatedEvent = {
      sourceRevision: 'sha256:mock-emitted-source-revision',
      sourceLineEnding: eventPayload.sourceContent.includes('\r\n') ? 'crlf' : 'lf',
      ...eventPayload,
    };
    return bridge.emitEvent('source-file-updated', normalized);
  }, payload);
}

/**
 * Simulates an external editor modifying a file on disk (optionally emitting `note-file-changed`).
 */
export async function writeExternalMockFile(
  page: Page,
  filePath: string,
  content: string,
  emitWatcher = true,
): Promise<string> {
  return page.evaluate(
    ({ p, c, emit }) => {
      const bridge = window.__DRIFTMD_TAURI_MOCK__;
      if (!bridge) throw new Error('Tauri mock bridge is not installed.');
      return bridge.writeExternalFile(p, c, emit);
    },
    { p: filePath, c: content, emit: emitWatcher },
  );
}

/**
 * Simulates an external process deleting a file on disk (optionally emitting `note-file-changed`).
 */
export async function deleteExternalMockFile(
  page: Page,
  filePath: string,
  emitWatcher = true,
): Promise<void> {
  await page.evaluate(
    ({ p, emit }) => {
      const bridge = window.__DRIFTMD_TAURI_MOCK__;
      if (!bridge) throw new Error('Tauri mock bridge is not installed.');
      bridge.deleteExternalFile(p, emit);
    },
    { p: filePath, emit: emitWatcher },
  );
}

/**
 * Simulates an external editor atomically replacing a file via temp-file + rename.
 */
export async function renameReplaceExternalMockFile(
  page: Page,
  filePath: string,
  content: string,
  emitWatcher = true,
): Promise<string> {
  return page.evaluate(
    ({ p, c, emit }) => {
      const bridge = window.__DRIFTMD_TAURI_MOCK__;
      if (!bridge) throw new Error('Tauri mock bridge is not installed.');
      return bridge.renameReplaceExternalFile(p, c, emit);
    },
    { p: filePath, c: content, emit: emitWatcher },
  );
}

/**
 * Returns a snapshot of the mock virtual filesystem (`path -> content`).
 */
export async function getMockFiles(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const bridge = window.__DRIFTMD_TAURI_MOCK__;
    if (!bridge) {
      throw new Error('Tauri mock bridge is not installed. Call installTauriMock(page) before navigation.');
    }
    return bridge.getFiles();
  });
}
