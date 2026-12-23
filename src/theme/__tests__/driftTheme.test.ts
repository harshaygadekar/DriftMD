import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DRIFT_TOKENS, driftTheme } from '../driftTheme';
import { useEditorStore } from '../../store/editorStore';
import { useUiStore } from '../../store/uiStore';
import * as tauriIpc from '../../utils/tauriIpc';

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
      rhythmPopoverOpen: false,
      commandPaletteOpen: false,
      settingsOpen: false,
    });
  });

  it('toggles theme between dark and light', () => {
    useUiStore.getState().toggleTheme();
    expect(useUiStore.getState().themeMode).toBe('light');

    useUiStore.getState().toggleTheme();
    expect(useUiStore.getState().themeMode).toBe('dark');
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

  it('toggles sidebar and rhythm popover states', () => {
    useUiStore.getState().toggleSidebar();
    expect(useUiStore.getState().sidebarOpen).toBe(false);
    useUiStore.getState().toggleSidebar();
    expect(useUiStore.getState().sidebarOpen).toBe(true);

    useUiStore.getState().toggleRhythmPopover();
    expect(useUiStore.getState().rhythmPopoverOpen).toBe(true);
    useUiStore.getState().setRhythmPopoverOpen(false);
    expect(useUiStore.getState().rhythmPopoverOpen).toBe(false);
  });
});

describe('useEditorStore', () => {
  beforeEach(() => {
    useEditorStore.setState({
      idleTimeoutMs: 5000,
      autoFormatEnabled: true,
      pauseLocked: false,
      isManualMode: false,
      engineMode: 'local_instant',
      stripCodeComments: true,
      arrowsToTables: true,
      ollamaUrl: 'http://localhost:11434',
      ollamaModel: 'qwen2.5:3b',
      ollamaStatus: 'idle',
      detectedLanguage: null,
      languageHint: '',
      aiPolishRequestId: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults detectedLanguage to null for unlinked Markdown notes', () => {
    expect(useEditorStore.getState().detectedLanguage).toBeNull();
  });

  it('clamps idle timeout to 1..30 seconds and clears manual mode', () => {
    const saveSpy = vi.spyOn(tauriIpc, 'invokeSaveConfig').mockResolvedValue();

    useEditorStore.getState().setManualMode(true);
    expect(useEditorStore.getState().isManualMode).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ isManualMode: true }),
    );

    useEditorStore.getState().setIdleTimeoutSec(0.2);
    expect(useEditorStore.getState().idleTimeoutMs).toBe(1000);
    expect(useEditorStore.getState().isManualMode).toBe(false);

    useEditorStore.getState().setIdleTimeoutSec(45);
    expect(useEditorStore.getState().idleTimeoutMs).toBe(30000);
    expect(useEditorStore.getState().isManualMode).toBe(false);
  });

  it('hydrates and toggles manual mode cleanly', async () => {
    vi.spyOn(tauriIpc, 'invokeLoadConfig').mockResolvedValue({
      idleTimeoutMs: 10000,
      autoFormatEnabled: true,
      pauseLocked: false,
      isManualMode: true,
      engineMode: 'local_ollama',
      stripCodeComments: false,
      arrowsToTables: true,
      ollamaUrl: 'http://localhost:11435',
      ollamaModel: 'qwen2.5:7b',
    });

    await useEditorStore.getState().hydrateConfig();
    const state = useEditorStore.getState();
    expect(state.isManualMode).toBe(true);
    expect(state.idleTimeoutMs).toBe(10000);
    expect(state.engineMode).toBe('local_ollama');
    expect(state.getConversionConfig().isManualMode).toBe(true);
  });

  it('toggles pause lock state', () => {
    vi.spyOn(tauriIpc, 'invokeSaveConfig').mockResolvedValue();

    useEditorStore.getState().togglePauseLocked();
    expect(useEditorStore.getState().pauseLocked).toBe(true);

    useEditorStore.getState().togglePauseLocked();
    expect(useEditorStore.getState().pauseLocked).toBe(false);
  });

  it('checks Ollama status and updates ollamaStatus safely', async () => {
    const statusSpy = vi
      .spyOn(tauriIpc, 'invokeCheckOllamaStatus')
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    expect(useEditorStore.getState().ollamaStatus).toBe('idle');
    const online = await useEditorStore.getState().checkOllamaStatus();
    expect(online).toBe(true);
    expect(useEditorStore.getState().ollamaStatus).toBe('online');

    useEditorStore.getState().setOllamaUrl('http://localhost:11435');
    expect(useEditorStore.getState().ollamaStatus).toBe('idle');

    const offline = await useEditorStore.getState().checkOllamaStatus();
    expect(offline).toBe(false);
    expect(useEditorStore.getState().ollamaStatus).toBe('offline');
    expect(statusSpy).toHaveBeenCalledTimes(2);
  });

  it('increments aiPolishRequestId on triggerAiPolish', () => {
    expect(useEditorStore.getState().aiPolishRequestId).toBe(0);
    useEditorStore.getState().triggerAiPolish();
    expect(useEditorStore.getState().aiPolishRequestId).toBe(1);
    useEditorStore.getState().triggerAiPolish();
    expect(useEditorStore.getState().aiPolishRequestId).toBe(2);
  });
});
