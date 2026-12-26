import { describe, expect, it } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { canPromoteTitle, estimateClickOffset, sanitizeUrl } from '../markdownWidgets';

interface MinimalNode {
  type: string;
  lang?: string | null;
  value?: string;
  children?: MinimalNode[];
}

describe('sanitizeUrl', () => {
  it('allows https, http, mailto, relative paths, and #anchors', () => {
    expect(sanitizeUrl('https://example.com/docs')).toBe('https://example.com/docs');
    expect(sanitizeUrl('http://localhost:11434')).toBe('http://localhost:11434');
    expect(sanitizeUrl('mailto:user@example.com')).toBe('mailto:user@example.com');
    expect(sanitizeUrl('/notes/intro.md')).toBe('/notes/intro.md');
    expect(sanitizeUrl('./sibling.md')).toBe('./sibling.md');
    expect(sanitizeUrl('../parent.md')).toBe('../parent.md');
    expect(sanitizeUrl('#section-heading')).toBe('#section-heading');
    expect(sanitizeUrl('?tab=flow')).toBe('?tab=flow');
    expect(sanitizeUrl('notes/guide.md')).toBe('notes/guide.md');
  });

  it('blocks javascript, vbscript, data, and control-character-obfuscated schemes', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeUrl('JaVaScRiPt:alert(1)')).toBeNull();
    expect(sanitizeUrl('  java\tscript:alert(1)')).toBeNull();
    expect(sanitizeUrl('java\nscript:alert(1)')).toBeNull();
    expect(sanitizeUrl('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeUrl('')).toBeNull();
    expect(sanitizeUrl('   ')).toBeNull();
    expect(sanitizeUrl(null)).toBeNull();
  });
});

describe('estimateClickOffset', () => {
  it('returns 0 for single-line blocks', () => {
    expect(estimateClickOffset('# Single Heading', 0.8)).toBe(0);
  });

  it('maps vertical ratio and explicit line index to the start of the clicked line', () => {
    const md = ['line zero', 'line one', 'line two', 'line three'].join('\n');
    expect(estimateClickOffset(md, 0)).toBe(0);
    expect(estimateClickOffset(md, 0.3)).toBe('line zero\n'.length);
    expect(estimateClickOffset(md, 0.6)).toBe('line zero\nline one\n'.length);
    expect(estimateClickOffset(md, 0.99)).toBe('line zero\nline one\nline two\n'.length);
    expect(estimateClickOffset(md, 0, 2)).toBe('line zero\nline one\n'.length);
    // Clamps out-of-range explicit line indices safely
    expect(estimateClickOffset(md, 0, -3)).toBe(0);
    expect(estimateClickOffset(md, 0, 99)).toBe('line zero\nline one\nline two\n'.length);
  });
});

describe('remark fence parsing for code cards', () => {
  const parser = unified().use(remarkParse).use(remarkGfm);

  it('parses ~~~ tilde fences and 4-backtick nested fences as code nodes', () => {
    const md = [
      '~~~py',
      'print("tilde")',
      '~~~',
      '',
      '````md',
      '```js',
      'const nested = true;',
      '```',
      '````',
    ].join('\n');

    const tree = parser.parse(md) as unknown as MinimalNode;
    const codeNodes = (tree.children ?? []).filter((n) => n.type === 'code');
    expect(codeNodes).toHaveLength(2);
    expect(codeNodes[0].lang).toBe('py');
    expect(codeNodes[0].value).toBe('print("tilde")');
    expect(codeNodes[1].lang).toBe('md');
    expect(codeNodes[1].value).toContain('```js\nconst nested = true;\n```');
  });
});

describe('canPromoteTitle', () => {
  it('only promotes top-level standalone paragraphs', () => {
    const title = 'Release notes';
    for (const doc of [
      '~~~js\n\nRelease notes\n\n~~~',
      '---\n\nRelease notes\n\n---',
      'First line\nRelease notes',
      'Release notes\n---',
      'Intro.\n\n---\nkeywords:\n-\n\nRelease notes\n\n...',
      'Intro.\n\n---\n# metadata\n\n# labels\nkeywords:\n-\n\nRelease notes\n\n...',
      '    Release notes',
      '> Release notes',
    ]) {
      expect(canPromoteTitle(doc, doc.indexOf(title), title)).toBe(false);
    }
    const doc = '---\ntitle: test\n---\n\nIntro.\n\n---\nBody text\n\nRelease notes\n\nMore here.';
    expect(canPromoteTitle(doc, doc.indexOf(title), title)).toBe(true);
    const list = 'Intro.\n\n---\n- Status: ready\n- Next step\n\nRelease notes';
    expect(canPromoteTitle(list, list.indexOf(title), title)).toBe(true);
  });
});
