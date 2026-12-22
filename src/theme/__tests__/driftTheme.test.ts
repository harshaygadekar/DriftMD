import { beforeEach, describe, expect, it } from 'vitest';
import { DRIFT_TOKENS, driftTheme } from '../driftTheme';
import { useUiStore } from '../../store/uiStore';

describe('driftTheme & DRIFT_TOKENS', () => {
  it('matches exact dark stone palette values from design.md', () => {
    expect(DRIFT_TOKENS.dark.shell).toBe('#141413');
    expect(DRIFT_TOKENS.dark.canvas).toBe('#191918');
    expect(DRIFT_TOKENS.dark.rawBlock).toBe('#20201E');
    expect(DRIFT_TOKENS.dark.popover).toBe('#1E1E1C');
    expect(DRIFT_TOKENS.dark.borderRaw).toBe('#2E2E2B');
    expect(DRIFT_TOKENS.dark.textPrimary).toBe('#ECEAE4');
    expect(DRIFT_TOKENS.dark.textSecondary).toBe('#8E8B82');
    expect(DRIFT_TOKENS.dark.textTertiary).toBe('#636059');
    expect(DRIFT_TOKENS.dark.accent).toBe('#6EA89E');
    expect(DRIFT_TOKENS.dark.statePaused).toBe('#C9A66B');
    expect(DRIFT_TOKENS.dark.stateDanger).toBe('#CF6A63');
  });

  it('matches exact warm stone paper light palette values from design.md', () => {
    expect(DRIFT_TOKENS.light.shell).toBe('#EFECE4');
    expect(DRIFT_TOKENS.light.canvas).toBe('#F7F5F0');
    expect(DRIFT_TOKENS.light.rawBlock).toBe('#F0EDE6');
    expect(DRIFT_TOKENS.light.popover).toBe('#FAF8F4');
    expect(DRIFT_TOKENS.light.borderRaw).toBe('#DFDCD3');
    expect(DRIFT_TOKENS.light.textPrimary).toBe('#1F1E1B');
    expect(DRIFT_TOKENS.light.textSecondary).toBe('#737068');
    expect(DRIFT_TOKENS.light.textTertiary).toBe('#9E9A90');
    expect(DRIFT_TOKENS.light.accent).toBe('#3E7A70');
    expect(DRIFT_TOKENS.light.statePaused).toBe('#9E7838');
    expect(DRIFT_TOKENS.light.stateDanger).toBe('#B84A43');
  });

  it('contains zero gradients in light mode tokens', () => {
    for (const value of Object.values(DRIFT_TOKENS.light)) {
      expect(value.toLowerCase()).not.toContain('gradient');
    }
  });

  it('defines driftTheme extending stoneTheme with name drift-stone', () => {
    expect(driftTheme.name).toBe('drift-stone');
    expect(driftTheme.tokens['--color-accent']).toBe('light-dark(#3E7A70, #6EA89E)');
    expect(driftTheme.tokens['--color-background-surface']).toBe('light-dark(#F7F5F0, #191918)');
  });
});

describe('useUiStore', () => {
  beforeEach(() => {
    useUiStore.setState({
      themeMode: 'dark',
      sidebarOpen: true,
      sidebarWidth: 230,
      splitRatio: 48,
      isWindowMaximized: false,
      viewMode: 'flow',
      activeFileId: 'patterns',
      rhythmPopoverOpen: false,
      commandPaletteOpen: false,
      settingsOpen: false,
      autoFormatEnabled: true,
      pauseLocked: false,
      idleTimeoutSec: 5,
      isManualMode: false,
      engineMode: 'local_instant',
      ollamaUrl: 'http://localhost:11434',
      ollamaModel: 'qwen2.5:3b',
      stripCodeComments: true,
      arrowsToTables: true,
      undoChipVisible: true,
      undoCount: 0,
      settlingRemainingSec: 2,
    });
  });

  it('toggles theme between dark and light', () => {
    useUiStore.getState().toggleTheme();
    expect(useUiStore.getState().themeMode).toBe('light');

    useUiStore.getState().toggleTheme();
    expect(useUiStore.getState().themeMode).toBe('dark');
  });

  it('clamps idle timeout to 1..30 seconds and clears manual mode', () => {
    useUiStore.getState().setManualMode();
    expect(useUiStore.getState().isManualMode).toBe(true);

    useUiStore.getState().setIdleTimeoutSec(0.2);
    expect(useUiStore.getState().idleTimeoutSec).toBe(1);
    expect(useUiStore.getState().isManualMode).toBe(false);

    useUiStore.getState().setIdleTimeoutSec(45);
    expect(useUiStore.getState().idleTimeoutSec).toBe(30);
    expect(useUiStore.getState().isManualMode).toBe(false);
  });

  it('switches to manual mode', () => {
    useUiStore.getState().setManualMode();
    expect(useUiStore.getState().isManualMode).toBe(true);
  });

  it('auto-collapses sidebar in split view below 1360px', () => {
    useUiStore.getState().setViewMode('split', 1280);
    expect(useUiStore.getState().viewMode).toBe('split');
    expect(useUiStore.getState().sidebarOpen).toBe(false);
  });

  it('keeps sidebar open in split view at or above 1360px', () => {
    useUiStore.getState().setViewMode('split', 1440);
    expect(useUiStore.getState().viewMode).toBe('split');
    expect(useUiStore.getState().sidebarOpen).toBe(true);
  });

  it('toggles pause lock state', () => {
    useUiStore.getState().togglePauseLocked();
    expect(useUiStore.getState().pauseLocked).toBe(true);

    useUiStore.getState().togglePauseLocked();
    expect(useUiStore.getState().pauseLocked).toBe(false);
  });

  it('clamps sidebar width between 180px and 340px and resets to 230px', () => {
    useUiStore.getState().setSidebarWidth(120);
    expect(useUiStore.getState().sidebarWidth).toBe(180);

    useUiStore.getState().setSidebarWidth(460);
    expect(useUiStore.getState().sidebarWidth).toBe(340);

    useUiStore.getState().setSidebarWidth(275.6);
    expect(useUiStore.getState().sidebarWidth).toBe(276);

    useUiStore.getState().resetSidebarWidth();
    expect(useUiStore.getState().sidebarWidth).toBe(230);
  });

  it('clamps split ratio between 30% and 70% and resets to 48%', () => {
    useUiStore.getState().setSplitRatio(12);
    expect(useUiStore.getState().splitRatio).toBe(30);

    useUiStore.getState().setSplitRatio(88);
    expect(useUiStore.getState().splitRatio).toBe(70);

    useUiStore.getState().setSplitRatio(55.44);
    expect(useUiStore.getState().splitRatio).toBe(55.4);

    useUiStore.getState().resetSplitRatio();
    expect(useUiStore.getState().splitRatio).toBe(48);
  });
});
