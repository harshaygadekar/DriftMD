import { describe, expect, it } from 'vitest';
import {
  findBlockAtPos,
  findBlocks,
  GRACE_SILENCE_MS,
  IdleStateMachine,
} from '../idleStateMachine';

describe('findBlocks & findBlockAtPos', () => {
  it('splits blocks by blank lines while preserving blank lines inside fenced code blocks', () => {
    const doc = [
      '## Heading',
      '',
      '```js',
      'const a = 1;',
      '',
      'const b = 2;',
      '```',
      '',
      'final paragraph',
    ].join('\n');

    const blocks = findBlocks(doc);
    expect(blocks).toHaveLength(3);
    expect(blocks[0].text).toBe('## Heading');
    expect(blocks[1].text).toContain('const a = 1;\n\nconst b = 2;');
    expect(blocks[2].text).toBe('final paragraph');

    const hit = findBlockAtPos(doc, blocks[1].from + 5);
    expect(hit?.id).toBe(blocks[1].id);
  });

  it('returns null when cursor sits on a blank separator line', () => {
    const doc = 'first\n\n\nsecond';
    // Index 6 is the empty line between `\n\n` and `\nsecond`.
    expect(findBlockAtPos(doc, 6)).toBeNull();
  });

  it('keeps blank lines inside ~~~ tilde fences together and ignores mismatched closing backticks', () => {
    const doc = [
      'Intro text',
      '',
      '~~~python',
      'def greet():',
      '```',
      '',
      '    return "hi"',
      '~~~',
      '',
      'After block',
    ].join('\n');

    const blocks = findBlocks(doc);
    expect(blocks).toHaveLength(3);
    expect(blocks[0].text).toBe('Intro text');
    expect(blocks[1].text).toBe('~~~python\ndef greet():\n```\n\n    return "hi"\n~~~');
    expect(blocks[2].text).toBe('After block');
  });

  it('handles 4-backtick nested fences containing triple backticks and blank lines', () => {
    const doc = [
      '````markdown',
      'Outer example',
      '',
      '```js',
      'const x = 1;',
      '```',
      '',
      'Still inside outer fence',
      '````',
      '',
      'Next paragraph',
    ].join('\n');

    const blocks = findBlocks(doc);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toContain('```js\nconst x = 1;\n```');
    expect(blocks[0].text).toContain('Still inside outer fence');
    expect(blocks[1].text).toBe('Next paragraph');
  });

  it('does not treat single-line inline backticks like ```code``` as opening a fence', () => {
    const doc = ['```inline```', '', 'Second paragraph'].join('\n');
    const blocks = findBlocks(doc);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe('```inline```');
    expect(blocks[1].text).toBe('Second paragraph');
  });

  it('closes an unclosed fence cleanly at EOF with valid bounds', () => {
    const doc = ['Heading', '', '```ts', 'const open = true;', '', 'console.log(open);'].join('\n');
    const blocks = findBlocks(doc);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe('Heading');
    expect(blocks[1].from).toBeLessThan(blocks[1].to);
    expect(blocks[1].to).toBe(doc.length);
    expect(blocks[1].text).toBe('```ts\nconst open = true;\n\nconsole.log(open);');
  });

  it('parses mixed prose, lists, and fenced code blocks cleanly', () => {
    const doc = [
      '# Title',
      '',
      '- item one',
      '- item two',
      '',
      '~~~sh',
      'echo hello',
      '~~~',
      '',
      'Closing note',
    ].join('\n');

    const blocks = findBlocks(doc);
    expect(blocks).toHaveLength(4);
    expect(blocks.map((b) => b.id)).toEqual(['block-0', 'block-1', 'block-2', 'block-3']);
    for (const block of blocks) {
      expect(block.from).toBeGreaterThanOrEqual(0);
      expect(block.to).toBeLessThanOrEqual(doc.length);
      expect(doc.slice(block.from, block.to)).toBe(block.text);
    }
  });
});

