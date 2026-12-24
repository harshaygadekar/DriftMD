import React, { useRef } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';
import { RhythmPopover } from './RhythmPopover';

const LANG_LABELS: Record<string, string> = {
  js: 'JS Detected',
  ts: 'TS Detected',
  py: 'Python Detected',
  rs: 'Rust Detected',
  sql: 'SQL Detected',
  bash: 'Shell Detected',
  json: 'JSON Detected',
  html: 'HTML Detected',
  css: 'CSS Detected',
};

export const StatusBar: React.FC = () => {
  const viewMode = useUiStore((s) => s.viewMode);
  const formatDocument = useEditorStore((s) => s.triggerFormatDocument);
  const rhythmPopoverOpen = useUiStore((s) => s.rhythmPopoverOpen);
  const rhythmTriggerRef = useRef<HTMLButtonElement | null>(null);

  const autoFormatEnabled = useEditorStore((s) => s.autoFormatEnabled);
  const pauseLocked = useEditorStore((s) => s.pauseLocked);
  const idleTimeoutMs = useEditorStore((s) => s.idleTimeoutMs);
  const isManualMode = useEditorStore((s) => s.isManualMode);
  const engineMode = useEditorStore((s) => s.engineMode);
  const detectedLanguage = useEditorStore((s) => s.detectedLanguage);
  const documentText = useEditorStore((s) => s.documentText);
  const wordCount = useEditorStore((s) => s.wordCount);
  const undoBanner = useEditorStore((s) => s.undoBanner);
  const statusNote = useEditorStore((s) => s.statusNote);
  const setUndoBannerHovered = useEditorStore((s) => s.setUndoBannerHovered);
  const triggerUndoFormat = useEditorStore((s) => s.triggerUndoFormat);

  const charCount = documentText.length;
  const readingTimeLabel =
    wordCount <= 0
      ? null
      : wordCount < 200
        ? '<1 min read'
        : `~${Math.max(1, Math.round(wordCount / 200))} min read`;

  const idleTimeoutSec = idleTimeoutMs / 1000;
  const delayLabel = Number.isInteger(idleTimeoutSec)
    ? `${idleTimeoutSec}s`
    : `${idleTimeoutSec.toFixed(1)}s`;

  const statusText = viewMode === 'raw' ? 'Raw · Manual' : pauseLocked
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

  const langBadge = detectedLanguage
    ? (LANG_LABELS[detectedLanguage.toLowerCase()] ?? `${detectedLanguage.toUpperCase()} Detected`)
    : 'Markdown';

  return (
    <>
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
          <button
            ref={rhythmTriggerRef}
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

          <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
            ·
          </span>
          <span>{engineLabel}</span>
          <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
            ·
          </span>
          <span>{langBadge}</span>
          <Button
            label="Format note"
            size="sm"
            variant="ghost"
            tooltip={`Format the entire Markdown note with ${engineLabel}`}
            clickAction={formatDocument}
          />
        </Stack>

        {/* Right cluster */}
        <Stack direction="horizontal" vAlign="center" gap={3}>
          {statusNote ? (
            <span
              role="status"
              aria-live="polite"
              style={{
                fontSize: 11,
                color: 'var(--state-paused)',
                whiteSpace: 'nowrap',
              }}
            >
              {statusNote}
            </span>
          ) : null}

          {undoBanner.visible ? (
            <span role="status" aria-live="polite" style={{ display: 'inline-flex' }}>
              <button
                type="button"
                onClick={() => triggerUndoFormat()}
                onMouseEnter={() => setUndoBannerHovered(true)}
                onMouseLeave={() => setUndoBannerHovered(false)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  height: 20,
                  padding: '0 8px',
                  borderRadius: 4,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--surface-active-item)',
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 11,
                  cursor: 'pointer',
                }}
              >
                <span>{undoBanner.message}</span>
                <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
                  ·
                </span>
                <span className="drift-mono" style={{ color: 'var(--text-secondary)' }}>
                  Ctrl+Z
                </span>
              </button>
            </span>
          ) : null}

          <Stack direction="horizontal" vAlign="center" gap={1.5}>
            <span
              className="drift-tabular"
              title={`${wordCount} ${wordCount === 1 ? 'word' : 'words'} · ${charCount.toLocaleString()} ${charCount === 1 ? 'character' : 'characters'}`}
              style={{ color: 'var(--text-secondary)' }}
            >
              {wordCount} {wordCount === 1 ? 'word' : 'words'}
            </span>
            {readingTimeLabel ? (
              <>
                <span aria-hidden="true" style={{ color: 'var(--text-tertiary)' }}>
                  ·
                </span>
                <span className="drift-tabular" style={{ color: 'var(--text-tertiary)' }}>
                  {readingTimeLabel}
                </span>
              </>
            ) : null}
          </Stack>
        </Stack>
      </footer>

      <RhythmPopover anchorRef={rhythmTriggerRef} />
    </>
  );
};
