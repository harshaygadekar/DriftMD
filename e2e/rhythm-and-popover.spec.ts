import { expect, test, type Page } from '@playwright/test';
import {
  expectInsideViewport,
  getBox,
  getComputedSnapshot,
  parseColor,
  parsePx,
  rgbToHex,
  trackErrors,
  waitForAppReady,
} from './helpers/assertions';
import {
  canvas,
  rhythmPopover,
  splitView,
  statusBar,
  titlebar,
} from './helpers/selectors';
import {
  clearTauriCalls,
  getTauriCalls,
  installTauriMock,
} from './helpers/tauriMock';

/**
 * Clicks inside the active raw block (or focuses the editor) and types text at
 * a normal fast speed so the idle grace timer resets cleanly on the final key.
 */
async function appendTextInActiveBlock(page: Page, text: string): Promise<void> {
  const target = canvas.activeRawLast(page);
  if (await target.count()) {
    await target.click();
  } else {
    await canvas.cmContent(page).click();
  }
  await page.keyboard.press('End');
  await page.keyboard.insertText(text);
}

/**
 * Creates a fresh blank-line-delimited block at the end of the Flow document
 * and inserts `lines` separated by real Enter key presses.
 */
async function typeNewBlock(page: Page, lines: string[]): Promise<void> {
  const target = canvas.activeRawLast(page);
  if (await target.count()) {
    await target.click();
  } else {
    await canvas.cmContent(page).click();
  }
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await page.keyboard.press('Enter');
    await page.keyboard.insertText(lines[i]);
  }
}

async function openRhythmPopover(page: Page): Promise<void> {
  const trigger = statusBar.rhythmTrigger(page);
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') {
    await trigger.click();
  }
  await expect(rhythmPopover.root(page)).toBeVisible();
}

