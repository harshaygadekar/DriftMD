import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { createDriftExtensions, resolveDirtyBlockSpans } from '../driftExtension';

function runKeyBinding(
  mode: 'flow' | 'raw',
  doc: string,
  pos: number,
  key: 'Enter' | 'Shift-Enter',
): { text: string; head: number; handled: boolean } {
  let state = EditorState.create({
    doc,
    selection: { anchor: pos },
    extensions: createDriftExtensions({
      mode,
      initialTheme: 'dark',
      onDocChange: () => {},
      getView: () => null,
    }),
  });

  const facets = state.facet(keymap);
  const candidates: Array<(target: { state: EditorState; dispatch: (tr: ReturnType<EditorState['update']>) => void }) => boolean> = [];

  for (const bindings of facets) {
    for (const binding of bindings) {
      if (key === 'Enter' && binding.key === 'Enter' && binding.run) {
        candidates.push(binding.run as never);
      } else if (key === 'Shift-Enter') {
        if (binding.key === 'Shift-Enter' && binding.run) {
          candidates.push(binding.run as never);
        } else if (binding.key === 'Enter' && binding.shift) {
          candidates.push(binding.shift as never);
        }
      }
    }
  }

  let handled = false;
  for (const cmd of candidates) {
    if (
      cmd({
        state,
        dispatch: (tr) => {
          state = tr.state;
        },
      })
    ) {
      handled = true;
      break;
    }
  }

  return {
    text: state.doc.toString(),
    head: state.selection.main.head,
    handled,
  };
}

describe('resolveDirtyBlockSpans', () => {
  const sampleDoc = [
    '# Title',
    '',
    '2. validate -> check user input before saving',
    'methods: Regex + .test(), .match(), .trim()',
    '',
    '3. validating user input',
    'why /* email  = console.log(h+h) */',
    '',
    '4.',
  ].join('\n');

  it('coalesces contiguous dirty blocks (separated only by blank lines) into one span', () => {
    const b2Start = sampleDoc.indexOf('2. validate');
    const b3Start = sampleDoc.indexOf('3. validating');
    const b4Start = sampleDoc.indexOf('4.');

    const spans = resolveDirtyBlockSpans(sampleDoc, [
      { from: b2Start, to: b2Start + 10 },
      { from: b3Start, to: b3Start + 12 },
      { from: b4Start, to: sampleDoc.length },
    ]);

    expect(spans).toHaveLength(1);
    expect(spans[0].from).toBe(b2Start);
    expect(spans[0].to).toBe(sampleDoc.length);
    expect(spans[0].text).toContain('2. validate');
    expect(spans[0].text).toContain('3. validating user input');
    expect(spans[0].text).toContain('4.');
  });

  it('keeps disjoint dirty blocks separate without pulling in untouched middle blocks', () => {
    const b0Start = 0;
    const b3Start = sampleDoc.indexOf('3. validating');

    const spans = resolveDirtyBlockSpans(sampleDoc, [
      { from: b0Start, to: 3 },
      { from: b3Start, to: b3Start + 5 },
    ]);

    expect(spans).toHaveLength(2);
    expect(spans[0].text).toBe('# Title');
    expect(spans[1].text).toBe('3. validating user input\nwhy /* email  = console.log(h+h) */');
  });

  it('returns empty array when no dirty ranges overlap any block', () => {
    expect(resolveDirtyBlockSpans(sampleDoc, [])).toEqual([]);
    expect(resolveDirtyBlockSpans('', [{ from: 0, to: 0 }])).toEqual([]);
  });
});

describe('Enter and Shift-Enter keymaps in Flow and Raw modes', () => {
  const userDoc = [
    '2. validate -> check user input before saving',
    'methods: Regex + .test(), .match(), .trim()',
    '/*',
    '  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/',
    '  return emailPattern.test(rawEmail.trim())',
    '*/',
    '',
    '3. validating user input',
    'why /* email  = console.log(h+h) */',
    '',
    '4.',
  ].join('\n');

  for (const mode of ['flow', 'raw'] as const) {
    it(`${mode}: Enter on "3. validating user input" inserts a single newline without spawning "4. "`, () => {
      const pos = userDoc.indexOf('3. validating user input') + '3. validating user input'.length;
      const res = runKeyBinding(mode, userDoc, pos, 'Enter');

      expect(res.handled).toBe(true);
      expect(res.head).toBe(pos + 1);
      expect(res.text).toBe(userDoc.slice(0, pos) + '\n' + userDoc.slice(pos));
      expect(res.text).not.toContain('5.');
    });

    it(`${mode}: Enter on trailing "4." inserts a newline instead of deleting "4."`, () => {
      const res = runKeyBinding(mode, userDoc, userDoc.length, 'Enter');

      expect(res.handled).toBe(true);
      expect(res.text).toBe(userDoc + '\n');
      expect(res.head).toBe(userDoc.length + 1);
    });

    it(`${mode}: Enter on "why /* email  = console.log(h+h) */" inserts a single newline without renumbering`, () => {
      const pos = userDoc.indexOf('h+h) */') + 'h+h) */'.length;
      const res = runKeyBinding(mode, userDoc, pos, 'Enter');

      expect(res.handled).toBe(true);
      expect(res.text).toBe(userDoc.slice(0, pos) + '\n' + userDoc.slice(pos));
      expect(res.text).toContain('\n\n4.');
      expect(res.text).not.toContain('5.');
    });

    it(`${mode}: Shift-Enter inserts a newline preserving indentation without spawning list markers`, () => {
      const indentedPos = userDoc.indexOf('$/') + 2;
      const indentedRes = runKeyBinding(mode, userDoc, indentedPos, 'Shift-Enter');
      expect(indentedRes.handled).toBe(true);
      expect(indentedRes.text.slice(indentedPos, indentedRes.head)).toBe('\n  ');

      const endRes = runKeyBinding(mode, userDoc, userDoc.length, 'Shift-Enter');
      expect(endRes.handled).toBe(true);
      expect(endRes.text).toBe(userDoc + '\n');
      expect(endRes.head).toBe(userDoc.length + 1);
    });
  }
});
