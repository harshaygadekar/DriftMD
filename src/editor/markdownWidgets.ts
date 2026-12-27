import { type EditorView, WidgetType } from '@codemirror/view';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { ThemeMode } from '../theme/driftTheme';
import {
  getCachedHighlightedHtml,
  highlightCodeToHtml,
} from './shikiHighlighter';

interface MdastNode {
  type: string;
  position?: { start: { line: number; offset: number }; end: { offset: number } };
  value?: string;
  depth?: number;
  lang?: string | null;
  url?: string;
  ordered?: boolean;
  start?: number | null;
  checked?: boolean | null;
  align?: Array<'left' | 'right' | 'center' | null> | null;
  children?: MdastNode[];
}

const ALLOWED_SCHEMES = new Set(['http', 'https', 'mailto']);

/**
 * Sanitizes Markdown link URLs, allowing http:, https:, mailto:, relative paths
 * (/, ./, ../, #, ?), and schemeless relative URLs while blocking executable schemes
 * such as javascript:, vbscript:, or data:.
 */
export function sanitizeUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Strip ASCII control characters and whitespace to block obfuscated schemes (e.g. "java\tscript:").
  const normalized = trimmed.replace(/[\u0000-\u0020\u007f]+/g, '');
  if (
    normalized.startsWith('#') ||
    normalized.startsWith('/') ||
    normalized.startsWith('./') ||
    normalized.startsWith('../') ||
    normalized.startsWith('?')
  ) {
    return trimmed;
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(normalized);
  if (schemeMatch) {
    return ALLOWED_SCHEMES.has(schemeMatch[1].toLowerCase()) ? trimmed : null;
  }

  return trimmed;
}

const markdownParser = unified().use(remarkParse).use(remarkGfm);

