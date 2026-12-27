import type { LineEnding } from '../types/ipc';

export type SaveLineEnding = 'lf' | 'crlf';

export function detectLineEnding(text: string): LineEnding {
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
}

export function resolveSaveLineEnding(
  lineEnding: LineEnding,
  rawContent?: string,
): SaveLineEnding {
  if (lineEnding === 'crlf') return 'crlf';
  if (lineEnding === 'lf') return 'lf';
  // For mixed files, preserve the predominant newline style on save.
  if (rawContent) {
    let crlf = 0;
    let lf = 0;
    for (let i = 0; i < rawContent.length; i++) {
      if (rawContent[i] === '\r' && rawContent[i + 1] === '\n') {
        crlf += 1;
        i += 1;
      } else if (rawContent[i] === '\n') {
        lf += 1;
      }
    }
    return crlf >= lf ? 'crlf' : 'lf';
  }
  return 'lf';
}

export function normalizeToLf(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export function applyLineEnding(text: string, lineEnding: SaveLineEnding): string {
  const lf = normalizeToLf(text);
  return lineEnding === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf;
}

export function formatLineEndingLabel(lineEnding: LineEnding): string {
  if (lineEnding === 'crlf') return 'CRLF';
  if (lineEnding === 'mixed') return 'Mixed';
  return 'LF';
}
