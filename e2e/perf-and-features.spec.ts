import { expect, test, type Locator, type Page } from '@playwright/test';
import { trackErrors, waitForAppReady } from './helpers/assertions';
import {
  CSS,
  canvas,
  commandPalette,
  settingsDrawer,
  sidebar,
  splitView,
  statusBar,
  titlebar,
} from './helpers/selectors';
import {
  clearTauriCalls,
  DEFAULT_MOCK_FILES,
  DEFAULT_MOCK_WORKSPACE_ROOT,
  getTauriCalls,
  installTauriMock,
  type ConversionConfig,
} from './helpers/tauriMock';

const VIEWPORT = { width: 1440, height: 900 };

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[idx];
}

function generateRealisticNote(minLines = 2000): string {
  const lines: string[] = [
    '# Large Engineering Notebook (PERF-02 / PERF-04)',
    '',
    'This realistic multi-section note exercises scroll performance, decoration',
    'viewporting, and typing responsiveness across headings, prose, lists, tables,',
    'and fenced code blocks.',
    '',
  ];

  let section = 1;
  while (lines.length < minLines) {
    lines.push(`## Section ${section}: Parsing & Transformation Pipeline`);
    lines.push('');
    lines.push(
      `In iteration ${section}, call \`normalizeInput(raw)\` with \`trim()\` and ` +
        `\`replace(/\\s+/g, " ")\` before validating structured fields against the schema.`,
    );
    lines.push('');
    lines.push('### Checklist');
    lines.push('');
    lines.push(`- Normalize whitespace for record ${section}`);
    lines.push(`- Validate \`email\` and \`slug\` tokens with anchored regex`);
    lines.push(`- Emit deterministic Markdown AST output without side effects`);
    lines.push(`- Preserve nested code fences and GFM table column alignment`);
    lines.push('');
    lines.push('| Stage | Function | Complexity | Notes |');
    lines.push('| :--- | :--- | :--- | :--- |');
    lines.push(`| Lex ${section} | \`tokenize()\` | \`O(n)\` | Single linear scan |`);
    lines.push(`| Parse ${section} | \`buildAst()\` | \`O(n)\` | Tracks fence depth |`);
    lines.push(`| Render ${section} | \`emitHtml()\` | \`O(n)\` | Escapes raw URLs |`);
    lines.push('');
    lines.push('```ts');
    lines.push(`export function formatSection${section}(input: string): string {`);
    lines.push('  const cleaned = input.trim().replace(/\\s+/g, " ");');
    lines.push(`  return \`[section-${section}] \${cleaned}\`;`);
    lines.push('}');
    lines.push('```');
    lines.push('');
    section += 1;
  }

  return lines.join('\n');
}

function generateWordyNote(targetWords = 520): string {
  const words = [
    'calm',
    'writing',
    'workspace',
    'keeps',
    'notes',
    'structured',
    'local',
    'first',
    'markdown',
    'editor',
  ];
  const chunks: string[] = ['# Reading Time Calibration', ''];
  let count = 3;
  while (count < targetWords) {
    const sentence: string[] = [];
    for (let i = 0; i < 10 && count < targetWords; i++) {
      sentence.push(words[(count + i) % words.length]);
      count += 1;
    }
    chunks.push(sentence.join(' ') + '.');
    if (count % 50 === 0) chunks.push('');
  }
  return chunks.join('\n');
}

async function moveCursorAwayToSettle(page: Page): Promise<void> {
  const editor = page.locator(CSS.cmContent);
  const box = await editor.boundingBox();
  if (box) {
    await editor.click({ position: { x: 24, y: 18 } });
  } else {
    await editor.click();
  }
  await page.keyboard.press('Control+Home');
}

async function findScrollableTarget(page: Page): Promise<Locator> {
  // Prefer the inner scrollable container enclosing CodeMirror if present.
  const hasCmScrollerOverflow = await page.evaluate(() => {
    const el = document.querySelector('.cm-scroller');
    return !!el && el.scrollHeight > el.clientHeight + 20;
  });
  if (hasCmScrollerOverflow) {
    return page.locator('.cm-scroller').first();
  }
  return page.locator('main').first();
}