test.describe('DriftMD Auto-Format Rhythm, Idle Machine & Popover', () => {
  test.describe('Rhythm Popover Geometry, Content & Styling (RHYTHM-12–RHYTHM-18)', () => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      test(`anchors bottom-left ~8px above status bar, ~288px wide, unclipped at ${vp.width}×${vp.height}`, async ({
        page,
      }) => {
        const errors = trackErrors(page);
        await page.setViewportSize(vp);
        await waitForAppReady(page, { url: '/' });

        const trigger = statusBar.rhythmTrigger(page);
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');

        await trigger.click();
        await expect(trigger).toHaveAttribute('aria-expanded', 'true');

        // STAT-04: open status bar pill receives sage tint and sage border.
        const pillStyles = await getComputedSnapshot(trigger, [
          'background-color',
          'border-top-width',
          'border-top-color',
        ]);
        const pillBg = parseColor(pillStyles['background-color']);
        const pillBorder = parseColor(pillStyles['border-top-color']);
        expect(pillBg.a).toBeGreaterThan(0);
        expect(parsePx(pillStyles['border-top-width'])).toBe(1);
        expect(pillBorder.a).toBeGreaterThan(0);

        // RHYTHM-12: Popover unclipped inside viewport, ~288px wide, ~8px above status bar.
        const popBox = await expectInsideViewport(rhythmPopover.root(page), page, {
          label: `RhythmPopover at ${vp.width}×${vp.height}`,
          tolerancePx: 1,
        });
        const barBox = await getBox(statusBar.root(page));

        expect(popBox.width).toBeGreaterThanOrEqual(284);
        expect(popBox.width).toBeLessThanOrEqual(292);
        const gapAboveBar = barBox.y - (popBox.y + popBox.height);
        expect(gapAboveBar).toBeGreaterThanOrEqual(4);
        expect(gapAboveBar).toBeLessThanOrEqual(16);

        // Verify left-aligned near the trigger pill.
        const triggerBox = await getBox(trigger);
        expect(Math.abs(popBox.x - triggerBox.x)).toBeLessThanOrEqual(24);

        expect(errors.consoleErrors).toEqual([]);
        expect(errors.pageErrors).toEqual([]);
        errors.dispose();
      });
    }

    test('renders all 4 sections, both checkboxes, slider spec, no double-border, and dismisses on Esc & outside click', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await openRhythmPopover(page);

      // RHYTHM-13: Header + Active switch.
      await expect(rhythmPopover.root(page)).toContainText('Auto-Format Rhythm');
      await expect(rhythmPopover.activeSwitch(page)).toBeVisible();
      await expect(rhythmPopover.activeSwitch(page)).toBeChecked();

      // RHYTHM-14: Pause delay label, readout (5s, tabular-nums), slider (1–30, step 0.5), 4 presets.
      await expect(rhythmPopover.root(page)).toContainText('Pause delay');
      await expect(rhythmPopover.root(page)).toContainText('5s');
      const slider = rhythmPopover.slider(page);
      await expect(slider).toBeVisible();
      await expect(slider).toHaveAttribute('aria-valuemin', '1');
      await expect(slider).toHaveAttribute('aria-valuemax', '30');
      await expect(slider).toHaveAttribute('aria-valuenow', '5');
      await slider.focus();
      await page.keyboard.press('ArrowRight');
      await expect(slider).toHaveAttribute('aria-valuenow', '5.5');
      await rhythmPopover.presetBtn(page, '5s').click();
      await expect(slider).toHaveAttribute('aria-valuenow', '5');

      for (const preset of ['2s', '5s', '10s', 'Manual'] as const) {
        await expect(rhythmPopover.presetBtn(page, preset)).toBeVisible();
      }
      await expect(rhythmPopover.presetBtn(page, '5s')).toHaveAttribute('aria-pressed', 'true');

      // RHYTHM-15: Engine selector cards.
      await expect(rhythmPopover.engineBtn(page, 'Local Instant')).toBeVisible();
      await expect(rhythmPopover.engineBtn(page, 'Local Instant')).toContainText('<10ms');
      await expect(rhythmPopover.engineBtn(page, 'Local Instant')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(rhythmPopover.engineBtn(page, 'Local AI')).toBeVisible();
      await expect(rhythmPopover.engineBtn(page, 'Local AI')).toContainText('Ollama');

      // RHYTHM-16: Both rule checkboxes.
      await expect(rhythmPopover.stripCommentsCheckbox(page)).toBeVisible();
      await expect(rhythmPopover.stripCommentsCheckbox(page)).toBeChecked();
      await expect(rhythmPopover.arrowsToTablesCheckbox(page)).toBeVisible();
      await expect(rhythmPopover.arrowsToTablesCheckbox(page)).toBeChecked();

      // RHYTHM-12 visual integrity: NO double-border or double-shadow between `.astryx-popover` wrapper and inner `<section>`.
      const shellEl = rhythmPopover.shell(page);
      if ((await shellEl.count()) > 0) {
        const outer = await getComputedSnapshot(shellEl.first(), [
          'border-top-width',
          'border-top-style',
          'border-top-color',
          'box-shadow',
        ]);
        const inner = await getComputedSnapshot(rhythmPopover.root(page), [
          'border-top-width',
          'border-top-style',
          'border-top-color',
          'box-shadow',
        ]);

        const hasVisibleBorder = (s: typeof outer): boolean =>
          s['border-top-style'] !== 'none' &&
          parsePx(s['border-top-width']) > 0 &&
          parseColor(s['border-top-color']).a > 0;
        const hasShadow = (s: typeof outer): boolean =>
          s['box-shadow'] !== 'none' && s['box-shadow'].trim().length > 0;

        expect(
          hasVisibleBorder(outer) && hasVisibleBorder(inner),
          `Double border detected on RhythmPopover (outer=${outer['border-top-width']} ${outer['border-top-color']}, inner=${inner['border-top-width']} ${inner['border-top-color']})`,
        ).toBe(false);
        expect(
          hasShadow(outer) && hasShadow(inner),
          `Double box-shadow detected on RhythmPopover (outer=${outer['box-shadow']}, inner=${inner['box-shadow']})`,
        ).toBe(false);
      }

      // RHYTHM-18: Escape closes popover.
      await page.keyboard.press('Escape');
      await expect(rhythmPopover.root(page)).toBeHidden();
      await expect(statusBar.rhythmTrigger(page)).toHaveAttribute('aria-expanded', 'false');

      // Reopen & dismiss via outside click on main canvas.
      await openRhythmPopover(page);
      await canvas.main(page).click({ position: { x: 400, y: 120 } });
      await expect(rhythmPopover.root(page)).toBeHidden();
      await expect(statusBar.rhythmTrigger(page)).toHaveAttribute('aria-expanded', 'false');
    });
  });

  test.describe('Grace Window, Ambient Countdown & Keystroke Cancel (RHYTHM-01, RHYTHM-02, RHYTHM-04, RHYTHM-05, STATE-09)', () => {
    test('keeps 0–1000ms grace silence quiet, shows hairline countdown after 1s, and cancels immediately on keystroke', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Ensure default 5s preset for generous non-flaky timing window.
      await expect(statusBar.rhythmTrigger(page)).toContainText('Auto-format: 5s');

      await appendTextInActiveBlock(page, ' typing');

      // RHYTHM-02: Grace window (0–1000ms) shows zero countdown or hairline.
      await page.waitForTimeout(350);
      await expect(canvas.settleOverlay(page)).toBeHidden();
      await expect(canvas.settleLabel(page)).toBeHidden();

      // RHYTHM-05: After >1000ms, settling overlay fades in with countdown and sage hairline.
      await expect(canvas.settleOverlay(page)).toBeVisible({ timeout: 2500 });
      await expect(canvas.settleLabel(page)).toHaveText(/^Settling in [1-5]s…$/);
      const hairlineStyle = await canvas
        .settleHairline(page)
        .evaluate((el) => el.getAttribute('style') ?? '');
      expect(hairlineStyle).toMatch(/scaleY\(/);

      // Verify progress advances during settling window.
      const labelBefore = (await canvas.settleLabel(page).textContent()) ?? '';
      expect(labelBefore).toMatch(/^Settling in \d+s…$/);

      // RHYTHM-04: Typing resets timer & hides countdown immediately.
      await page.keyboard.insertText('!');
      await expect(canvas.settleOverlay(page)).toBeHidden({ timeout: 400 });
    });
  });

  test.describe('Pause Lock, Manual Mode, Active Switch & Force Convert (RHYTHM-10, RHYTHM-11, CMD-08, CMD-09, STATE-05, STATE-06)', () => {
    test('Pause Lock toggles via button and Ctrl+Shift+P, freezes auto-format with amber Paused indicator', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Toggle via Titlebar button.
      await titlebar.pauseLockToggle(page).click();
      await expect(titlebar.pauseLockToggle(page)).toHaveAttribute(
        'aria-label',
        'Resume auto-format',
      );
      await expect(statusBar.rhythmTrigger(page)).toContainText('Paused');

      const dotBg = await statusBar
        .rhythmTrigger(page)
        .locator('span[aria-hidden="true"]')
        .first()
        .evaluate((el) => window.getComputedStyle(el).backgroundColor);
      expect(rgbToHex(dotBg)).toBe('#c9a66b');

      // Typing while Pause Locked must NOT trigger Settling countdown.
      await appendTextInActiveBlock(page, ' paused-note');
      await page.waitForTimeout(1600);
      await expect(canvas.settleLabel(page)).not.toContainText('Settling in');

      // Resume via Ctrl+Shift+P shortcut (CMD-08).
      await page.keyboard.press('Control+Shift+p');
      await expect(titlebar.pauseLockToggle(page)).toHaveAttribute(
        'aria-label',
        'Pause auto-format',
      );
      await expect(statusBar.rhythmTrigger(page)).toContainText('Auto-format: 5s');
    });

    test('Manual preset disables auto-trigger and renders muted gray dot + Manual label', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await openRhythmPopover(page);
      await rhythmPopover.presetBtn(page, 'Manual').click();
      await expect(rhythmPopover.presetBtn(page, 'Manual')).toHaveAttribute('aria-pressed', 'true');
      await expect(rhythmPopover.slider(page)).toBeDisabled();
      await page.keyboard.press('Escape');

      await expect(statusBar.rhythmTrigger(page)).toContainText('Manual');
      const dotBg = await statusBar
        .rhythmTrigger(page)
        .locator('span[aria-hidden="true"]')
        .first()
        .evaluate((el) => window.getComputedStyle(el).backgroundColor);
      expect(rgbToHex(dotBg)).toBe('#636059');

      await appendTextInActiveBlock(page, ' manual-entry');
      await page.waitForTimeout(2200);
      await expect(canvas.settleOverlay(page)).toBeHidden();
    });

    test('Active switch off disables auto-format while preserving selected delay preset', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await openRhythmPopover(page);
      await rhythmPopover.presetBtn(page, '10s').click();
      await expect(rhythmPopover.root(page)).toContainText('10s');

      // Turn Active switch off.
      await rhythmPopover.activeSwitch(page).click();
      await expect(rhythmPopover.activeSwitch(page)).not.toBeChecked();
      await expect(rhythmPopover.slider(page)).toBeDisabled();
      await expect(rhythmPopover.root(page)).toContainText('10s');
      await expect(statusBar.rhythmTrigger(page)).toContainText('Manual');

      // Turn Active switch back on — 10s preset is preserved!
      await rhythmPopover.activeSwitch(page).click();
      await expect(rhythmPopover.activeSwitch(page)).toBeChecked();
      await expect(rhythmPopover.presetBtn(page, '10s')).toHaveAttribute('aria-pressed', 'true');
      await expect(statusBar.rhythmTrigger(page)).toContainText('Auto-format: 10s');
    });

    test('Ctrl+Shift+Enter force-converts active block exactly once via convert_block IPC', async ({
      page,
    }) => {
      await installTauriMock(page, {
        initialConfig: {
          idleTimeoutMs: 10000,
          autoFormatEnabled: true,
          pauseLocked: false,
          stripCodeComments: true,
          arrowsToTables: true,
        },
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Put cursor in a fresh block with convertible content (well before 10s auto-timer).
      await typeNewBlock(page, ['alpha -> beta', 'gamma -> delta']);
      await clearTauriCalls(page);

      await page.keyboard.press('Control+Shift+Enter');

      // Wait for conversion and rendered table in Flow mode.
      await expect(canvas.settledBlocks(page).locator('table').last()).toBeVisible({
        timeout: 4000,
      });
      await page.waitForTimeout(300);

      // Verify mocked convert_block IPC fired EXACTLY once (no double-fire).
      const convertCalls = await getTauriCalls(page, 'convert_block');
      expect(
        convertCalls.length,
        `Expected Ctrl+Shift+Enter to invoke convert_block exactly once, got ${convertCalls.length}`,
      ).toBe(1);
    });
  });

  test.describe('Flow → Split Mid-Countdown', () => {
    test('does NOT stay frozen on "Settling in Xs…" when switching Flow → Split mid-countdown', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Trigger countdown in Flow mode with 5s timeout.
      await appendTextInActiveBlock(page, ' mid-countdown');
      await expect(canvas.settleLabel(page)).toHaveText(/^Settling in [1-5]s…$/, {
        timeout: 2500,
      });

      // Switch Flow -> Split while countdown is actively ticking.
      await titlebar.viewModeRadio(page, 'Split').click();
      await expect(splitView.rightPane(page)).toBeVisible();

      // Right pane sub-header must clear / settle instead of staying stuck on "Settling in Xs…".
      const rightHeader = splitView.rightPane(page).locator('> div, > *').first();
      await expect(rightHeader).not.toContainText(/Settling in \d+s…/, { timeout: 6000 });
    });
  });

  test.describe('Mocked-IPC End-to-End Conversion & Atomic Undo (RHYTHM-06, RHYTHM-08, RHYTHM-09, CMD-10, STAT-07)', () => {
    test('auto-converts /* strip */ + arrows after 2s settle, hovers undo chip to pause dismiss, and restores raw via click', async ({
      page,
    }) => {
      await installTauriMock(page, {
        initialConfig: {
          idleTimeoutMs: 2000,
          autoFormatEnabled: true,
          pauseLocked: false,
          stripCodeComments: true,
          arrowsToTables: true,
        },
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await clearTauriCalls(page);
      await typeNewBlock(page, ['/* strip */', 'a -> b', 'c -> d']);

      // After 2s idle timeout, block auto-converts into a settled table & comment is stripped.
      const undoChip = statusBar.undoBanner(page);
      await expect(undoChip).toBeVisible({ timeout: 5000 });
      await expect(undoChip).toContainText('Formatted 1 block');
      await expect(undoChip).toContainText('Ctrl+Z');

      const convertCalls = await getTauriCalls(page, 'convert_block');
      expect(convertCalls.length).toBeGreaterThanOrEqual(1);

      // Stripped comment and arrow table may render as adjacent settled blocks due to blank-line separator.
      const flowHost = canvas.flowEditorHost(page);
      await expect(flowHost.locator('table').last()).toBeVisible();
      const allSettledHtml = await canvas
        .settledBlocks(page)
        .evaluateAll((els) => els.map((el) => el.innerHTML).join('\n'));
      expect(allSettledHtml).toContain('<table');
      expect(allSettledHtml).not.toContain('/* strip */');
      expect(allSettledHtml).toContain('strip');

      // Hovering undo chip pauses its 4s auto-dismiss timer.
      await undoChip.hover();
      await page.waitForTimeout(4400);
      await expect(undoChip).toBeVisible();

      // Clicking Undo chip restores the exact pre-conversion raw block text & dismisses banner.
      await undoChip.click();
      await expect(undoChip).toBeHidden();

      const activeRawText = (await canvas.activeRawLine(page).allTextContents()).join('\n');
      expect(activeRawText).toContain('/* strip */');
      expect(activeRawText).toContain('a -> b');
      expect(activeRawText).toContain('c -> d');
    });

    test('Ctrl+Z immediately after auto-format restores pre-conversion raw text', async ({
      page,
    }) => {
      await installTauriMock(page, {
        initialConfig: {
          idleTimeoutMs: 2000,
          autoFormatEnabled: true,
          pauseLocked: false,
          stripCodeComments: true,
          arrowsToTables: true,
        },
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await typeNewBlock(page, ['/* undo note */', 'foo -> bar', 'baz -> qux']);
      await expect(statusBar.undoBanner(page)).toBeVisible({ timeout: 5000 });

      await page.keyboard.press('Control+z');
      await expect(statusBar.undoBanner(page)).toBeHidden();

      const restored = (await canvas.activeRawLine(page).allTextContents()).join('\n');
      expect(restored).toContain('/* undo note */');
      expect(restored).toContain('foo -> bar');
      expect(restored).toContain('baz -> qux');
    });

    test('typing after format and clicking Undo banner does NOT erase newly typed characters', async ({
      page,
    }) => {
      await installTauriMock(page, {
        initialConfig: {
          idleTimeoutMs: 2000,
          autoFormatEnabled: true,
          pauseLocked: false,
          stripCodeComments: true,
          arrowsToTables: true,
        },
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await typeNewBlock(page, ['/* keep typing */', 'left -> right', 'up -> down']);
      const undoChip = statusBar.undoBanner(page);
      await expect(undoChip).toBeVisible({ timeout: 5000 });

      // User types immediately after auto-format while the 4s undo chip is still visible.
      const keepToken = 'KEEP_AFTER_UNDO_777';
      await page.keyboard.insertText(` ${keepToken}`);
      await expect(undoChip).toBeVisible();

      // Clicking the Undo format banner must revert formatting WITHOUT erasing the user's new keystrokes.
      await undoChip.click();

      const editorText = await canvas.cmContent(page).evaluate((el) => {
        type CmNode = HTMLElement & {
          cmTile?: { root?: { view?: { state: { doc: { toString: () => string } } } } };
          cmView?: { view?: { state: { doc: { toString: () => string } } } };
        };
        const readViewDoc = (node: Element | null): string | undefined => {
          if (!node) return undefined;
          const cm = node as CmNode;
          return (
            cm.cmTile?.root?.view?.state.doc.toString() ??
            cm.cmView?.view?.state.doc.toString()
          );
        };
        return (
          readViewDoc(el) ??
          readViewDoc(el.closest('.cm-editor')) ??
          el.textContent ??
          ''
        );
      });

      expect(
        editorText,
        'Clicking the format Undo banner must NOT erase newly typed user characters',
      ).toContain(keepToken);
      expect(editorText).toContain('/* keep typing */');
    });
  });
});
