import {
  createHighlighter,
  createJavaScriptRegexEngine,
  type BundledLanguage,
  type Highlighter,
  type ThemeRegistration,
} from 'shiki';
import type { ThemeMode } from '../theme/driftTheme';

const DARK_STONE_SHIKI_THEME: ThemeRegistration = {
  name: 'drift-dark-stone',
  type: 'dark',
  colors: {
    'editor.background': 'transparent',
    'editor.foreground': '#ECEAE4',
  },
  tokenColors: [
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: '#6E6B64', fontStyle: 'italic' },
    },
    {
      scope: [
        'keyword',
        'storage.type',
        'storage.modifier',
        'keyword.control',
        'keyword.operator.new',
        'keyword.operator.expression',
      ],
      settings: { foreground: '#B898C9' },
    },
    {
      scope: [
        'entity.name.function',
        'support.function',
        'meta.function-call',
        'variable.function',
      ],
      settings: { foreground: '#7FB3A8' },
    },
    {
      scope: ['string', 'string.quoted', 'string.template'],
      settings: { foreground: '#C8A878' },
    },
    {
      scope: [
        'string.regexp',
        'constant.character.escape',
        'constant.other.character-class.regexp',
        'keyword.operator.quantifier.regexp',
      ],
      settings: { foreground: '#D48A78' },
    },
    {
      scope: ['constant.numeric', 'constant.language', 'constant.other'],
      settings: { foreground: '#A9B88C' },
    },
    {
      scope: ['punctuation', 'keyword.operator', 'meta.brace'],
      settings: { foreground: '#9E9B93' },
    },
    {
      scope: ['entity.name.tag', 'entity.name.type', 'support.class'],
      settings: { foreground: '#7FB3A8' },
    },
    {
      scope: ['entity.other.attribute-name', 'variable.parameter'],
      settings: { foreground: '#ECEAE4' },
    },
  ],
};

const WARM_PAPER_SHIKI_THEME: ThemeRegistration = {
  name: 'drift-warm-paper',
  type: 'light',
  colors: {
    'editor.background': 'transparent',
    'editor.foreground': '#1F1E1B',
  },
  tokenColors: [
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: '#8A867C', fontStyle: 'italic' },
    },
    {
      scope: [
        'keyword',
        'storage.type',
        'storage.modifier',
        'keyword.control',
        'keyword.operator.new',
        'keyword.operator.expression',
      ],
      settings: { foreground: '#7D4E96' },
    },
    {
      scope: [
        'entity.name.function',
        'support.function',
        'meta.function-call',
        'variable.function',
      ],
      settings: { foreground: '#2F6F65' },
    },
    {
      scope: ['string', 'string.quoted', 'string.template'],
      settings: { foreground: '#8E672D' },
    },
    {
      scope: [
        'string.regexp',
        'constant.character.escape',
        'constant.other.character-class.regexp',
        'keyword.operator.quantifier.regexp',
      ],
      settings: { foreground: '#A64E3B' },
    },
    {
      scope: ['constant.numeric', 'constant.language', 'constant.other'],
      settings: { foreground: '#556B38' },
    },
    {
      scope: ['punctuation', 'keyword.operator', 'meta.brace'],
      settings: { foreground: '#6E6A62' },
    },
    {
      scope: ['entity.name.tag', 'entity.name.type', 'support.class'],
      settings: { foreground: '#2F6F65' },
    },
    {
      scope: ['entity.other.attribute-name', 'variable.parameter'],
      settings: { foreground: '#1F1E1B' },
    },
  ],
};

const LANG_ALIASES: Record<string, BundledLanguage> = {
  js: 'javascript',
  jsx: 'jsx',
  javascript: 'javascript',
  ts: 'typescript',
  tsx: 'tsx',
  typescript: 'typescript',
  py: 'python',
  python: 'python',
  sql: 'sql',
  html: 'html',
  css: 'css',
  sh: 'bash',
  shell: 'bash',
  bash: 'bash',
  zsh: 'bash',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  rs: 'rust',
  rust: 'rust',
};

const MAX_CACHE_ENTRIES = 500;
const highlightCache = new Map<string, string>();
const loadedLanguages = new Set<string>();
const pendingLanguages = new Map<string, Promise<void>>();
let highlighterPromise: Promise<Highlighter> | null = null;

export function normalizeLanguageTag(raw?: string | null): BundledLanguage | 'text' {
  if (!raw) return 'text';
  const cleaned = raw.trim().toLowerCase();
  return LANG_ALIASES[cleaned] ?? 'text';
}

function hashCode(input: string): string {
  // Fast FNV-1a 32-bit hash for memoizing code block highlights
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function cacheKey(code: string, lang: string, themeMode: ThemeMode): string {
  return `${themeMode}:${lang}:${code.length}:${hashCode(code)}`;
}

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighter({
      themes: [DARK_STONE_SHIKI_THEME, WARM_PAPER_SHIKI_THEME],
      langs: ['javascript'],
      engine: createJavaScriptRegexEngine(),
    }).then((hl) => {
      loadedLanguages.add('javascript');
      return hl;
    });
  }
  return highlighterPromise;
}

async function ensureLanguageLoaded(
  hl: Highlighter,
  lang: BundledLanguage,
): Promise<void> {
  if (loadedLanguages.has(lang)) return;
  let pending = pendingLanguages.get(lang);
  if (!pending) {
    pending = hl
      .loadLanguage(lang)
      .then(() => {
        loadedLanguages.add(lang);
      })
      .finally(() => {
        pendingLanguages.delete(lang);
      });
    pendingLanguages.set(lang, pending);
  }
  await pending;
}

export function getCachedHighlightedHtml(
  code: string,
  rawLang: string | undefined,
  themeMode: ThemeMode,
): string | null {
  const lang = normalizeLanguageTag(rawLang);
  return highlightCache.get(cacheKey(code, lang, themeMode)) ?? null;
}

export async function highlightCodeToHtml(
  code: string,
  rawLang: string | undefined,
  themeMode: ThemeMode,
): Promise<string | null> {
  const lang = normalizeLanguageTag(rawLang);
  const key = cacheKey(code, lang, themeMode);
  const cached = highlightCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  try {
    const hl = await getHighlighter();
    if (lang !== 'text') {
      await ensureLanguageLoaded(hl, lang);
    }
    const themeName =
      themeMode === 'dark' ? 'drift-dark-stone' : 'drift-warm-paper';
    const html = hl.codeToHtml(code, {
      lang: lang === 'text' ? 'text' : lang,
      theme: themeName,
    });

    if (highlightCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = highlightCache.keys().next().value;
      if (oldestKey !== undefined) {
        highlightCache.delete(oldestKey);
      }
    }
    highlightCache.set(key, html);
    return html;
  } catch {
    return null;
  }
}
