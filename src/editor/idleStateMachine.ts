export type IdlePhase =
  | 'IDLE'
  | 'RAW_ACTIVE'
  | 'PENDING_SETTLE'
  | 'CONVERTING'
  | 'SETTLED';

export interface DocumentBlock {
  id: string;
  index: number;
  from: number;
  to: number;
  text: string;
}

export interface IdleMachineConfig {
  idleTimeoutMs: number;
  autoFormatEnabled: boolean;
  pauseLocked: boolean;
  isManualMode: boolean;
}

export interface IdleSnapshot {
  phase: IdlePhase;
  activeBlockId: string | null;
  dirtyBlockId: string | null;
  showCountdown: boolean;
  progress: number;
  remainingMs: number;
  shouldConvert: boolean;
}

export const GRACE_SILENCE_MS = 1000;
export const MIN_IDLE_TIMEOUT_MS = 1000;
export const MAX_IDLE_TIMEOUT_MS = 30000;

function parseOpeningFence(line: string): { char: '`' | '~'; length: number } | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[1];
  const info = match[2];
  const char = marker[0] as '`' | '~';
  // Per CommonMark, backtick fence info strings cannot contain backticks
  // (avoids treating single-line code like ```foo``` as an open fence).
  if (char === '`' && info.includes('`')) return null;
  return { char, length: marker.length };
}

function isClosingFence(line: string, fenceChar: '`' | '~', minLength: number): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?$/.exec(line);
  if (!match) return false;
  const marker = match[1];
  return marker[0] === fenceChar && marker.length >= minLength;
}

/**
 * Splits a Markdown/raw document into blank-line-delimited logical blocks while
 * respecting CommonMark fenced code blocks (`` ``` ``, 4+ backticks, and `~~~`
 * tilde fences) so blank lines and nested shorter fences never fragment a block.
 */
export function findBlocks(doc: string): DocumentBlock[] {
  if (doc.length === 0) return [];

  const blocks: DocumentBlock[] = [];
  const lines = doc.split('\n');

  let offset = 0;
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let blockStart: number | null = null;
  let blockEnd = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    const lineEnd = offset + line.length;
    const trimmed = line.trim();

    if (fenceChar === null) {
      const opening = parseOpeningFence(line);
      if (opening) {
        fenceChar = opening.char;
        fenceLen = opening.length;
      }
    } else if (isClosingFence(line, fenceChar, fenceLen)) {
      fenceChar = null;
      fenceLen = 0;
    }

    const isBlank = fenceChar === null && trimmed.length === 0;

    if (isBlank) {
      if (blockStart !== null) {
        const idx = blocks.length;
        const safeEnd = Math.min(doc.length, Math.max(blockStart, blockEnd));
        blocks.push({
          id: `block-${idx}`,
          index: idx,
          from: blockStart,
          to: safeEnd,
          text: doc.slice(blockStart, safeEnd),
        });
        blockStart = null;
      }
    } else {
      if (blockStart === null) {
        blockStart = lineStart;
      }
      blockEnd = lineEnd;
    }

    offset = lineEnd + 1; // +1 for '\n'
  }

  // Close any trailing block (including an unclosed fence) cleanly at EOF.
  if (blockStart !== null) {
    const idx = blocks.length;
    const safeEnd = Math.min(doc.length, Math.max(blockStart, blockEnd));
    blocks.push({
      id: `block-${idx}`,
      index: idx,
      from: blockStart,
      to: safeEnd,
      text: doc.slice(blockStart, safeEnd),
    });
  }

  return blocks;
}

/**
 * Returns the logical block containing `pos` (inclusive of block boundaries), or null
 * when the cursor rests on an empty blank line between blocks.
 */
export function findBlockAtPos(doc: string, pos: number): DocumentBlock | null {
  const blocks = findBlocks(doc);
  for (const block of blocks) {
    if (pos >= block.from && pos <= block.to) {
      return block;
    }
  }
  return null;
}

/**
 * Pure, deterministic idle state machine managing per-block transitions:
 *   RAW_ACTIVE -> (1000ms grace silence) -> PENDING_SETTLE -> CONVERTING -> SETTLED
 *
 * Guarantees:
 * - Never mutates or requests conversion while typing or during the 1000ms grace window.
 * - Any keystroke, paste, or cursor movement immediately resets the countdown.
 * - Pause Lock and Manual mode suppress automatic conversion while still supporting
 *   explicit `forceConvert()` (`Ctrl+Shift+Enter`).
 */