export function canPromoteTitle(doc: string, from: number, title: string): boolean {
  // The block may sit inside a larger structure invisible to the block converter.
  const preceding = doc.slice(0, from).split('\n');
  let metadata = '';
  for (const [i, line] of preceding.entries()) {
    const marker = line.trimEnd();
    if (metadata) {
      if (marker === metadata || (metadata === '---' && marker === '...')) metadata = '';
    } else if (i === 0 && (marker === '---' || marker === '+++')) {
      metadata = marker;
    } else if (marker === '---' && !preceding[i - 1]?.trim()) {
      let next = i + 1;
      while (next < preceding.length && /^\s*(?:#|$)/.test(preceding[next])) next++;
      if (/^(?!-\s)[^:#]+:(?:\s|$)/.test(preceding[next] ?? '')) metadata = marker;
    }
  }
  if (metadata) return false;
  const before = markdownParser.parse(doc).children;
  const index = before.findIndex(node => node.position?.start.offset === from);
  const block = before[index];
  if (block?.type !== 'paragraph' || block.position?.end.offset !== from + title.length ||
      doc.slice(from, from + title.length) !== title) return false;
  const after = markdownParser.parse(doc.slice(0, from) + '## ' + doc.slice(from)).children;
  const promoted = after[index];
  return promoted?.type === 'heading' && promoted.depth === 2 &&
    after.length === before.length && after.every((node, i) =>
      i === index || node.type === before[i].type);
}

function headingText(node: MdastNode): string {
  return node.value ?? node.children?.map(headingText).join('') ?? '';
}

export function documentOutline(markdown: string) {
  const entries: { level: number; line: number; title: string }[] = [];
  function visit(node: MdastNode) {
    if (node.type === 'heading' && node.position) {
      entries.push({ level: node.depth ?? 1, line: node.position.start.line, title: headingText(node) || 'Untitled' });
    } else {
      node.children?.forEach(visit);
    }
  }
  visit(markdownParser.parse(markdown) as unknown as MdastNode);
  return entries;
}

const COPY_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';

const CHECK_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

function renderInlineChildren(parent: HTMLElement, children: MdastNode[] = []): void {
  for (const child of children) {
    switch (child.type) {
      case 'text':
        parent.appendChild(document.createTextNode(child.value ?? ''));
        break;
      case 'inlineCode': {
        const code = document.createElement('code');
        code.className = 'drift-inline-code';
        code.textContent = child.value ?? '';
        parent.appendChild(code);
        break;
      }
      case 'strong': {
        const strong = document.createElement('strong');
        renderInlineChildren(strong, child.children);
        parent.appendChild(strong);
        break;
      }
      case 'emphasis': {
        const em = document.createElement('em');
        renderInlineChildren(em, child.children);
        parent.appendChild(em);
        break;
      }
      case 'delete': {
        const del = document.createElement('del');
        renderInlineChildren(del, child.children);
        parent.appendChild(del);
        break;
      }
      case 'link': {
        const safeUrl = sanitizeUrl(child.url);
        if (!safeUrl) {
          const span = document.createElement('span');
          span.className = 'drift-md-link-blocked';
          renderInlineChildren(span, child.children);
          parent.appendChild(span);
          break;
        }
        const a = document.createElement('a');
        a.href = safeUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'drift-md-link';
        renderInlineChildren(a, child.children);
        parent.appendChild(a);
        break;
      }
      case 'break':
        parent.appendChild(document.createElement('br'));
        break;
      default:
        if (child.value) {
          parent.appendChild(document.createTextNode(child.value));
        } else if (child.children) {
          renderInlineChildren(parent, child.children);
        }
        break;
    }
  }
}

function createCodeCard(
  codeText: string,
  lang: string | null | undefined,
  themeMode: ThemeMode,
): HTMLElement {
  const card = document.createElement('section');
  card.className = 'drift-code-card';
  card.setAttribute('aria-label', `${lang || 'code'} code block`);

  const header = document.createElement('div');
  header.className = 'drift-code-card-header';

  const langSpan = document.createElement('span');
  langSpan.textContent = (lang ?? 'text').toLowerCase();
  header.appendChild(langSpan);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'drift-code-copy-btn';
  copyBtn.setAttribute('aria-label', 'Copy code');
  copyBtn.innerHTML = COPY_ICON_SVG;

  let resetTimer: number | null = null;
  copyBtn.addEventListener('mousedown', (e) => {
    e.stopPropagation();
  });
  copyBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(codeText).catch(() => {});
    }
    copyBtn.setAttribute('data-copied', 'true');
    copyBtn.setAttribute('aria-label', 'Copied code');
    copyBtn.innerHTML = `${CHECK_ICON_SVG}<span>Copied</span>`;
    if (resetTimer !== null) window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      copyBtn.removeAttribute('data-copied');
      copyBtn.setAttribute('aria-label', 'Copy code');
      copyBtn.innerHTML = COPY_ICON_SVG;
      resetTimer = null;
    }, 1500);
  });

  header.appendChild(copyBtn);
  card.appendChild(header);

  const codeMount = document.createElement('div');
  codeMount.className = 'drift-shiki-mount';

  const cachedHtml = getCachedHighlightedHtml(codeText, lang ?? undefined, themeMode);
  if (cachedHtml) {
    codeMount.innerHTML = cachedHtml;
  } else {
    const pre = document.createElement('pre');
    const codeEl = document.createElement('code');
    codeEl.textContent = codeText;
    pre.appendChild(codeEl);
    codeMount.appendChild(pre);

    void highlightCodeToHtml(codeText, lang ?? undefined, themeMode).then((html) => {
      if (html && codeMount.isConnected) {
        codeMount.innerHTML = html;
      }
    });
  }

  card.appendChild(codeMount);
  return card;
}

