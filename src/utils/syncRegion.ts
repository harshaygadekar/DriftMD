import type { SaveLineEnding } from './lineEndings';
import { applyLineEnding, normalizeToLf } from './lineEndings';

const OPEN_MARKER_RE =
  /^<!-- driftmd:sync source="([^"\r\n]+)" hash="([0-9a-f]{16})" -->[ \t]*$/;
const CLOSE_MARKER_RE = /^<!-- \/driftmd:sync -->[ \t]*$/;
const ANY_OPEN_MARKER_RE = /^<!--\s*driftmd:sync\b/;
const ANY_CLOSE_MARKER_RE = /^<!--\s*\/driftmd:sync\b/;
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;

export type SyncRegionInvalidReason =
  | 'malformed_marker'
  | 'duplicate_marker'
  | 'nested_marker'
  | 'unmatched_open'
  | 'unmatched_close';

export interface ValidSyncRegion {
  status: 'valid';
  source: string;
  hash: string;
  body: string;
  editedByHand: boolean;
  /** Exact character offset of the opening marker line start in the input string. */
  from: number;
  /** Exact character offset of the closing marker line end (excluding trailing newline). */
  to: number;
}

export type SyncRegionParseResult =
  | { status: 'none' }
  | { status: 'invalid'; reason: SyncRegionInvalidReason }
  | ValidSyncRegion;

export type SyncRegionUpdateResult =
  | { status: 'updated'; note: string; changed: boolean }
  | {
      status: 'skipped';
      reason:
        | 'no_region'
        | 'source_mismatch'
        | 'edited_by_hand'
        | 'unclosed_fence'
        | SyncRegionInvalidReason;
    };

interface LineSpan {
  text: string;
  start: number;
  end: number;
}

/** 64-bit FNV-1a over LF-normalized text (preserves internal/outer whitespace verbatim). */
export function hashSyncBody(body: string): string {
  const lf = normalizeToLf(body);
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < lf.length; i++) {
    h ^= BigInt(lf.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0');
}

function splitLineSpans(text: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\r' || ch === '\n') {
      spans.push({ text: text.slice(start, i), start, end: i });
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      start = i + 1;
    }
  }
  spans.push({ text: text.slice(start), start, end: text.length });
  return spans;
}

function extractBaseName(source: string): string {
  const cleaned = source.replace(/\\/g, '/').trim();
  const idx = cleaned.lastIndexOf('/');
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function normalizeSourceName(source: string): string {
  return extractBaseName(source).toLowerCase();
}

export function sourceNamesMatch(expectedSource: string, candidateSource: string): boolean {
  const a = normalizeSourceName(expectedSource);
  const b = normalizeSourceName(candidateSource);
  return a.length > 0 && a === b;
}

function encodeSourceAttr(sourceName: string): string {
  const base = extractBaseName(sourceName) || 'source';
  return encodeURIComponent(base);
}

function decodeSourceAttr(rawAttr: string): string {
  try {
    return decodeURIComponent(rawAttr);
  } catch {
    return rawAttr;
  }
}

export function renderSyncRegion(
  sourceName: string,
  markdown: string,
  lineEnding: SaveLineEnding = 'lf',
): string {
  const safeSource = encodeSourceAttr(sourceName);
  const bodyLf = normalizeToLf(markdown);
  const hash = hashSyncBody(bodyLf);
  const blockLf = `<!-- driftmd:sync source="${safeSource}" hash="${hash}" -->\n${bodyLf}\n<!-- /driftmd:sync -->`;
  return applyLineEnding(blockLf, lineEnding);
}

/**
 * Line-by-line, code-fence-aware parser for an explicit DriftMD sync region.
 * Never treats markers inside ``` or ~~~ fences as active regions, and rejects
 * duplicate, nested, malformed, or unmatched markers.
 */
export function parseSyncRegion(note: string): SyncRegionParseResult {
  const spans = splitLineSpans(note);
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  let openIdx: number | null = null;
  let openSource = '';
  let openHash = '';
  let foundValid: ValidSyncRegion | null = null;

  for (let i = 0; i < spans.length; i++) {
    const line = spans[i].text;

    if (fenceChar !== null) {
      const trimmed = line.replace(/^[ ]{0,3}/, '');
      let count = 0;
      while (count < trimmed.length && trimmed[count] === fenceChar) count++;
      if (count >= fenceLen && /^[ \t]*$/.test(trimmed.slice(count))) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2];
      if (!(marker[0] === '`' && info.includes('`'))) {
        fenceChar = marker[0] as '`' | '~';
        fenceLen = marker.length;
        continue;
      }
    }

    if (ANY_OPEN_MARKER_RE.test(line)) {
      const strict = OPEN_MARKER_RE.exec(line);
      if (!strict) {
        return { status: 'invalid', reason: 'malformed_marker' };
      }
      if (openIdx !== null) {
        return { status: 'invalid', reason: 'nested_marker' };
      }
      if (foundValid !== null) {
        return { status: 'invalid', reason: 'duplicate_marker' };
      }
      openIdx = i;
      openSource = decodeSourceAttr(strict[1]);
      openHash = strict[2];
      continue;
    }

    if (ANY_CLOSE_MARKER_RE.test(line)) {
      if (!CLOSE_MARKER_RE.test(line)) {
        return { status: 'invalid', reason: 'malformed_marker' };
      }
      if (openIdx === null) {
        return {
          status: 'invalid',
          reason: foundValid !== null ? 'duplicate_marker' : 'unmatched_close',
        };
      }
      const bodyLines = spans.slice(openIdx + 1, i).map((s) => s.text);
      const body = bodyLines.join('\n');
      foundValid = {
        status: 'valid',
        source: openSource,
        hash: openHash,
        body,
        editedByHand: hashSyncBody(body) !== openHash,
        from: spans[openIdx].start,
        to: spans[i].end,
      };
      openIdx = null;
    }
  }

  if (openIdx !== null) {
    return { status: 'invalid', reason: 'unmatched_open' };
  }

  return foundValid ?? { status: 'none' };
}