export class IdleStateMachine {
  private phase: IdlePhase = 'IDLE';
  private activeBlockId: string | null = null;
  private dirtyBlockId: string | null = null;
  private lastActivityMs: number | null = null;
  private config: IdleMachineConfig;

  constructor(initialConfig: Partial<IdleMachineConfig> = {}) {
    this.config = {
      idleTimeoutMs: clampTimeout(initialConfig.idleTimeoutMs ?? 5000),
      autoFormatEnabled: initialConfig.autoFormatEnabled ?? true,
      pauseLocked: initialConfig.pauseLocked ?? false,
      isManualMode: initialConfig.isManualMode ?? false,
    };
  }

  public updateConfig(partial: Partial<IdleMachineConfig>, nowMs?: number): IdleSnapshot {
    const prevBlocked = this.isAutoBlocked();
    this.config = {
      ...this.config,
      ...partial,
      idleTimeoutMs:
        partial.idleTimeoutMs !== undefined
          ? clampTimeout(partial.idleTimeoutMs)
          : this.config.idleTimeoutMs,
    };

    const nowBlocked = this.isAutoBlocked();

    if (nowBlocked && this.phase === 'PENDING_SETTLE') {
      this.phase = 'RAW_ACTIVE';
    } else if (prevBlocked && !nowBlocked && this.dirtyBlockId && nowMs !== undefined) {
      // Restart grace window calmly when resuming from Pause Lock / Manual mode.
      this.lastActivityMs = nowMs;
      this.phase = 'RAW_ACTIVE';
    }

    return this.snapshot(nowMs ?? this.lastActivityMs ?? 0, false);
  }

  public onEdit(blockId: string | null, nowMs: number): IdleSnapshot {
    this.activeBlockId = blockId;
    if (blockId === null) {
      this.dirtyBlockId = null;
      this.lastActivityMs = null;
      this.phase = 'IDLE';
      return this.snapshot(nowMs, false);
    }

    this.dirtyBlockId = blockId;
    this.lastActivityMs = nowMs;
    this.phase = 'RAW_ACTIVE';
    return this.snapshot(nowMs, false);
  }

  public onSelectionChange(blockId: string | null, nowMs: number): IdleSnapshot {
    if (this.phase === 'CONVERTING') {
      return this.snapshot(nowMs, false);
    }

    const prevActive = this.activeBlockId;
    this.activeBlockId = blockId;

    if (blockId === null) {
      this.dirtyBlockId = null;
      this.lastActivityMs = null;
      this.phase = 'IDLE';
      return this.snapshot(nowMs, false);
    }

    if (blockId === this.dirtyBlockId) {
      // Cursor moved within the dirty block: cancel any countdown and restart silence window.
      this.lastActivityMs = nowMs;
      this.phase = 'RAW_ACTIVE';
      return this.snapshot(nowMs, false);
    }

    if (prevActive !== blockId) {
      // Entered a different block (unfolded for inspection, not dirty until edited).
      this.dirtyBlockId = null;
      this.lastActivityMs = null;
      this.phase = 'RAW_ACTIVE';
    }

    return this.snapshot(nowMs, false);
  }