function createTableElement(node: MdastNode): HTMLElement {
  const wrap = document.createElement('section');
  wrap.className = 'drift-table-wrap';

  const table = document.createElement('table');
  const rows = node.children ?? [];
  const alignments = node.align ?? [];
  if (rows.length > 0) {
    const thead = document.createElement('thead');
    const headerTr = document.createElement('tr');
    const headerCells = rows[0].children ?? [];
    for (let c = 0; c < headerCells.length; c++) {
      const th = document.createElement('th');
      const align = alignments[c];
      if (align) {
        th.style.textAlign = align;
      }
      renderInlineChildren(th, headerCells[c].children);
      headerTr.appendChild(th);
    }
    thead.appendChild(headerTr);
    table.appendChild(thead);
  }

  if (rows.length > 1) {
    const tbody = document.createElement('tbody');
    for (let r = 1; r < rows.length; r++) {
      const tr = document.createElement('tr');
      const cells = rows[r].children ?? [];
      for (let c = 0; c < cells.length; c++) {
        const td = document.createElement('td');
        const align = alignments[c];
        if (align) {
          td.style.textAlign = align;
        }
        renderInlineChildren(td, cells[c].children);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
  }

  wrap.appendChild(table);
  return wrap;
}

function renderBlockNode(node: MdastNode, themeMode: ThemeMode): HTMLElement | null {
  switch (node.type) {
    case 'heading': {
      const depth = Math.min(6, Math.max(1, node.depth ?? 2));
      const el = document.createElement(`h${depth}`);
      if (node.position) el.dataset.headingLine = String(node.position.start.line);
      renderInlineChildren(el, node.children);
      return el;
    }
    case 'paragraph': {
      const p = document.createElement('p');
      renderInlineChildren(p, node.children);
      return p;
    }
    case 'code':
      return createCodeCard(node.value ?? '', node.lang, themeMode);
    case 'table':
      return createTableElement(node);
    case 'list': {
      const list = document.createElement(node.ordered ? 'ol' : 'ul');
      if (node.ordered && node.start && node.start !== 1) {
        list.setAttribute('start', String(node.start));
      }
      for (const item of node.children ?? []) {
        const li = document.createElement('li');
        const isTaskItem = item.checked === true || item.checked === false;
        let contentTarget: HTMLElement = li;
        if (isTaskItem) {
          li.className = 'drift-task-item';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.disabled = true;
          checkbox.checked = item.checked === true;
          li.appendChild(checkbox);
          const labelSpan = document.createElement('span');
          labelSpan.className = 'drift-task-label';
          li.appendChild(labelSpan);
          contentTarget = labelSpan;
        }
        const children = item.children ?? [];
        const wrapParagraphs =
          children.length > 1 && children.some((c) => c.type === 'paragraph');
        for (const child of children) {
          if (child.type === 'paragraph' && !wrapParagraphs) {
            renderInlineChildren(contentTarget, child.children);
          } else {
            const sub = renderBlockNode(child, themeMode);
            if (sub) contentTarget.appendChild(sub);
          }
        }
        list.appendChild(li);
      }
      return list;
    }
    case 'blockquote': {
      const bq = document.createElement('blockquote');
      bq.className = 'drift-blockquote';
      for (const child of node.children ?? []) {
        const rendered = renderBlockNode(child, themeMode);
        if (rendered) bq.appendChild(rendered);
      }
      return bq;
    }
    case 'thematicBreak':
      return document.createElement('hr');
    default:
      return null;
  }
}

// Before auto-format fences a pasted script, Markdown consumes escapes such as
// \. in bare regex assignments. Keep those lines literal, not ordinary prose.
function preserveRegexLiterals(node: MdastNode, markdown: string) {
  if (node.type === 'table') return;
  if (node.type === 'text' && node.value?.includes('=') && node.position) {
    const original = markdown.slice(node.position.start.offset, node.position.end.offset);
    if (!original.includes('\\')) return;
    const lines = original.split(/\r?\n/);
    node.value = node.value.split('\n').map((line, i) => {
      const raw = lines[i]?.trimStart();
      return raw && /^(?:(?:const|let|var)\s+)?[\w$]+\s*=\s*\/.+\/[dgimsuvy]*;?\s*$/.test(raw)
        ? raw : line;
    }).join('\n');
  } else {
    node.children?.forEach((child) => preserveRegexLiterals(child, markdown));
  }
}

/**
 * Renders Markdown text into a clean editorial DOM tree bound to DriftMD's CSS tokens
 * and Shiki syntax highlighting. Shared by inline Flow widgets and Split live preview.
 */
export function renderMarkdownToDom(
  markdown: string,
  themeMode: ThemeMode,
): HTMLElement {
  const article = document.createElement('article');
  article.className = 'drift-prose drift-settled-article';

  const tree = markdownParser.parse(markdown) as unknown as MdastNode;
  if (markdown.includes('\\')) preserveRegexLiterals(tree, markdown);
  for (const child of tree.children ?? []) {
    const el = renderBlockNode(child, themeMode);
    if (el) article.appendChild(el);
  }

  return article;
}

export interface SettledBlockWidgetOptions {
  markdown: string;
  themeMode: ThemeMode;
  justSettled: boolean;
  onUnfold: (pos: number, clickX?: number) => void;
}

/**
 * Estimates a character offset inside `markdown` from a vertical click ratio (0..1)
 * or explicit line index so unfolding a multi-line settled block places the cursor
 * near the clicked line instead of always jumping to line 1.
 */
export function estimateClickOffset(
  markdown: string,
  ratio: number,
  explicitLineIndex?: number,
): number {
  const lines = markdown.split('\n');
  if (lines.length <= 1) return 0;

  const clampedRatio = Math.max(0, Math.min(1, ratio));
  const targetIdx =
    explicitLineIndex !== undefined
      ? Math.max(0, Math.min(lines.length - 1, explicitLineIndex))
      : Math.min(lines.length - 1, Math.floor(clampedRatio * lines.length));

  let offset = 0;
  for (let i = 0; i < targetIdx; i++) {
    offset += lines[i].length + 1;
  }
  return offset;
}

export class SettledBlockWidget extends WidgetType {
  private readonly markdown: string;
  private readonly themeMode: ThemeMode;
  private readonly justSettled: boolean;
  private readonly onUnfold: (pos: number, clickX?: number) => void;

  constructor(opts: SettledBlockWidgetOptions) {
    super();
    this.markdown = opts.markdown;
    this.themeMode = opts.themeMode;
    this.justSettled = opts.justSettled;
    this.onUnfold = opts.onUnfold;
  }

  override eq(other: WidgetType): boolean {
    if (!(other instanceof SettledBlockWidget)) return false;
    return (
      other.markdown === this.markdown &&
      other.themeMode === this.themeMode &&
      other.justSettled === this.justSettled
    );
  }

  private resolveClickOffset(content: HTMLElement, e: MouseEvent): number {
    const target = e.target as HTMLElement | null;
    const codeLine = target?.closest('.drift-code-card pre .line');
    if (codeLine) {
      const pre = codeLine.closest('pre');
      if (pre) {
        const allLines = Array.from(pre.querySelectorAll('.line'));
        const idx = allLines.indexOf(codeLine);
        if (idx >= 0) {
          // Skip the opening fence line (``` / ~~~) so line 0 of code maps to line 1 of block.
          const rawLines = this.markdown.split('\n');
          const fenceStart = rawLines.findIndex((l) => /^ {0,3}(`{3,}|~{3,})/.test(l));
          const targetLine = fenceStart >= 0 ? fenceStart + 1 + idx : idx;
          return estimateClickOffset(this.markdown, 0, targetLine);
        }
      }
    }

    const rect = content.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    const ratio = (e.clientY - rect.top) / rect.height;
    return estimateClickOffset(this.markdown, ratio);
  }

  override toDOM(view: EditorView): HTMLElement {
    // Resolve the current position at click time so edits above can reuse this widget.
    const wrapper = document.createElement('section');
    wrapper.className = this.justSettled
      ? 'drift-settled-block drift-settle-wash'
      : 'drift-settled-block';
    wrapper.setAttribute('data-settled-block', 'true');

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'drift-edit-raw-pill';
    editBtn.textContent = 'Edit Raw';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    editBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onUnfold(view.posAtDOM(wrapper));
    });
    wrapper.appendChild(editBtn);

    const content = renderMarkdownToDom(this.markdown, this.themeMode);
    if (content.firstElementChild?.classList.contains('drift-code-card')) {
      wrapper.setAttribute('data-has-code-card', 'true');
    }
    wrapper.appendChild(content);

    wrapper.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.drift-code-copy-btn, .drift-edit-raw-pill, a')) {
        return;
      }
      e.preventDefault();
      this.onUnfold(
        view.posAtDOM(wrapper) + this.resolveClickOffset(content, e),
        e.clientX,
      );
    });

    return wrapper;
  }

  override ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    if (target?.closest('.drift-code-copy-btn, .drift-edit-raw-pill, a')) {
      return true;
    }
    return false;
  }
}
