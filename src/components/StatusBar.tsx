import React from 'react';
import { Stack } from '@astryxdesign/core/Stack';
import { WORKSPACE_FILES } from '../data/patternsPlaceholder';
import { useUiStore } from '../store/uiStore';
import { RhythmPopover } from './RhythmPopover';

export const StatusBar: React.FC = () => {
  const activeFileId = useUiStore((s) => s.activeFileId);
  const autoFormatEnabled = useUiStore((s) => s.autoFormatEnabled);
  const pauseLocked = useUiStore((s) => s.pauseLocked);
  const idleTimeoutSec = useUiStore((s) => s.idleTimeoutSec);
  const isManualMode = useUiStore((s) => s.isManualMode);
  const rhythmPopoverOpen = useUiStore((s) => s.rhythmPopoverOpen);
  const engineMode = useUiStore((s) => s.engineMode);
  const undoChipVisible = useUiStore((s) => s.undoChipVisible);
  const triggerFormatUndo = useUiStore((s) => s.triggerFormatUndo);

  const activeFile =
    WORKSPACE_FILES.find((f) => f.id === activeFileId) ?? WORKSPACE_FILES[0];

  const delayLabel = Number.isInteger(idleTimeoutSec)
    ? `${idleTimeoutSec}s`
    : `${idleTimeoutSec.toFixed(1)}s`;

  const statusText = pauseLocked
    ? 'Paused'
    : !autoFormatEnabled || isManualMode
      ? 'Manual'
      : `Auto-format: ${delayLabel}`;

  const dotColor = pauseLocked
    ? 'var(--state-paused)'
    : !autoFormatEnabled || isManualMode
      ? 'var(--text-tertiary)'
      : 'var(--accent-sage)';

  const engineLabel =
    engineMode === 'local_instant' ? 'Local Instant' : 'Ollama';

  return (
    <footer
      style={{
        height: 28,
        minHeight: 28,
        width: '100%',
        background: 'var(--surface-shell)',
        borderTop: '1px solid var(--border-subtle)',
        padding: '0 12px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: 11.5,
        color: 'var(--text-secondary)',
        flexShrink: 0,
        zIndex: 'var(--z-chrome)',
        userSelect: 'none',
      }}
    >
      {/* Left cluster */}
      <Stack direction="horizontal" vAlign="center" gap={3}>
        <RhythmPopover>
          <button
            type="button"
            aria-label="Open Auto-Format Rhythm settings"
            aria-expanded={rhythmPopoverOpen}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 20,
              padding: '0 8px',
              borderRadius: 5,
              border: rhythmPopoverOpen
                ? '1px solid var(--accent-sage-border)'
                : '1px solid transparent',
              background: rhythmPopoverOpen
                ? 'var(--accent-sage-soft)'
                : 'transparent',
              color: rhythmPopoverOpen
                ? 'var(--text-primary)'
                : 'var(--text-secondary)',
              fontFamily: 'var(--font-sans)',
              fontSize: 11.5,
              cursor: 'pointer',
              transition:
                'background-color 120ms var(--ease-calm), border-color 120ms var(--ease-calm)',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: dotColor,
                flexShrink: 0,
              }}
            />
            <span className="drift-tabular">{statusText}</span>
          </button>
        </RhythmPopover>

        <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
          ·
        </span>
        <span>{engineLabel}</span>
        <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
          ·
        </span>
        <span>JS Detected</span>
      </Stack>

      {/* Right cluster */}
      <Stack direction="horizontal" vAlign="center" gap={3}>
        {undoChipVisible ? (
          <button
            type="button"
            onClick={triggerFormatUndo}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 20,
              padding: '0 8px',
              borderRadius: 4,
              border: 'none',
              background: 'var(--surface-active-item)',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-sans)',
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            <span>Formatted previous block</span>
            <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
              ·
            </span>
            <span className="drift-mono" style={{ color: 'var(--text-secondary)' }}>
              Ctrl+Z
            </span>
          </button>
        ) : null}

        <span className="drift-tabular" style={{ color: 'var(--text-secondary)' }}>
          {activeFile.wordCount} words
        </span>
      </Stack>
    </footer>
  );
};
