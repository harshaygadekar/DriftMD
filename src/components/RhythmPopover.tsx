import React from 'react';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Popover } from '@astryxdesign/core/Popover';
import { Slider } from '@astryxdesign/core/Slider';
import { Stack } from '@astryxdesign/core/Stack';
import { Switch } from '@astryxdesign/core/Switch';
import { useEditorStore } from '../store/editorStore';
import { useUiStore } from '../store/uiStore';

const DELAY_PRESETS: ReadonlyArray<{ label: string; value: number | 'manual' }> = [
  { label: '2s', value: 2 },
  { label: '5s', value: 5 },
  { label: '10s', value: 10 },
  { label: 'Manual', value: 'manual' },
];

interface RhythmPopoverProps {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
}

export const RhythmPopover: React.FC<RhythmPopoverProps> = ({ anchorRef }) => {
  const rhythmPopoverOpen = useUiStore((s) => s.rhythmPopoverOpen);
  const setRhythmPopoverOpen = useUiStore((s) => s.setRhythmPopoverOpen);
  const autoFormatEnabled = useEditorStore((s) => s.autoFormatEnabled);
  const setAutoFormatEnabled = useEditorStore((s) => s.setAutoFormatEnabled);
  const idleTimeoutMs = useEditorStore((s) => s.idleTimeoutMs);
  const isManualMode = useEditorStore((s) => s.isManualMode);
  const setIdleTimeoutSec = useEditorStore((s) => s.setIdleTimeoutSec);
  const setManualMode = useEditorStore((s) => s.setManualMode);
  const engineMode = useEditorStore((s) => s.engineMode);
  const setEngineMode = useEditorStore((s) => s.setEngineMode);
  const stripCodeComments = useEditorStore((s) => s.stripCodeComments);
  const setStripCodeComments = useEditorStore((s) => s.setStripCodeComments);
  const arrowsToTables = useEditorStore((s) => s.arrowsToTables);
  const setArrowsToTables = useEditorStore((s) => s.setArrowsToTables);

  const idleTimeoutSec = idleTimeoutMs / 1000;

  const readoutText = isManualMode
    ? 'Manual'
    : Number.isInteger(idleTimeoutSec)
      ? `${idleTimeoutSec}s`
      : `${idleTimeoutSec.toFixed(1)}s`;

  const popoverBody = (
    <section
      aria-label="Auto-Format Rhythm settings"
      style={{
        width: 288,
        padding: 14,
        marginBottom: 8,
        borderRadius: 10,
        background: 'var(--surface-popover)',
        border: '1px solid var(--border-strong)',
        boxShadow: 'var(--shadow-popover)',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        color: 'var(--text-primary)',
      }}
    >
      {/* 1. Header + Active Switch */}
      <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
          Auto-Format Rhythm
        </span>
        <Stack direction="horizontal" vAlign="center" gap={2}>
          <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
            Active
          </span>
          <Switch
            label="Active"
            isLabelHidden
            size="sm"
            value={autoFormatEnabled}
            onChange={(checked) => setAutoFormatEnabled(checked)}
          />
        </Stack>
      </Stack>

      <span
        aria-hidden="true"
        style={{ height: 1, background: 'var(--border-subtle)', width: '100%' }}
      />

      {/* 2. Pause Delay + Slider + 4-col presets */}
      <Stack direction="vertical" gap={2}>
        <Stack direction="horizontal" hAlign="between" vAlign="center">
          <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Pause delay
          </span>
          <span
            className="drift-tabular drift-mono"
            style={{
              fontSize: 12,
              fontWeight: 500,
              color:
                !autoFormatEnabled || isManualMode
                  ? 'var(--text-tertiary)'
                  : 'var(--accent-sage)',
            }}
          >
            {readoutText}
          </span>
        </Stack>

        <Slider
          label="Pause delay in seconds"
          isLabelHidden
          valueDisplay="none"
          min={1}
          max={30}
          step={0.5}
          width="100%"
          isDisabled={isManualMode || !autoFormatEnabled}
          value={idleTimeoutSec}
          onChange={(val: number | [number, number]) => {
            if (typeof val === 'number') setIdleTimeoutSec(val);
          }}
        />

        <span
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: 6,
            marginTop: 2,
          }}
        >
          {DELAY_PRESETS.map((preset) => {
            const isSelected =
              preset.value === 'manual'
                ? isManualMode
                : !isManualMode && idleTimeoutSec === preset.value;
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  if (preset.value === 'manual') {
                    setManualMode();
                  } else {
                    setIdleTimeoutSec(preset.value);
                  }
                }}
                style={{
                  height: 26,
                  padding: '0 6px',
                  borderRadius: 6,
                  border: isSelected
                    ? '1px solid var(--accent-sage-border)'
                    : '1px solid var(--border-subtle)',
                  background: isSelected
                    ? 'var(--accent-sage-soft)'
                    : 'var(--surface-hover)',
                  color: isSelected
                    ? 'var(--accent-sage)'
                    : 'var(--text-secondary)',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 11.5,
                  fontWeight: isSelected ? 500 : 400,
                  cursor: 'pointer',
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </span>
      </Stack>

      <span
        aria-hidden="true"
        style={{ height: 1, background: 'var(--border-subtle)', width: '100%' }}
      />

      {/* 3. Conversion Engine 2-column selector */}
      <Stack direction="vertical" gap={2}>
        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
          Conversion engine
        </span>
        <span
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 8,
          }}
        >
          <button
            type="button"
            aria-pressed={engineMode === 'local_instant'}
            onClick={() => setEngineMode('local_instant')}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 2,
              padding: '8px 10px',
              borderRadius: 7,
              border:
                engineMode === 'local_instant'
                  ? '1px solid var(--accent-sage-border)'
                  : '1px solid var(--border-subtle)',
              background:
                engineMode === 'local_instant'
                  ? 'var(--accent-sage-soft)'
                  : 'var(--surface-hover)',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color:
                  engineMode === 'local_instant'
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)',
              }}
            >
              Local Instant
            </span>
            <span
              className="drift-mono"
              style={{
                fontSize: 10.5,
                color:
                  engineMode === 'local_instant'
                    ? 'var(--accent-sage)'
                    : 'var(--text-tertiary)',
              }}
            >
              &lt;10ms
            </span>
          </button>

          <button
            type="button"
            aria-pressed={engineMode === 'local_ollama'}
            onClick={() => setEngineMode('local_ollama')}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 2,
              padding: '8px 10px',
              borderRadius: 7,
              border:
                engineMode === 'local_ollama'
                  ? '1px solid var(--accent-sage-border)'
                  : '1px solid var(--border-subtle)',
              background:
                engineMode === 'local_ollama'
                  ? 'var(--accent-sage-soft)'
                  : 'var(--surface-hover)',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color:
                  engineMode === 'local_ollama'
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)',
              }}
            >
              Local AI
            </span>
            <span
              className="drift-mono"
              style={{
                fontSize: 10.5,
                color:
                  engineMode === 'local_ollama'
                    ? 'var(--accent-sage)'
                    : 'var(--text-tertiary)',
              }}
            >
              Ollama
            </span>
          </button>
        </span>
      </Stack>

      <span
        aria-hidden="true"
        style={{ height: 1, background: 'var(--border-subtle)', width: '100%' }}
      />

      {/* 4. Rules Checkboxes */}
      <Stack direction="vertical" gap={2}>
        <CheckboxInput
          label="Auto-strip /* */ comments"
          size="sm"
          value={stripCodeComments}
          onChange={(checked) => setStripCodeComments(checked)}
        />
        <CheckboxInput
          label="Convert -> arrows to tables"
          size="sm"
          value={arrowsToTables}
          onChange={(checked) => setArrowsToTables(checked)}
        />
      </Stack>
    </section>
  );

  return (
    <Popover
      anchorRef={anchorRef as React.RefObject<HTMLElement>}
      content={popoverBody}
      placement="above"
      alignment="start"
      isOpen={rhythmPopoverOpen}
      onOpenChange={setRhythmPopoverOpen}
      width={288}
      padding={0}
      label="Auto-Format Rhythm"
      hasCloseButton={false}
      hasLightDismiss
      hasEscapeDismiss
    />
  );
};