test.describe('CI Perf Baseline, Ollama Polish & New UX Features', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
  });

  test('OLLAMA-01: Ctrl+Shift+A and Command Palette polish invoke local_ollama with calm offline fallback', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await installTauriMock(page, {
      ollamaOnline: false,
      initialConfig: {
        engineMode: 'local_instant',
        idleTimeoutMs: 10000,
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'object-iteration.md').click();
    await expect(sidebar.activeFileItem(page)).toHaveText(/object-iteration\.md/);

    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Layer 2: Offline AI Polish Shortcut');

    await clearTauriCalls(page);
    await page.keyboard.press('Control+Shift+A');

    await expect
      .poll(
        async () => {
          const calls = await getTauriCalls(page, 'convert_block');
          return calls.find((c) => {
            const req = c.args?.req as { config?: ConversionConfig } | undefined;
            return req?.config?.engineMode === 'local_ollama';
          });
        },
        { timeout: 5000 },
      )
      .toBeTruthy();

    await expect(
      statusBar.root(page),
      'Offline Ollama fallback should surface a calm note in the StatusBar',
    ).toContainText(/Ollama offline|Local Instant/i);

    // Persisted engine mode stays Local Instant after one-shot AI polish.
    await expect(statusBar.engineLabel(page)).toHaveText('Local Instant');

    // Editor must remain responsive immediately after fallback.
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' responsive-after-fallback');
    await expect(editor).toContainText('responsive-after-fallback');

    // Verify Command Palette exposes "Preview heading with Local AI (Ollama)" and dispatches local_ollama.
    await clearTauriCalls(page);
    await page.keyboard.press('Control+k');
    await expect(commandPalette.root(page)).toBeVisible();
    await commandPalette.input(page).fill('Preview heading with Local AI');

    const polishOption = commandPalette.item(page, /Preview heading with Local AI \(Ollama\)/i);
    await expect(polishOption).toBeVisible();
    await polishOption.click();
    await expect(commandPalette.root(page)).toBeHidden();

    await expect
      .poll(
        async () => {
          const calls = await getTauriCalls(page, 'convert_block');
          return calls.find((c) => {
            const req = c.args?.req as { config?: ConversionConfig } | undefined;
            return req?.config?.engineMode === 'local_ollama';
          });
        },
        { timeout: 5000 },
      )
      .toBeTruthy();

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    errors.dispose();
  });

  test('OLLAMA-02: Ctrl+Shift+A with online Ollama invokes local_ollama and settles cleanly', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await installTauriMock(page, {
      ollamaOnline: true,
      initialConfig: {
        engineMode: 'local_instant',
        idleTimeoutMs: 10000,
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'object-iteration.md').click();

    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Layer 3: Online AI Polish Smoke Check');

    await clearTauriCalls(page);
    await page.keyboard.press('Control+Shift+A');

    await expect
      .poll(
        async () => {
          const calls = await getTauriCalls(page, 'convert_block');
          return calls.find((c) => {
            const req = c.args?.req as { config?: ConversionConfig } | undefined;
            return req?.config?.engineMode === 'local_ollama';
          });
        },
        { timeout: 5000 },
      )
      .toBeTruthy();

    await expect(statusBar.root(page)).not.toContainText(/Ollama offline/i);
    await expect(statusBar.engineLabel(page)).toHaveText('Local Instant');

    // Move away from the edited block so settled rendering is verified cleanly.
    await moveCursorAwayToSettle(page);
    await expect(editor).toContainText(/Online AI Polish Smoke Check/i);

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    errors.dispose();
  });

  test('PERF-01: Cold-start timing baseline stays responsive and renders editor under 3000ms', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await installTauriMock(page);

    const startWall = Date.now();
    await page.goto('/');
    await expect(page.locator(CSS.cmEditor)).toBeVisible({ timeout: 10_000 });
    const timeToEditorVisibleMs = Date.now() - startWall;

    const navTiming = await page.evaluate(() => {
      const entry = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (!entry) {
        return { domContentLoadedMs: 0, loadEventMs: 0, responseEndMs: 0 };
      }
      return {
        domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd - entry.startTime),
        loadEventMs: Math.round(entry.loadEventEnd - entry.startTime),
        responseEndMs: Math.round(entry.responseEnd - entry.startTime),
      };
    });

    console.log(
      `[PERF-01] Cold start — domContentLoaded=${navTiming.domContentLoadedMs}ms ` +
        `load=${navTiming.loadEventMs}ms responseEnd=${navTiming.responseEndMs}ms ` +
        `editorVisible=${timeToEditorVisibleMs}ms`,
    );

    expect(timeToEditorVisibleMs).toBeLessThan(3000);
    expect(navTiming.domContentLoadedMs).toBeLessThan(3000);
    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    errors.dispose();
  });

  test('PERF-02, PERF-04: 2,000-line realistic note scrolls smoothly and maintains <150ms in-browser keydown→rAF latency in Flow and Raw modes', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const longNote = generateRealisticNote(2000);
    const lineCount = longNote.split('\n').length;
    expect(lineCount).toBeGreaterThanOrEqual(2000);

    await installTauriMock(page, {
      files: {
        ...DEFAULT_MOCK_FILES,
        [`${DEFAULT_MOCK_WORKSPACE_ROOT}/long-note.md`]: longNote,
      },
      initialConfig: {
        autoFormatEnabled: false,
        idleTimeoutMs: 10000,
      },
    });
    await waitForAppReady(page, { url: '/' });
    await sidebar.openFolderBtn(page).click();

    const openStart = Date.now();
    await sidebar.fileItem(page, 'long-note.md').click();
    await expect(sidebar.activeFileItem(page)).toHaveText(/long-note\.md/);
    await expect(page.locator(CSS.cmContent)).toContainText('Large Engineering Notebook');
    const renderLatencyMs = Date.now() - openStart;
    console.log(`[PERF-02] Opened ${lineCount}-line note in ${renderLatencyMs}ms`);

    // Measure scroll progression & requestAnimationFrame delta stats across top/middle/bottom.
    const scroller = await findScrollableTarget(page);
    const scrollStats = await scroller.evaluate(async (el) => {
      const target = el as HTMLElement;
      const maxScroll = Math.max(0, target.scrollHeight - target.clientHeight);
      const stops = [0, Math.round(maxScroll * 0.5), maxScroll, Math.round(maxScroll * 0.25), 0];
      const deltas: number[] = [];
      let lastTs = performance.now();

      for (const top of stops) {
        target.scrollTop = top;
        for (let f = 0; f < 4; f++) {
          const ts = await new Promise<number>((resolve) =>
            requestAnimationFrame((t) => resolve(t)),
          );
          deltas.push(ts - lastTs);
          lastTs = ts;
        }
      }

      const sorted = [...deltas].sort((a, b) => a - b);
      const avg = deltas.reduce((sum, v) => sum + v, 0) / Math.max(1, deltas.length);
      return {
        scrollHeight: target.scrollHeight,
        clientHeight: target.clientHeight,
        maxScroll,
        frameCount: deltas.length,
        avgMs: Number(avg.toFixed(2)),
        p95Ms: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]?.toFixed(2) ?? 0),
        maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
      };
    });

    console.log(
      `[PERF-02] Scroll rAF stats — scrollHeight=${scrollStats.scrollHeight}px ` +
        `frames=${scrollStats.frameCount} avg=${scrollStats.avgMs}ms ` +
        `p95=${scrollStats.p95Ms}ms max=${scrollStats.maxMs}ms`,
    );

    expect(scrollStats.maxScroll).toBeGreaterThan(0);
    expect(scrollStats.maxMs).toBeLessThan(2000);

    const measureTypingRoundtrip = async (label: string, sample: string) => {
      const editor = page.locator(CSS.cmContent);
      await editor.click({ position: { x: 24, y: 24 } });
      await page.keyboard.press('Control+Home');
      await page.keyboard.press('End');

      await page.evaluate(() => {
        const w = window as unknown as {
          __driftPerfKeydown?: {
            samples: number[];
            pending: number;
            onKeyDown: (e: KeyboardEvent) => void;
          };
        };
        const state = {
          samples: [] as number[],
          pending: 0,
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
            const t0 = performance.now();
            state.pending += 1;
            requestAnimationFrame(() => {
              state.samples.push(performance.now() - t0);
              state.pending -= 1;
            });
          },
        };
        w.__driftPerfKeydown = state;
        document.addEventListener('keydown', state.onKeyDown, { capture: true });
      });

      await page.keyboard.type(sample, { delay: 16 });

      const samples = await page.evaluate(async () => {
        const w = window as unknown as {
          __driftPerfKeydown?: {
            samples: number[];
            pending: number;
            onKeyDown: (e: KeyboardEvent) => void;
          };
        };
        const state = w.__driftPerfKeydown;
        if (!state) return [];
        // Wait for any in-flight keystroke rAF callbacks to flush.
        for (let i = 0; i < 6 && state.pending > 0; i++) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        document.removeEventListener('keydown', state.onKeyDown, { capture: true });
        delete w.__driftPerfKeydown;
        return state.samples;
      });

      expect(samples.length, `${label} should capture a keydown→rAF sample per typed char`).toBe(
        sample.length,
      );
      const sorted = [...samples].sort((a, b) => a - b);
      const p50 = percentile(sorted, 50);
      const p95 = percentile(sorted, 95);
      const max = sorted[sorted.length - 1] ?? 0;
      console.log(
        `[PERF-04] In-browser keydown→rAF (${label}, n=${samples.length}) — ` +
          `p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms max=${max.toFixed(2)}ms`,
      );
      expect(p95, `${label} p95 in-browser keydown→rAF latency should be < 150ms`).toBeLessThan(
        150,
      );
    };

    await measureTypingRoundtrip('Flow', ' drift-perf-ok');

    await titlebar.viewModeRadio(page, 'Raw').click();
    await expect(canvas.rawEditorHost(page)).toBeVisible();
    await measureTypingRoundtrip('Raw', ' raw-perf-ok');

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    errors.dispose();
  });

  test('UX-01: Ctrl+B toggles sidebar cleanly without stealing focus inside Command Palette or Settings inputs', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    const aside = sidebar.root(page);
    await expect(aside).toBeVisible();
    await expect(aside).not.toHaveAttribute('aria-hidden', 'true');

    // Collapse via Ctrl+B
    await page.keyboard.press('Control+b');
    await expect(aside).toHaveAttribute('aria-hidden', 'true');

    // Expand via Ctrl+B
    await page.keyboard.press('Control+b');
    await expect(aside).not.toHaveAttribute('aria-hidden', 'true');
    await expect(aside).toBeVisible();

    // Must NOT toggle sidebar when focused inside Command Palette search input.
    await page.keyboard.press('Control+k');
    const paletteInput = commandPalette.input(page);
    await expect(paletteInput).toBeFocused();
    await page.keyboard.press('Control+b');
    await expect(aside).not.toHaveAttribute('aria-hidden', 'true');
    await expect(paletteInput).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(commandPalette.root(page)).toBeHidden();

    // Must NOT toggle sidebar when focused inside a Settings Drawer input.
    await titlebar.settingsTrigger(page).click();
    await expect(settingsDrawer.dialog(page)).toBeVisible();
    await settingsDrawer.engineRadio(page, 'Local AI (Ollama)').click();
    const ollamaInput = settingsDrawer.ollamaUrlInput(page);
    await ollamaInput.focus();
    await expect(ollamaInput).toBeFocused();
    await page.keyboard.press('Control+b');
    await expect(aside).not.toHaveAttribute('aria-hidden', 'true');
    await expect(ollamaInput).toBeFocused();
  });

  test('UX-02: Split View renders Shiki-highlighted source with tabular-nums line numbers and live Edit toggle', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'patterns.md').click();
    await titlebar.viewModeRadio(page, 'Split').click();

    const leftPane = splitView.leftPane(page);
    await expect(leftPane).toBeVisible();

    // Shiki syntax-highlighted output
    const shikiPre = leftPane.locator('.drift-split-shiki pre.shiki, pre.shiki');
    await expect(shikiPre.first()).toBeVisible({ timeout: 5000 });
    await expect(shikiPre.locator('span').first()).toBeVisible();

    // Tabular line numbers in left gutter
    const lineNum = leftPane.locator('.drift-tabular').first();
    await expect(lineNum).toBeVisible();
    const fontVariant = await lineNum.evaluate(
      (el) => window.getComputedStyle(el).fontVariantNumeric,
    );
    expect(fontVariant).toContain('tabular-nums');

    // Explicit opt-in sync section before source edits update the synced preview region.
    await leftPane.getByRole('button', { name: 'Insert synced section' }).click();

    // Toggle into Edit mode
    const editToggle = leftPane.getByRole('button', { name: /Edit source file/i });
    await expect(editToggle).toBeVisible();
    await expect(editToggle).toHaveAttribute('aria-pressed', 'false');
    await editToggle.click();

    const doneToggle = leftPane.getByRole('button', { name: /Finish editing source file/i });
    await expect(doneToggle).toHaveAttribute('aria-pressed', 'true');

    const sourceTextarea = leftPane.locator('textarea[aria-label="Edit linked source file"]');
    await expect(sourceTextarea).toBeVisible();

    const marker = 'Live Split Edit Marker Heading';
    const existing = await sourceTextarea.inputValue();
    await sourceTextarea.fill(`/*\nLayer 9: ${marker}\n*/\n\n${existing}`);

    // Right preview should update live after debounced conversion (~250ms).
    await expect(splitView.renderedPreview(page)).toContainText(marker, { timeout: 3000 });

    // Exit edit mode back to Shiki view
    await doneToggle.click();
    await expect(shikiPre.first()).toBeVisible();

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    errors.dispose();
  });

  test('UX-03: Tilde (~~~) and 4-backtick nested code fences render cleanly as code cards in Flow mode', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    const fenceDoc = [
      '# Fence Rendering Smoke Test',
      '',
      'Intro paragraph kept active after settling.',
      '',
      '~~~py',
      'def greet(name: str) -> str:',
      '    return f"hello {name}"',
      '~~~',
      '',
      '````markdown',
      'Nested example:',
      '```js',
      'console.log("nested fence works");',
      '```',
      '````',
      '',
    ].join('\n');

    await installTauriMock(page, {
      files: {
        ...DEFAULT_MOCK_FILES,
        [`${DEFAULT_MOCK_WORKSPACE_ROOT}/fences.md`]: fenceDoc,
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'fences.md').click();
    await moveCursorAwayToSettle(page);

    const cards = canvas.codeCards(page);
    await expect(cards).toHaveCount(2, { timeout: 5000 });
    await expect(cards.nth(0)).toContainText('def greet');
    await expect(cards.nth(1)).toContainText('```js');
    await expect(cards.nth(1)).toContainText('nested fence works');

    expect(errors.pageErrors).toEqual([]);
    expect(errors.consoleErrors).toEqual([]);
    errors.dispose();
  });

  test('UX-04: Sidebar file buttons expose full title tooltip and F2 triggers inline rename', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();

    const longName = 'class-static-inheritance.md';
    await expect(sidebar.fileItem(page, longName)).toHaveAttribute('title', longName);

    const targetName = 'object-iteration.md';
    const targetBtn = sidebar.fileItem(page, targetName);
    await expect(targetBtn).toHaveAttribute('title', targetName);

    await targetBtn.focus();
    await expect(targetBtn).toBeFocused();
    await clearTauriCalls(page);
    await page.keyboard.press('F2');

    const renameInput = sidebar.renameInput(page, targetName);
    await expect(renameInput).toBeVisible();
    await expect(renameInput).toBeFocused();

    await renameInput.fill('renamed-via-f2.md');
    await renameInput.press('Enter');

    await expect(sidebar.fileItem(page, 'renamed-via-f2.md')).toBeVisible();
    await expect
      .poll(async () => {
        const calls = await getTauriCalls(page, 'rename_or_delete_note');
        return calls.find((c) => c.args?.action === 'rename');
      })
      .toBeTruthy();
  });

  test('UX-05: StatusBar displays subtle reading time estimate alongside exact word count', async ({
    page,
  }) => {
    const wordyNote = generateWordyNote(520);
    await installTauriMock(page, {
      files: {
        ...DEFAULT_MOCK_FILES,
        [`${DEFAULT_MOCK_WORKSPACE_ROOT}/essay.md`]: wordyNote,
      },
    });
    await waitForAppReady(page, { url: '/' });

    // Existing exact word-count selector contract must keep passing.
    await expect(statusBar.wordCount(page)).toBeVisible();
    await expect(statusBar.root(page)).toContainText(/\bmin read\b/i);

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'essay.md').click();

    await expect(statusBar.wordCount(page)).toHaveText(/^\d+\s+words?$/);
    await expect(statusBar.root(page)).toContainText(/\b[2-9]\s*min read\b/i);
  });
});
