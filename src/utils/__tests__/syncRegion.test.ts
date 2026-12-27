import { describe, expect, it } from 'vitest';
import {
  applyLineEnding,
  detectLineEnding,
  normalizeToLf,
  resolveSaveLineEnding,
} from '../lineEndings';
import {
  applySyncRegionUpdate,
  insertSyncRegion,
  parseSyncRegion,
  renderSyncRegion,
} from '../syncRegion';

describe('lineEndings', () => {
  it('detects lf, crlf, and mixed line endings accurately', () => {
    expect(detectLineEnding('a\nb\n')).toBe('lf');
    expect(detectLineEnding('a\r\nb\r\n')).toBe('crlf');
    expect(detectLineEnding('a\r\nb\nc')).toBe('mixed');
    expect(detectLineEnding('single line')).toBe('lf');
  });

  it('preserves predominant ending for mixed files and round-trips CRLF', () => {
    expect(resolveSaveLineEnding('crlf')).toBe('crlf');
    expect(resolveSaveLineEnding('lf')).toBe('lf');
    expect(resolveSaveLineEnding('mixed', 'a\r\nb\r\nc\nd')).toBe('crlf');
    expect(resolveSaveLineEnding('mixed', 'a\nb\nc\r\nd')).toBe('lf');
    expect(applyLineEnding(normalizeToLf('one\r\ntwo\r\n'), 'crlf')).toBe('one\r\ntwo\r\n');
  });
});