  public tick(nowMs: number): IdleSnapshot {
    if (
      this.phase === 'IDLE' ||
      this.phase === 'CONVERTING' ||
      this.phase === 'SETTLED' ||
      !this.dirtyBlockId ||
      this.lastActivityMs === null
    ) {
      return this.snapshot(nowMs, false);
    }

    if (this.isAutoBlocked()) {
      this.phase = 'RAW_ACTIVE';
      return this.snapshot(nowMs, false);
    }

    const elapsed = Math.max(0, nowMs - this.lastActivityMs);
    const timeout = this.config.idleTimeoutMs;

    if (elapsed >= timeout) {
      this.phase = 'CONVERTING';
      return {
        phase: 'CONVERTING',
        activeBlockId: this.activeBlockId,
        dirtyBlockId: this.dirtyBlockId,
        showCountdown: false,
        progress: 1,
        remainingMs: 0,
        shouldConvert: true,
      };
    }

    if (elapsed < GRACE_SILENCE_MS) {
      this.phase = 'RAW_ACTIVE';
      return {
        phase: 'RAW_ACTIVE',
        activeBlockId: this.activeBlockId,
        dirtyBlockId: this.dirtyBlockId,
        showCountdown: false,
        progress: 0,
        remainingMs: timeout - elapsed,
        shouldConvert: false,
      };
    }

    this.phase = 'PENDING_SETTLE';
    const settleWindow = Math.max(1, timeout - GRACE_SILENCE_MS);
    const progress = Math.min(1, Math.max(0, (elapsed - GRACE_SILENCE_MS) / settleWindow));
    return {
      phase: 'PENDING_SETTLE',
      activeBlockId: this.activeBlockId,
      dirtyBlockId: this.dirtyBlockId,
      showCountdown: true,
      progress,
      remainingMs: Math.max(0, timeout - elapsed),
      shouldConvert: false,
    };
  }

  /**
   * Manual immediate trigger (`Ctrl+Shift+Enter`).
   * Works even in Manual mode or during the 1000ms grace silence window.
   */
  public forceConvert(blockId: string | null): IdleSnapshot {
    if (!blockId || this.phase === 'CONVERTING') {
      return this.snapshot(this.lastActivityMs ?? 0, false);
    }

    this.activeBlockId = blockId;
    this.dirtyBlockId = blockId;
    this.phase = 'CONVERTING';
    return {
      phase: 'CONVERTING',
      activeBlockId: this.activeBlockId,
      dirtyBlockId: this.dirtyBlockId,
      showCountdown: false,
      progress: 1,
      remainingMs: 0,
      shouldConvert: true,
    };
  }

  public onConversionComplete(): IdleSnapshot {
    this.dirtyBlockId = null;
    this.lastActivityMs = null;
    this.phase = 'SETTLED';
    return {
      phase: 'SETTLED',
      activeBlockId: this.activeBlockId,
      dirtyBlockId: null,
      showCountdown: false,
      progress: 0,
      remainingMs: 0,
      shouldConvert: false,
    };
  }

  public onConversionCancelled(): IdleSnapshot {
    this.phase = this.activeBlockId ? 'RAW_ACTIVE' : 'IDLE';
    return {
      phase: this.phase,
      activeBlockId: this.activeBlockId,
      dirtyBlockId: this.dirtyBlockId,
      showCountdown: false,
      progress: 0,
      remainingMs: this.config.idleTimeoutMs,
      shouldConvert: false,
    };
  }

  /**
   * Called after `Ctrl+Z` reverts an auto-format pass: leaves the block raw and clean
   * (not dirty) so it does not immediately re-format until the user edits again.
   */
  public onFormatUndo(blockId: string | null): IdleSnapshot {
    this.activeBlockId = blockId;
    this.dirtyBlockId = null;
    this.lastActivityMs = null;
    this.phase = blockId ? 'RAW_ACTIVE' : 'IDLE';
    return {
      phase: this.phase,
      activeBlockId: this.activeBlockId,
      dirtyBlockId: null,
      showCountdown: false,
      progress: 0,
      remainingMs: 0,
      shouldConvert: false,
    };
  }

  public getPhase(): IdlePhase {
    return this.phase;
  }

  public isAutoBlocked(): boolean {
    return (
      !this.config.autoFormatEnabled ||
      this.config.pauseLocked ||
      this.config.isManualMode
    );
  }

  private snapshot(nowMs: number, shouldConvert: boolean): IdleSnapshot {
    const elapsed =
      this.lastActivityMs !== null ? Math.max(0, nowMs - this.lastActivityMs) : 0;
    const remainingMs =
      this.dirtyBlockId && this.lastActivityMs !== null
        ? Math.max(0, this.config.idleTimeoutMs - elapsed)
        : 0;
    return {
      phase: this.phase,
      activeBlockId: this.activeBlockId,
      dirtyBlockId: this.dirtyBlockId,
      showCountdown: false,
      progress: 0,
      remainingMs,
      shouldConvert,
    };
  }
}

function clampTimeout(ms: number): number {
  return Math.min(MAX_IDLE_TIMEOUT_MS, Math.max(MIN_IDLE_TIMEOUT_MS, Math.round(ms)));
}