/**
 * Updates ONLY an explicit, unambiguous, unedited sync region matching `sourceName`.
 * Leaves all surrounding prose, whitespace, and line endings untouched.
 */
export function applySyncRegionUpdate(
  note: string,
  sourceName: string,
  convertedMarkdown: string,
  lineEnding: SaveLineEnding = 'lf',
): SyncRegionUpdateResult {
  const parsed = parseSyncRegion(note);
  if (parsed.status === 'none') {
    return { status: 'skipped', reason: 'no_region' };
  }
  if (parsed.status === 'invalid') {
    return { status: 'skipped', reason: parsed.reason };
  }
  if (!sourceNamesMatch(parsed.source, sourceName)) {
    return { status: 'skipped', reason: 'source_mismatch' };
  }
  if (parsed.editedByHand) {
    return { status: 'skipped', reason: 'edited_by_hand' };
  }

  const nextBlock = renderSyncRegion(parsed.source, convertedMarkdown, lineEnding);
  const nextNote = `${note.slice(0, parsed.from)}${nextBlock}${note.slice(parsed.to)}`;
  const validated = parseSyncRegion(nextNote);
  if (validated.status !== 'valid') {
    return {
      status: 'skipped',
      reason: validated.status === 'invalid' ? validated.reason : 'unclosed_fence',
    };
  }
  if (
    validated.editedByHand ||
    !sourceNamesMatch(validated.source, sourceName) ||
    validated.body !== normalizeToLf(convertedMarkdown)
  ) {
    return { status: 'skipped', reason: 'malformed_marker' };
  }
  return {
    status: 'updated',
    note: nextNote,
    changed: nextNote !== note,
  };
}

/**
 * Explicitly appends a new sync region below existing note content without
 * altering existing prose. Refuses if a region (valid or malformed) already exists
 * or if the resulting candidate note cannot be cleanly parsed (e.g. unclosed fence).
 */
export function insertSyncRegion(
  note: string,
  sourceName: string,
  convertedMarkdown: string,
  lineEnding: SaveLineEnding = 'lf',
):
  | { ok: true; note: string }
  | { ok: false; reason: 'already_exists' | 'unclosed_fence' | SyncRegionInvalidReason } {
  const parsed = parseSyncRegion(note);
  if (parsed.status === 'valid') {
    return { ok: false, reason: 'already_exists' };
  }
  if (parsed.status === 'invalid') {
    return { ok: false, reason: parsed.reason };
  }
  const eol = lineEnding === 'crlf' ? '\r\n' : '\n';
  const region = renderSyncRegion(sourceName, convertedMarkdown, lineEnding);
  let candidate: string;
  if (!note.trim()) {
    candidate = `${region}${eol}`;
  } else {
    const separator =
      note.endsWith('\r\n\r\n') || note.endsWith('\n\n')
        ? ''
        : note.endsWith('\r\n') || note.endsWith('\n')
          ? eol
          : `${eol}${eol}`;
    candidate = `${note}${separator}${region}${eol}`;
  }

  const validated = parseSyncRegion(candidate);
  if (validated.status !== 'valid') {
    return {
      ok: false,
      reason: validated.status === 'invalid' ? validated.reason : 'unclosed_fence',
    };
  }
  if (
    validated.editedByHand ||
    !sourceNamesMatch(validated.source, sourceName) ||
    validated.body !== normalizeToLf(convertedMarkdown)
  ) {
    return { ok: false, reason: 'malformed_marker' };
  }
  return { ok: true, note: candidate };
}