describe('IdleStateMachine', () => {
  it('enforces the 1000ms silent grace window before entering PENDING_SETTLE and converting at timeout', () => {
    const machine = new IdleStateMachine({ idleTimeoutMs: 5000 });

    const editSnap = machine.onEdit('block-0', 1000);
    expect(editSnap.phase).toBe('RAW_ACTIVE');
    expect(editSnap.showCountdown).toBe(false);
    expect(editSnap.progress).toBe(0);

    // Still inside 1000ms grace window (elapsed = 999ms)
    const graceSnap = machine.tick(1000 + GRACE_SILENCE_MS - 1);
    expect(graceSnap.phase).toBe('RAW_ACTIVE');
    expect(graceSnap.showCountdown).toBe(false);
    expect(graceSnap.progress).toBe(0);
    expect(graceSnap.shouldConvert).toBe(false);

    // Right at 1000ms grace boundary -> PENDING_SETTLE begins (progress = 0)
    const startSettle = machine.tick(2000);
    expect(startSettle.phase).toBe('PENDING_SETTLE');
    expect(startSettle.showCountdown).toBe(true);
    expect(startSettle.progress).toBe(0);
    expect(startSettle.remainingMs).toBe(4000);

    // Halfway through settle window (elapsed = 3000ms -> 2000 / 4000 = 0.5)
    const midSettle = machine.tick(4000);
    expect(midSettle.phase).toBe('PENDING_SETTLE');
    expect(midSettle.showCountdown).toBe(true);
    expect(midSettle.progress).toBeCloseTo(0.5, 4);
    expect(midSettle.remainingMs).toBe(2000);
    expect(midSettle.shouldConvert).toBe(false);

    // Expiry at 5000ms -> CONVERTING
    const expireSnap = machine.tick(6000);
    expect(expireSnap.phase).toBe('CONVERTING');
    expect(expireSnap.shouldConvert).toBe(true);
    expect(expireSnap.progress).toBe(1);

    // Complete -> SETTLED
    const settledSnap = machine.onConversionComplete();
    expect(settledSnap.phase).toBe('SETTLED');
    expect(settledSnap.dirtyBlockId).toBeNull();
  });

  it('resets countdown immediately on any keystroke or cursor movement inside the dirty block', () => {
    const machine = new IdleStateMachine({ idleTimeoutMs: 5000 });
    machine.onEdit('block-1', 0);

    expect(machine.tick(3000).phase).toBe('PENDING_SETTLE');

    // New keystroke resets timer immediately
    const resetSnap = machine.onEdit('block-1', 3100);
    expect(resetSnap.phase).toBe('RAW_ACTIVE');
    expect(resetSnap.progress).toBe(0);
    expect(resetSnap.showCountdown).toBe(false);

    // Still in grace window 500ms after reset
    expect(machine.tick(3600).phase).toBe('RAW_ACTIVE');

    // Selection change inside dirty block also cancels countdown
    expect(machine.tick(5200).phase).toBe('PENDING_SETTLE');
    const selSnap = machine.onSelectionChange('block-1', 5300);
    expect(selSnap.phase).toBe('RAW_ACTIVE');
    expect(selSnap.showCountdown).toBe(false);
  });

  it('pauses automatic settling during Pause Lock and Manual mode while still allowing Ctrl+Shift+Enter forceConvert', () => {
    const machine = new IdleStateMachine({
      idleTimeoutMs: 2000,
      pauseLocked: true,
    });

    machine.onEdit('block-0', 0);
    const pausedTick = machine.tick(10000);
    expect(pausedTick.phase).toBe('RAW_ACTIVE');
    expect(pausedTick.shouldConvert).toBe(false);
    expect(pausedTick.showCountdown).toBe(false);

    // Switch to manual mode (not pause locked)
    machine.updateConfig({ pauseLocked: false, isManualMode: true }, 10000);
    const manualTick = machine.tick(20000);
    expect(manualTick.phase).toBe('RAW_ACTIVE');
    expect(manualTick.shouldConvert).toBe(false);

    // Manual trigger (Ctrl+Shift+Enter) forces immediate conversion
    const forced = machine.forceConvert('block-0');
    expect(forced.phase).toBe('CONVERTING');
    expect(forced.shouldConvert).toBe(true);
  });

  it('keeps block raw and clean after format undo so it does not auto-reconvert until edited again', () => {
    const machine = new IdleStateMachine({ idleTimeoutMs: 2000 });
    machine.onEdit('block-0', 0);
    expect(machine.tick(2000).shouldConvert).toBe(true);
    machine.onConversionComplete();

    const undoSnap = machine.onFormatUndo('block-0');
    expect(undoSnap.phase).toBe('RAW_ACTIVE');
    expect(undoSnap.dirtyBlockId).toBeNull();

    // Waiting arbitrarily long after undo must NOT trigger conversion again
    const later = machine.tick(15000);
    expect(later.shouldConvert).toBe(false);
    expect(later.showCountdown).toBe(false);
  });
});
