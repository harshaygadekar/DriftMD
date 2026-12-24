import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Drawer } from '@astryxdesign/core/Drawer';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@astryxdesign/core/SegmentedControl';
import { Slider } from '@astryxdesign/core/Slider';
import { Stack } from '@astryxdesign/core/Stack';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useEditorStore } from '../store/editorStore';
import {
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_SPLIT_RATIO,
  useUiStore,
} from '../store/uiStore';
import type { ThemeMode } from '../theme/driftTheme';

const DELAY_PRESETS: ReadonlyArray<{ label: string; value: number | 'manual' }> = [
  { label: '2s', value: 2 },
  { label: '5s', value: 5 },
  { label: '10s', value: 10 },
  { label: 'Manual', value: 'manual' },
];

const SHORTCUTS: ReadonlyArray<{ label: string; keys: string }> = [
  { label: 'Command Palette', keys: 'Ctrl+K' },
  { label: 'Toggle sidebar', keys: 'Ctrl+B' },
  { label: 'Flow / Split / Raw', keys: 'Ctrl+1 / 2 / 3' },
  { label: 'Pause Lock', keys: 'Ctrl+Shift+P' },
  { label: 'Force Convert Block', keys: 'Ctrl+Shift+Enter' },
  { label: 'Polish active block with Local AI', keys: 'Ctrl+Shift+A' },
  { label: 'Undo Last Format', keys: 'Ctrl+Z' },
  { label: 'Open Settings', keys: 'Ctrl+,' },
];