describe('syncRegion', () => {
  it('returns none when note has no markers (unlinked note bytes stay untouched)', () => {
    const note = 'HANDWRITTEN KEEP ME\n';
    expect(parseSyncRegion(note)).toEqual({ status: 'none' });
    expect(applySyncRegionUpdate(note, 'closures.js', 'const value = 2;')).toEqual({
      status: 'skipped',
      reason: 'no_region',
    });
  });

  it('ignores markers inside backtick and tilde code fences', () => {
    const fake = renderSyncRegion('closures.js', 'example');
    const note = `# Docs\n\n\`\`\`md\n${fake}\n\`\`\`\n\n~~~markdown\n${fake}\n~~~\n`;
    expect(parseSyncRegion(note)).toEqual({ status: 'none' });
  });

  it('updates ONLY the approved region while preserving surrounding prose and CRLF', () => {
    const inserted = insertSyncRegion(
      'Intro prose\r\nKeep exact spacing  ',
      'closures.js',
      '```js\nconst value = 1;\n```',
      'crlf',
    );
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const noteWithTrailer = `${inserted.note}\r\nTrailing notes\r\n`;
    const res = applySyncRegionUpdate(
      noteWithTrailer,
      'closures.js',
      '```js\nconst value = 2;\n```',
      'crlf',
    );
    expect(res.status).toBe('updated');
    if (res.status !== 'updated') return;
    expect(res.changed).toBe(true);
    expect(res.note.startsWith('Intro prose\r\nKeep exact spacing  \r\n\r\n')).toBe(true);
    expect(res.note.endsWith('\r\n\r\nTrailing notes\r\n')).toBe(true);
    expect(res.note).toContain('const value = 2;');
    expect(res.note).not.toContain('const value = 1;');
    // No bare LF introduced into a CRLF document.
    expect(res.note.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('refuses to overwrite when the user hand-edits inside the sync region', () => {
    const region = renderSyncRegion('closures.js', 'const value = 1;', 'lf');
    const handEdited = region.replace('const value = 1;', 'const value = 1; // my note');
    const parsed = parseSyncRegion(handEdited);
    expect(parsed.status).toBe('valid');
    if (parsed.status === 'valid') {
      expect(parsed.editedByHand).toBe(true);
    }
    expect(applySyncRegionUpdate(handEdited, 'closures.js', 'const value = 2;')).toEqual({
      status: 'skipped',
      reason: 'edited_by_hand',
    });
  });

  it('rejects duplicate, nested, unmatched, malformed markers, and source mismatches', () => {
    const r1 = renderSyncRegion('closures.js', 'a');
    const r2 = renderSyncRegion('closures.js', 'b');

    // Duplicate sections (greedy regex in unverified draft would have spanned across both!)
    expect(parseSyncRegion(`${r1}\n\nKEEP MIDDLE PROSE\n\n${r2}`)).toEqual({
      status: 'invalid',
      reason: 'duplicate_marker',
    });
    expect(
      applySyncRegionUpdate(`${r1}\n\nKEEP MIDDLE PROSE\n\n${r2}`, 'closures.js', 'c'),
    ).toEqual({
      status: 'skipped',
      reason: 'duplicate_marker',
    });

    // Unmatched open / close
    expect(parseSyncRegion(r1.split('\n').slice(0, 2).join('\n'))).toEqual({
      status: 'invalid',
      reason: 'unmatched_open',
    });
    expect(parseSyncRegion('<!-- /driftmd:sync -->')).toEqual({
      status: 'invalid',
      reason: 'unmatched_close',
    });

    // Malformed marker
    expect(parseSyncRegion('<!-- driftmd:sync closures.js badhash -->\nx\n<!-- /driftmd:sync -->')).toEqual({
      status: 'invalid',
      reason: 'malformed_marker',
    });

    // Mismatched source
    expect(applySyncRegionUpdate(r1, 'other.js', 'const x = 1;')).toEqual({
      status: 'skipped',
      reason: 'source_mismatch',
    });
  });

  it('PR#12 #15: round-trips special filenames like say"hi.js via reversible encoding without breaking plain names', () => {
    const specialNames = ['say"hi.js', '100% legit.ts', 'a --> b.py', 'foo%20bar.js'];
    for (const name of specialNames) {
      const inserted = insertSyncRegion('# Notes', name, '```js\nconst a = 1;\n```', 'lf');
      expect(inserted.ok).toBe(true);
      if (!inserted.ok) continue;

      const parsed = parseSyncRegion(inserted.note);
      expect(parsed.status).toBe('valid');
      if (parsed.status === 'valid') {
        expect(parsed.source).toBe(name);
      }

      const updated = applySyncRegionUpdate(
        inserted.note,
        `/tmp/notes/${name}`,
        '```js\nconst a = 2;\n```',
        'lf',
      );
      expect(updated.status).toBe('updated');
      if (updated.status === 'updated') {
        expect(updated.changed).toBe(true);
        expect(updated.note).toContain('const a = 2;');
      }
    }

    // Ordinary filenames remain unencoded in the marker attribute.
    const plain = renderSyncRegion('closures.js', 'hello');
    expect(plain).toContain('source="closures.js"');

    // Legacy unencoded / invalid-% attributes still fall back cleanly on parse.
    const legacy = plain.replace('source="closures.js"', 'source="100%raw.js"');
    const parsedLegacy = parseSyncRegion(legacy);
    expect(parsedLegacy.status).toBe('valid');
    if (parsedLegacy.status === 'valid') {
      expect(parsedLegacy.source).toBe('100%raw.js');
    }
  });

  it('PR#12 #16: rejects generated Markdown with an unclosed fence without corrupting an existing region', () => {
    const inserted = insertSyncRegion(
      '# Notes',
      'closures.js',
      '```js\nconst value = 1;\n```',
      'lf',
    );
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;

    const badUpdate = applySyncRegionUpdate(
      inserted.note,
      'closures.js',
      '```js\nconst value = 2;',
      'lf',
    );
    expect(badUpdate).toEqual({ status: 'skipped', reason: 'unmatched_open' });

    // Balanced fenced content continues to update cleanly.
    const goodUpdate = applySyncRegionUpdate(
      inserted.note,
      'closures.js',
      '```js\nconst value = 2;\n```',
      'lf',
    );
    expect(goodUpdate.status).toBe('updated');
    if (goodUpdate.status === 'updated') {
      expect(goodUpdate.changed).toBe(true);
      expect(goodUpdate.note).toContain('const value = 2;');
    }
  });

  it('PR#12 #17: refuses insertion inside an unclosed fence in the note or generated Markdown', () => {
    // Unclosed fence in existing note.
    const unclosedNote = '```text\nexample';
    const res = insertSyncRegion(unclosedNote, 'closures.js', 'Plain prose', 'lf');
    expect(res).toEqual({ ok: false, reason: 'unclosed_fence' });

    // Unclosed fence in generated Markdown.
    const badGenerated = insertSyncRegion('# Notes', 'closures.js', '```js\nconst x = 1;', 'lf');
    expect(badGenerated).toEqual({ ok: false, reason: 'unmatched_open' });

    // Closed fence in existing note allows insertion cleanly.
    const closedNote = '```text\nexample\n```';
    const okRes = insertSyncRegion(closedNote, 'closures.js', 'Plain prose', 'lf');
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      const parsed = parseSyncRegion(okRes.note);
      expect(parsed.status).toBe('valid');
      if (parsed.status === 'valid') {
        expect(parsed.body).toBe('Plain prose');
      }
    }
  });
});