export const SettingsDrawer: React.FC = () => {
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const themeMode = useUiStore((s) => s.themeMode);
  const setThemeMode = useUiStore((s) => s.setThemeMode);
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const splitRatio = useUiStore((s) => s.splitRatio);
  const resetSidebarWidth = useUiStore((s) => s.resetSidebarWidth);
  const resetSplitRatio = useUiStore((s) => s.resetSplitRatio);

  const autoFormatEnabled = useEditorStore((s) => s.autoFormatEnabled);
  const setAutoFormatEnabled = useEditorStore((s) => s.setAutoFormatEnabled);
  const pauseLocked = useEditorStore((s) => s.pauseLocked);
  const setPauseLocked = useEditorStore((s) => s.setPauseLocked);
  const idleTimeoutMs = useEditorStore((s) => s.idleTimeoutMs);
  const isManualMode = useEditorStore((s) => s.isManualMode);
  const setIdleTimeoutSec = useEditorStore((s) => s.setIdleTimeoutSec);
  const setManualMode = useEditorStore((s) => s.setManualMode);
  const engineMode = useEditorStore((s) => s.engineMode);
  const setEngineMode = useEditorStore((s) => s.setEngineMode);
  const ollamaUrl = useEditorStore((s) => s.ollamaUrl);
  const setOllamaUrl = useEditorStore((s) => s.setOllamaUrl);
  const ollamaModel = useEditorStore((s) => s.ollamaModel);
  const setOllamaModel = useEditorStore((s) => s.setOllamaModel);
  const ollamaStatus = useEditorStore((s) => s.ollamaStatus);
  const checkOllamaStatus = useEditorStore((s) => s.checkOllamaStatus);
  const stripCodeComments = useEditorStore((s) => s.stripCodeComments);
  const setStripCodeComments = useEditorStore((s) => s.setStripCodeComments);
  const arrowsToTables = useEditorStore((s) => s.arrowsToTables);
  const setArrowsToTables = useEditorStore((s) => s.setArrowsToTables);

  useEffect(() => {
    if (!settingsOpen) return;
    const timer = window.setTimeout(() => {
      void checkOllamaStatus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [settingsOpen, ollamaUrl, checkOllamaStatus]);

  const idleTimeoutSec = idleTimeoutMs / 1000;

  const readoutText = isManualMode
    ? 'Manual'
    : Number.isInteger(idleTimeoutSec)
      ? `${idleTimeoutSec}s`
      : `${idleTimeoutSec.toFixed(1)}s`;

  const hasCustomLayout =
    sidebarWidth !== DEFAULT_SIDEBAR_WIDTH || splitRatio !== DEFAULT_SPLIT_RATIO;

  const ollamaStatusLabel =
    ollamaStatus === 'online'
      ? 'Ollama online'
      : ollamaStatus === 'offline'
        ? 'Ollama offline — falling back to Local Instant'
        : ollamaStatus === 'checking'
          ? 'Checking Ollama status…'
          : 'Ollama status not checked';

  const ollamaStatusDotColor =
    ollamaStatus === 'online'
      ? 'var(--accent-sage)'
      : ollamaStatus === 'offline'
        ? 'var(--state-paused)'
        : 'var(--text-tertiary)';

  return (
    <Drawer
      isOpen={settingsOpen}
      onOpenChange={setSettingsOpen}
      label="DriftMD Settings"
      side="end"
      width={510}
      padding={0}
      purpose="info"
    >
      <Layout
        height="fill"
        header={
          <header
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: 12,
              padding: '16px 14px 14px 20px',
              borderBottom: '1px solid var(--border-subtle)',
              background: 'var(--surface-popover)',
              flexShrink: 0,
            }}
          >
            <Stack direction="vertical" gap={1} style={{ minWidth: 0 }}>
              <h2
                style={{
                  margin: 0,
                  fontSize: '1.5rem',
                  fontWeight: 600,
                  lineHeight: 1.3,
                  color: 'var(--text-primary)',
                }}
              >
                Settings
              </h2>
              <span
                style={{
                  fontSize: 12.5,
                  lineHeight: 1.4,
                  color: 'var(--text-secondary)',
                }}
              >
                Local-first preferences and auto-format rhythm
              </span>
              <nav className="drift-settings-nav" aria-label="Settings sections">
                {['Appearance', 'Rhythm', 'Engine', 'Keys'].map((section) => (
                  <Button key={section} size="sm" variant="ghost" label={section}
                    onClick={() => {
                      const target = document.getElementById('settings-' + section);
                      target?.focus({ preventScroll: true });
                      target?.scrollIntoView({ block: 'start' });
                    }} />
                ))}
              </nav>
            </Stack>
            <IconButton
              label="Close settings"
              icon={<X size={15} strokeWidth={1.75} />}
              variant="ghost"
              size="sm"
              onClick={() => setSettingsOpen(false)}
            />
          </header>
        }
        content={
          <LayoutContent padding={4} isScrollable>
            <Stack
              direction="vertical"
              gap={5}
              style={{ color: 'var(--text-primary)', paddingBottom: 16 }}
            >
              {/* 1. Appearance & Workspace Layout */}
              <Stack className="drift-preference" id="settings-Appearance" tabIndex={-1} direction="vertical" gap={3}>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    letterSpacing: '0.03em',
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  Appearance & Layout
                </span>

                <Stack direction="vertical" gap={1.5}>
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                    Surface theme
                  </span>
                  <SegmentedControl
                    value={themeMode}
                    onChange={(next) => setThemeMode(next as ThemeMode)}
                    label="Surface theme"
                    size="sm"
                    layout="fill"
                  >
                    <SegmentedControlItem value="dark" label="Dark Stone" />
                    <SegmentedControlItem value="light" label="Warm Stone Paper" />
                  </SegmentedControl>
                </Stack>

                <Stack direction="horizontal" hAlign="between" vAlign="center" gap={2}>
                  <Stack direction="vertical" gap={0.5}>
                    <span style={{ fontSize: 12.5, color: 'var(--text-primary)' }}>
                      Panel proportions
                    </span>
                    <span
                      className="drift-tabular"
                      style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}
                    >
                      Sidebar {sidebarWidth}px · Split {Math.round(splitRatio)}% /{' '}
                      {Math.round(100 - splitRatio)}%
                    </span>
                  </Stack>
                  <Button
                    label="Reset"
                    variant="secondary"
                    size="sm"
                    isDisabled={!hasCustomLayout}
                    onClick={() => {
                      resetSidebarWidth();
                      resetSplitRatio();
                    }}
                  />
                </Stack>
              </Stack>


              {/* 2. Auto-Format Rhythm */}
              <Stack className="drift-preference" id="settings-Rhythm" tabIndex={-1} direction="vertical" gap={3}>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    letterSpacing: '0.03em',
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  Auto-Format Rhythm
                </span>

                <Stack direction="horizontal" hAlign="between" vAlign="center">
                  <span style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                    Auto-format on pause
                  </span>
                  <Switch
                    label="Auto-format on pause"
                    isLabelHidden
                    size="sm"
                    value={autoFormatEnabled}
                    onChange={(checked) => setAutoFormatEnabled(checked)}
                  />
                </Stack>

                <Stack direction="horizontal" hAlign="between" vAlign="center">
                  <span style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                    Pause Lock
                  </span>
                  <Switch
                    label="Pause Lock"
                    isLabelHidden
                    size="sm"
                    value={pauseLocked}
                    onChange={(checked) => setPauseLocked(checked)}
                  />
                </Stack>

                <Stack direction="vertical" gap={2}>
                  <Stack direction="horizontal" hAlign="between" vAlign="center">
                    <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      Idle pause delay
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
                    label="Idle pause delay in seconds"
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
              </Stack>


              {/* 3. Conversion Engine */}
              <Stack className="drift-preference" id="settings-Engine" tabIndex={-1} direction="vertical" gap={3}>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    letterSpacing: '0.03em',
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  Conversion Engine
                </span>

                <SegmentedControl
                  value={engineMode}
                  onChange={(next) =>
                    setEngineMode(next as 'local_instant' | 'local_ollama')
                  }
                  label="Conversion engine"
                  size="sm"
                  layout="fill"
                >
                  <SegmentedControlItem value="local_instant" label="Local Instant (<10ms)" />
                  <SegmentedControlItem value="local_ollama" label="Local AI (Ollama)" />
                </SegmentedControl>

                {engineMode === 'local_ollama' ? (
                  <Stack direction="vertical" gap={3}>
                    <TextInput
                      label="Ollama endpoint"
                      size="sm"
                      width="100%"
                      value={ollamaUrl}
                      onChange={(val) => setOllamaUrl(val)}
                      placeholder="http://localhost:11434"
                    />
                    <TextInput
                      label="Model name"
                      size="sm"
                      width="100%"
                      value={ollamaModel}
                      onChange={(val) => setOllamaModel(val)}
                      placeholder="qwen2.5:3b"
                    />
                  </Stack>
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    Deterministic offline Rust heuristic converter. Falls back here automatically if
                    Ollama is unreachable.
                  </span>
                )}

                <Stack
                  direction="horizontal"
                  hAlign="between"
                  vAlign="center"
                  gap={2}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: 'var(--surface-hover)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <Stack
                    direction="horizontal"
                    vAlign="center"
                    gap={2}
                    style={{ minWidth: 0, flex: 1 }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: ollamaStatusDotColor,
                        flexShrink: 0,
                      }}
                    />
                    <span
                      role="status"
                      aria-live="polite"
                      style={{
                        fontSize: 11.5,
                        color: 'var(--text-secondary)',
                        lineHeight: 1.35,
                      }}
                    >
                      {ollamaStatusLabel}
                    </span>
                  </Stack>
                  <Button
                    label="Check status"
                    variant="secondary"
                    size="sm"
                    isLoading={ollamaStatus === 'checking'}
                    onClick={() => void checkOllamaStatus()}
                  />
                </Stack>
              </Stack>


              {/* 4. Keyboard Shortcuts */}
              <Stack className="drift-preference" id="settings-Keys" tabIndex={-1} direction="vertical" gap={2}>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    letterSpacing: '0.03em',
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  Keyboard Shortcuts
                </span>

                <Stack direction="vertical" gap={1.5}>
                  {SHORTCUTS.map((shortcut) => (
                    <Stack
                      key={shortcut.label}
                      direction="horizontal"
                      hAlign="between"
                      vAlign="center"
                      style={{ fontSize: 12.5 }}
                    >
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {shortcut.label}
                      </span>
                      <span
                        className="drift-mono"
                        style={{
                          fontSize: 11,
                          color: 'var(--text-primary)',
                          background: 'var(--surface-hover)',
                          border: '1px solid var(--border-subtle)',
                          borderRadius: 4,
                          padding: '1px 6px',
                        }}
                      >
                        {shortcut.keys}
                      </span>
                    </Stack>
                  ))}
                </Stack>
              </Stack>
            </Stack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider padding={3}>
            <Stack direction="horizontal" hAlign="end" vAlign="center" width="100%">
              <Button
                label="Done"
                variant="secondary"
                size="sm"
                onClick={() => setSettingsOpen(false)}
              />
            </Stack>
          </LayoutFooter>
        }
      />
    </Drawer>
  );
};
