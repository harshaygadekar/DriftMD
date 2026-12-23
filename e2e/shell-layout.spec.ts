import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  expectHorizontallyCentered,
  expectInsideViewport,
  expectNoOverlap,
  getBox,
  getComputedSnapshot,
  parsePx,
  rgbToHex,
  trackErrors,
  waitForAppReady,
  type Box,
} from './helpers/assertions';
import {
  canvas,
  commandPalette,
  CSS,
  rhythmPopover,
  settingsDrawer,
  shell,
  sidebar,
  splitView,
  statusBar,
  titlebar,
} from './helpers/selectors';
import { getTauriCalls, installTauriMock } from './helpers/tauriMock';

function unionBoxes(boxes: Box[]): Box {
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

async function getVisibleBoxIfPresent(locator: Locator): Promise<Box | null> {
  if ((await locator.count()) === 0) return null;
  if (!(await locator.first().isVisible())) return null;
  return locator.first().boundingBox();
}

async function assertTitlebarClustersDoNotCollide(page: Page, viewportLabel: string): Promise<void> {
  const leftBoxes: Box[] = [];
  for (const loc of [
    titlebar.sidebarToggle(page),
    titlebar.breadcrumb(page),
    titlebar.watchingPill(page),
  ]) {
    const b = await getVisibleBoxIfPresent(loc);
    if (b) leftBoxes.push(b);
  }
  expect(leftBoxes.length, `Expected left titlebar controls at ${viewportLabel}`).toBeGreaterThan(0);

  const centerBox = await getBox(titlebar.viewModeGroup(page));

  const rightBoxes: Box[] = [];
  for (const loc of [
    titlebar.commandPaletteTrigger(page),
    titlebar.pauseLockToggle(page),
    titlebar.settingsTrigger(page),
    titlebar.minimizeBtn(page),
    titlebar.maximizeBtn(page),
    titlebar.closeBtn(page),
  ]) {
    const b = await getVisibleBoxIfPresent(loc);
    if (b) rightBoxes.push(b);
  }
  expect(rightBoxes.length, `Expected right titlebar controls at ${viewportLabel}`).toBeGreaterThan(0);

  const leftCluster = unionBoxes(leftBoxes);
  const rightCluster = unionBoxes(rightBoxes);

  expectNoOverlap(
    leftCluster,
    centerBox,
    `titlebar left cluster (toggle/breadcrumb/watching pill) vs centered Flow|Split|Raw switcher at ${viewportLabel}`,
  );
  expectNoOverlap(
    centerBox,
    rightCluster,
    `centered Flow|Split|Raw switcher vs titlebar right cluster at ${viewportLabel}`,
  );
  expectNoOverlap(
    leftCluster,
    rightCluster,
    `titlebar left cluster vs titlebar right cluster at ${viewportLabel}`,
  );

  // Specifically verify the Watching pill (when rendered) does not collide with the switcher.
  const watchingBox = await getVisibleBoxIfPresent(titlebar.watchingPill(page));
  if (watchingBox) {
    expectNoOverlap(
      watchingBox,
      centerBox,
      `Watching pill vs centered Flow|Split|Raw switcher at ${viewportLabel}`,
    );
  }
}

async function assertNoOuterScroll(page: Page): Promise<void> {
  const scrollMetrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
    htmlOverflowX: getComputedStyle(document.documentElement).overflowX,
    htmlOverflowY: getComputedStyle(document.documentElement).overflowY,
    bodyOverflowX: getComputedStyle(document.body).overflowX,
    bodyOverflowY: getComputedStyle(document.body).overflowY,
  }));

  expect(
    scrollMetrics.scrollWidth,
    `Unexpected horizontal outer overflow (${scrollMetrics.scrollWidth} > ${scrollMetrics.innerWidth})`,
  ).toBeLessThanOrEqual(scrollMetrics.innerWidth);
  expect(
    scrollMetrics.scrollHeight,
    `Unexpected vertical outer overflow (${scrollMetrics.scrollHeight} > ${scrollMetrics.innerHeight})`,
  ).toBeLessThanOrEqual(scrollMetrics.innerHeight);
  expect(scrollMetrics.htmlOverflowY).toBe('hidden');
  expect(scrollMetrics.bodyOverflowY).toBe('hidden');
}

async function parseZIndex(locator: Locator): Promise<number> {
  const raw = await locator.evaluate((el) => getComputedStyle(el).zIndex);
  if (raw === 'auto') return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

test.describe('Shell, Layout, Titlebar & Status Bar', () => {
  test('STATE-08 / STATE-10: clean standalone browser boot with zero console, page, or network errors', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = trackErrors(page);

    try {
      await waitForAppReady(page, { url: '/' });

      // Confirm standalone browser mode (no Tauri runtime injected)
      const hasTauri = await page.evaluate(() => '__TAURI_INTERNALS__' in window);
      expect(hasTauri).toBe(false);

      // Core 4-region shell mounted cleanly
      await expect(titlebar.root(page)).toBeVisible();
      await expect(sidebar.root(page)).toBeVisible();
      await expect(canvas.main(page)).toBeVisible();
      await expect(statusBar.root(page)).toBeVisible();

      // Wait briefly for font / Shiki / async stylesheet requests to settle
      await page.waitForLoadState('networkidle');

      expect(
        errors.consoleErrors,
        `Unexpected console errors on boot:\n${errors.consoleErrors.join('\n')}`,
      ).toEqual([]);
      expect(
        errors.pageErrors,
        `Unexpected uncaught page errors on boot:\n${errors.pageErrors.join('\n')}`,
      ).toEqual([]);
      expect(
        errors.failedResponses,
        `Unexpected HTTP >= 400 responses on boot:\n${errors.failedResponses
          .map((r) => `${r.status} ${r.method} ${r.url}`)
          .join('\n')}`,
      ).toEqual([]);
    } finally {
      errors.dispose();
    }
  });

  test('SHELL-01 / SHELL-02 / STAT-01 / SIDE-09: 4-region shell geometry at 1440x900 with zero overlap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    await assertNoOuterScroll(page);

    const shellBox = await getBox(shell.root(page));
    const titleBox = await getBox(titlebar.root(page));
    const sideBox = await getBox(sidebar.root(page));
    const footerBox = await getBox(sidebar.footer(page));
    const mainBox = await getBox(canvas.main(page));
    const statusBox = await getBox(statusBar.root(page));

    expect(shellBox.width).toBeCloseTo(1440, 0);
    expect(shellBox.height).toBeCloseTo(900, 0);

    // Region 1: Titlebar ~38px full width at top
    expect(titleBox.y).toBeCloseTo(0, 0);
    expect(titleBox.width).toBeCloseTo(1440, 0);
    expect(Math.abs(titleBox.height - 38)).toBeLessThanOrEqual(1);

    // Region 2: Sidebar ~230px with pinned ~40px footer
    expect(Math.abs(sideBox.width - 230)).toBeLessThanOrEqual(1);
    expect(Math.abs(footerBox.height - 40)).toBeLessThanOrEqual(1);
    expect(Math.abs(footerBox.y + footerBox.height - (sideBox.y + sideBox.height))).toBeLessThanOrEqual(1);

    // Region 3: Main Canvas fills remaining width
    expect(mainBox.x).toBeGreaterThanOrEqual(sideBox.x + sideBox.width - 1);
    expect(mainBox.x + mainBox.width).toBeCloseTo(1440, 0);

    // Region 4: Full-width Bottom Status Bar ~28px strictly below BOTH sidebar and canvas
    expect(Math.abs(statusBox.height - 28)).toBeLessThanOrEqual(1);
    expect(statusBox.x).toBeCloseTo(0, 0);
    expect(statusBox.width).toBeCloseTo(1440, 0);
    expect(statusBox.y).toBeGreaterThanOrEqual(sideBox.y + sideBox.height - 1);
    expect(statusBox.y).toBeGreaterThanOrEqual(mainBox.y + mainBox.height - 1);
    expect(statusBox.y + statusBox.height).toBeCloseTo(900, 0);

    // Zero pairwise overlap between the 4 shell regions
    expectNoOverlap(titleBox, sideBox, 'titlebar vs sidebar');
    expectNoOverlap(titleBox, mainBox, 'titlebar vs canvas');
    expectNoOverlap(titleBox, statusBox, 'titlebar vs status bar');
    expectNoOverlap(sideBox, mainBox, 'sidebar vs canvas');
    expectNoOverlap(sideBox, statusBox, 'sidebar vs status bar');
    expectNoOverlap(mainBox, statusBox, 'canvas vs status bar');
  });

  for (const vp of [
    { id: 'SHELL-03', width: 1440, height: 900, note: 'reference' },
    { id: 'SHELL-04', width: 1280, height: 720, note: 'compact laptop' },
    { id: 'SHELL-05', width: 1024, height: 640, note: 'minimum supported' },
    { id: 'SHELL-05-stress-900', width: 900, height: 600, note: 'narrow stress' },
    { id: 'SHELL-05-stress-768', width: 768, height: 600, note: 'very narrow stress' },
  ]) {
    test(`${vp.id}: viewport fidelity & zero titlebar collision at ${vp.width}x${vp.height} (${vp.note})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await waitForAppReady(page, { url: '/' });

      await assertNoOuterScroll(page);
      await expectInsideViewport(titlebar.root(page), page, { label: 'titlebar' });
      await expectInsideViewport(sidebar.footer(page), page, { label: 'sidebar footer' });
      await expectInsideViewport(statusBar.root(page), page, { label: 'status bar' });
      await expectHorizontallyCentered(titlebar.viewModeGroup(page), page, 2);

      // Verify left cluster (incl. Watching pill), center switcher, and right cluster never collide
      await assertTitlebarClustersDoNotCollide(page, `${vp.width}x${vp.height}`);
    });
  }

  test('SHELL-06: Split mode auto-collapses sidebar below 1360px and preserves it at 1440px', async ({
    page,
  }) => {
    // Below 1360px -> auto-collapse, user can manually re-expand
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitForAppReady(page, { url: '/' });

    expect((await getBox(sidebar.root(page))).width).toBeGreaterThan(150);

    await titlebar.viewModeRadio(page, 'Split').click();
    await expect(splitView.leftPane(page)).toBeVisible();
    await expect(splitView.rightPane(page)).toBeVisible();
    await expect(titlebar.sidebarToggle(page)).toHaveAttribute('aria-label', 'Expand sidebar');

    // Wait for 200ms collapse transition to settle
    await expect
      .poll(async () => (await sidebar.root(page).boundingBox())?.width ?? 0, { timeout: 2000 })
      .toBeLessThanOrEqual(1);

    // User can manually re-expand sidebar while staying in Split mode
    await titlebar.sidebarToggle(page).click();
    await expect(titlebar.sidebarToggle(page)).toHaveAttribute('aria-label', 'Collapse sidebar');
    await expect
      .poll(async () => (await sidebar.root(page).boundingBox())?.width ?? 0, { timeout: 2000 })
      .toBeGreaterThanOrEqual(220);
    await expect(splitView.leftPane(page)).toBeVisible();

    // At 1440x900 (>= 1360px) -> switching to Split keeps sidebar expanded
    await page.setViewportSize({ width: 1440, height: 900 });
    await titlebar.viewModeRadio(page, 'Flow').click();
    await expect(canvas.flowEditorHost(page)).toBeVisible();
    await titlebar.viewModeRadio(page, 'Split').click();
    await expect(splitView.leftPane(page)).toBeVisible();
    await expect(titlebar.sidebarToggle(page)).toHaveAttribute('aria-label', 'Collapse sidebar');
    expect(Math.abs((await getBox(sidebar.root(page))).width - 230)).toBeLessThanOrEqual(2);
  });

  test('SHELL-09: z-index stacking order (canvas < chrome < hover pill < popover < palette < tooltip)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // Read root z-index tokens defined by the design system
    const tokens = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const read = (name: string) => Number.parseInt(style.getPropertyValue(name), 10);
      return {
        base: read('--z-base'),
        chrome: read('--z-chrome'),
        hoverPill: read('--z-hover-pill'),
        popover: read('--z-popover'),
        palette: read('--z-palette'),
        tooltip: read('--z-tooltip'),
      };
    });

    expect(tokens.base).toBeLessThan(tokens.chrome);
    expect(tokens.chrome).toBeLessThan(tokens.hoverPill);
    expect(tokens.hoverPill).toBeLessThan(tokens.popover);
    expect(tokens.popover).toBeLessThan(tokens.palette);
    expect(tokens.palette).toBeLessThan(tokens.tooltip);

    // Verify rendered DOM elements respect the stacking scale
    const canvasZ = await parseZIndex(canvas.main(page));
    const titlebarZ = await parseZIndex(titlebar.root(page));
    const sidebarZ = await parseZIndex(sidebar.root(page));
    const statusBarZ = await parseZIndex(statusBar.root(page));

    const firstSettled = canvas.settledBlocks(page).first();
    await firstSettled.hover();
    const editRawPillZ = await parseZIndex(firstSettled.locator(CSS.editRawPill));

    expect(canvasZ).toBeLessThan(titlebarZ);
    expect(titlebarZ).toBe(sidebarZ);
    expect(titlebarZ).toBe(statusBarZ);
    expect(titlebarZ).toBeLessThan(editRawPillZ);

    // Verify Rhythm Popover stacks above hover pills when open
    await statusBar.rhythmTrigger(page).click();
    await expect(rhythmPopover.root(page)).toBeVisible();
    const popoverZ = await rhythmPopover.shell(page).evaluate((el) => {
      let current: Element | null = el;
      while (current) {
        const z = getComputedStyle(current).zIndex;
        if (z !== 'auto') return Number.parseInt(z, 10);
        current = current.parentElement;
      }
      return 0;
    });
    expect(popoverZ).toBeGreaterThan(editRawPillZ);
  });

  test('TITLE-01 to TITLE-11 / STATE-03: Titlebar chrome, drag region, Watch Badge, controls & dialogs', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // TITLE-01: 38px height, shell surface, bottom hairline border
    const headerSnap = await getComputedSnapshot(titlebar.root(page), [
      'height',
      'background-color',
      'border-bottom-width',
      'border-bottom-style',
    ]);
    expect(parsePx(headerSnap.height)).toBeCloseTo(38, 0);
    expect(rgbToHex(headerSnap['background-color'])).toBe('#141413');
    expect(parsePx(headerSnap['border-bottom-width'])).toBe(1);
    expect(headerSnap['border-bottom-style']).toBe('solid');

    // TITLE-02: drag region on header/breadcrumb/pill, NOT on interactive buttons
    await expect(titlebar.root(page)).toHaveAttribute('data-tauri-drag-region', /.*/);
    await expect(titlebar.breadcrumb(page)).toHaveAttribute('data-tauri-drag-region', /.*/);
    const watchPill = titlebar.root(page).locator('span[title="Watching patterns.js"]');
    await expect(watchPill).toBeVisible();
    await expect(watchPill).toHaveAttribute('data-tauri-drag-region', /.*/);
    const watchTextHasDragAncestor = await titlebar
      .watchingPill(page, 'patterns.js')
      .evaluate((el) => {
        const dragEl = el.closest('[data-tauri-drag-region]');
        return Boolean(dragEl && dragEl.tagName !== 'HEADER');
      });
    expect(watchTextHasDragAncestor).toBe(true);
    for (const btn of [
      titlebar.sidebarToggle(page),
      titlebar.viewModeRadio(page, 'Flow'),
      titlebar.commandPaletteTrigger(page),
      titlebar.pauseLockToggle(page),
      titlebar.settingsTrigger(page),
      titlebar.minimizeBtn(page),
      titlebar.maximizeBtn(page),
      titlebar.closeBtn(page),
    ]) {
      const hasDrag = await btn.getAttribute('data-tauri-drag-region');
      expect(hasDrag, 'Interactive titlebar buttons must not carry data-tauri-drag-region').toBeNull();
    }

    // TITLE-04: sidebar toggle ~26x26px and collapses/expands sidebar
    const toggleBox = await getBox(titlebar.sidebarToggle(page));
    expect(Math.abs(toggleBox.width - 26)).toBeLessThanOrEqual(4);
    expect(Math.abs(toggleBox.height - 26)).toBeLessThanOrEqual(4);

    await titlebar.sidebarToggle(page).click();
    await expect(titlebar.sidebarToggle(page)).toHaveAttribute('aria-label', 'Expand sidebar');
    await titlebar.sidebarToggle(page).click();
    await expect(titlebar.sidebarToggle(page)).toHaveAttribute('aria-label', 'Collapse sidebar');

    // TITLE-05 / TITLE-06: breadcrumb & Watch Badge visible on linked patterns.md
    await expect(titlebar.breadcrumb(page)).toContainText('practice-problems');
    await expect(titlebar.breadcrumb(page)).toContainText('patterns.md');
    await expect(watchPill).toBeVisible();
    const watchSnap = await getComputedSnapshot(watchPill, [
      'height',
      'border-top-left-radius',
      'padding-left',
      'padding-right',
    ]);
    expect(parsePx(watchSnap.height)).toBeCloseTo(22, 0);
    expect(parsePx(watchSnap['border-top-left-radius'])).toBeGreaterThanOrEqual(11);
    expect(parsePx(watchSnap['padding-left'])).toBeCloseTo(8, 0);
    expect(parsePx(watchSnap['padding-right'])).toBeCloseTo(8, 0);

    // Watch Badge dot is 6px sage (#6ea89e)
    const watchDot = watchPill.locator('span[aria-hidden="true"]');
    const dotSnap = await getComputedSnapshot(watchDot, ['width', 'height', 'background-color']);
    expect(parsePx(dotSnap.width)).toBe(6);
    expect(parsePx(dotSnap.height)).toBe(6);
    expect(rgbToHex(dotSnap['background-color'])).toBe('#6ea89e');

    // STATE-03: Watch Badge hidden on unlinked note
    await sidebar.fileItem(page, 'object-iteration.md').click();
    await expect(titlebar.breadcrumb(page)).toContainText('object-iteration.md');
    await expect(titlebar.watchingPill(page)).toHaveCount(0);

    // TITLE-07: centered SegmentedControl with Flow | Split | Raw
    const modeGroup = titlebar.viewModeGroup(page);
    const modeBox = await expectHorizontallyCentered(modeGroup, page, 2);
    expect(Math.abs(modeBox.height - 26)).toBeLessThanOrEqual(4);
    await expect(titlebar.viewModeRadio(page, 'Flow')).toBeVisible();
    await expect(titlebar.viewModeRadio(page, 'Split')).toBeVisible();
    await expect(titlebar.viewModeRadio(page, 'Raw')).toBeVisible();

    // TITLE-08: Ctrl+K trigger (height 24px) opens Command Palette
    const cmdTrigger = titlebar.commandPaletteTrigger(page);
    expect(parsePx((await getComputedSnapshot(cmdTrigger, ['height'])).height)).toBeCloseTo(24, 0);
    await cmdTrigger.click();
    await expect(commandPalette.dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(commandPalette.dialog(page)).toBeHidden();

    // TITLE-09: Pause Lock toggles amber paused tint (var(--state-paused) #c9a66b)
    await titlebar.pauseLockToggle(page).click();
    await expect(titlebar.pauseLockToggle(page)).toHaveAttribute('aria-label', 'Resume auto-format');
    const lockIconColor = await titlebar
      .pauseLockToggle(page)
      .locator('svg')
      .evaluate((el) => getComputedStyle(el).color);
    expect(rgbToHex(lockIconColor)).toBe('#c9a66b');
    await expect(statusBar.rhythmTrigger(page)).toContainText('Paused');
    // Reset pause lock
    await titlebar.pauseLockToggle(page).click();
    await expect(titlebar.pauseLockToggle(page)).toHaveAttribute('aria-label', 'Pause auto-format');

    // TITLE-10: Settings gear opens Settings drawer
    await titlebar.settingsTrigger(page).click();
    await expect(settingsDrawer.dialog(page)).toBeVisible();
    await settingsDrawer.doneBtn(page).click();
    await expect(settingsDrawer.dialog(page)).toBeHidden();

    // TITLE-11: 1px x 14px hairline separator before window controls
    const hasSeparator = await titlebar.root(page).evaluate((header) => {
      const spans = Array.from(header.querySelectorAll('span[aria-hidden="true"]'));
      return spans.some((s) => {
        const cs = getComputedStyle(s);
        return Math.round(Number.parseFloat(cs.width)) === 1 && Math.round(Number.parseFloat(cs.height)) === 14;
      });
    });
    expect(hasSeparator, 'Expected 1px x 14px hairline separator before window controls').toBe(true);
  });

  test('TITLE-12: window controls 40x38px hit targets, Close danger hover, browser guard & mocked IPC calls', async ({
    page,
  }) => {
    // Part A: standalone browser mode visual/hover/ARIA + silent no-op guard
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = trackErrors(page);
    try {
      await waitForAppReady(page, { url: '/' });

      for (const btn of [
        titlebar.minimizeBtn(page),
        titlebar.maximizeBtn(page),
        titlebar.closeBtn(page),
      ]) {
        const box = await getBox(btn);
        expect(Math.abs(box.width - 40)).toBeLessThanOrEqual(1);
        expect(Math.abs(box.height - 38)).toBeLessThanOrEqual(1);
      }

      // Close button danger hover (#cf6a63 in dark stone)
      await titlebar.closeBtn(page).hover();
      await expect
        .poll(async () =>
          rgbToHex(
            (await getComputedSnapshot(titlebar.closeBtn(page), ['background-color']))[
              'background-color'
            ],
          ),
        )
        .toBe('#cf6a63');

      // Standalone browser guard: clicking window controls does not crash or throw
      await titlebar.minimizeBtn(page).click();
      await titlebar.maximizeBtn(page).click();
      await titlebar.closeBtn(page).click();
      expect(errors.pageErrors).toEqual([]);
      await expect(titlebar.root(page)).toBeVisible();
    } finally {
      errors.dispose();
    }

    // Part B: mocked Tauri native runtime dispatches window IPC commands
    const mockPage = await page.context().newPage();
    try {
      await mockPage.setViewportSize({ width: 1440, height: 900 });
      await installTauriMock(mockPage, { isMaximized: false });
      await waitForAppReady(mockPage, { url: '/' });

      await titlebar.minimizeBtn(mockPage).click();
      await titlebar.maximizeBtn(mockPage).click();
      await expect(titlebar.maximizeBtn(mockPage)).toHaveAttribute('aria-label', 'Restore window');
      await titlebar.closeBtn(mockPage).click();

      const minCalls = await getTauriCalls(mockPage, 'plugin:window|minimize');
      const maxCalls = await getTauriCalls(mockPage, 'plugin:window|toggle_maximize');
      const closeCalls = await getTauriCalls(mockPage, 'plugin:window|close');
      expect(minCalls.length).toBeGreaterThanOrEqual(1);
      expect(maxCalls.length).toBeGreaterThanOrEqual(1);
      expect(closeCalls.length).toBeGreaterThanOrEqual(1);
    } finally {
      await mockPage.close();
    }
  });

  test('STAT-01 to STAT-08 / STATE-02: full-width status bar, rhythm pill states, engine & word count', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // STAT-01 / STAT-02
    const barSnap = await getComputedSnapshot(statusBar.root(page), [
      'height',
      'width',
      'background-color',
      'border-top-width',
      'padding-left',
      'padding-right',
      'display',
      'justify-content',
      'font-size',
    ]);
    expect(parsePx(barSnap.height)).toBeCloseTo(28, 0);
    expect(parsePx(barSnap.width)).toBeCloseTo(1440, 0);
    expect(rgbToHex(barSnap['background-color'])).toBe('#141413');
    expect(parsePx(barSnap['border-top-width'])).toBe(1);
    expect(parsePx(barSnap['padding-left'])).toBeCloseTo(12, 0);
    expect(parsePx(barSnap['padding-right'])).toBeCloseTo(12, 0);
    expect(barSnap.display).toBe('flex');
    expect(barSnap['justify-content']).toBe('space-between');
    expect(Math.abs(parsePx(barSnap['font-size']) - 11.5)).toBeLessThanOrEqual(0.5);

    // STAT-03: Auto-format trigger pill (height 20px, active sage dot)
    const pill = statusBar.rhythmTrigger(page);
    await expect(pill).toHaveAttribute('aria-expanded', 'false');
    await expect(pill).toContainText('Auto-format: 5s');
    const pillSnap = await getComputedSnapshot(pill, ['height', 'border-top-left-radius']);
    expect(parsePx(pillSnap.height)).toBeCloseTo(20, 0);
    expect(parsePx(pillSnap['border-top-left-radius'])).toBeCloseTo(5, 0);

    const pillDot = pill.locator('span[aria-hidden="true"]');
    expect(rgbToHex((await getComputedSnapshot(pillDot, ['background-color']))['background-color'])).toBe(
      '#6ea89e',
    );

    // STAT-04: open popover applies sage tint & border to trigger pill
    await pill.click();
    await expect(rhythmPopover.root(page)).toBeVisible();
    await expect(pill).toHaveAttribute('aria-expanded', 'true');
    const openPillSnap = await getComputedSnapshot(pill, ['background-color', 'border-top-color']);
    expect(openPillSnap['background-color']).not.toBe('rgba(0, 0, 0, 0)');
    expect(openPillSnap['border-top-color']).not.toBe('rgba(0, 0, 0, 0)');

    // STAT-05: engine indicator switches Local Instant <-> Ollama
    await expect(statusBar.engineLabel(page)).toHaveText('Local Instant');
    await rhythmPopover.engineBtn(page, 'Local AI').click();
    await expect(statusBar.engineLabel(page)).toHaveText('Ollama');
    await rhythmPopover.engineBtn(page, 'Local Instant').click();
    await expect(statusBar.engineLabel(page)).toHaveText('Local Instant');

    // Manual preset updates pill dot to muted gray and text to Manual
    await rhythmPopover.presetBtn(page, 'Manual').click();
    await expect(pill).toContainText('Manual');
    expect(rgbToHex((await getComputedSnapshot(pillDot, ['background-color']))['background-color'])).toBe(
      '#636059',
    );
    await rhythmPopover.presetBtn(page, '5s').click();
    await page.keyboard.press('Escape');
    await expect(rhythmPopover.root(page)).toBeHidden();

    // STAT-06: JS Detected on linked patterns.md
    await expect(statusBar.languageBadge(page)).toHaveText('JS Detected');

    // STAT-08: live word count with tabular-nums
    const wordCountLoc = statusBar.wordCount(page);
    await expect(wordCountLoc).toBeVisible();
    const wordSnap = await getComputedSnapshot(wordCountLoc, ['font-variant-numeric']);
    expect(wordSnap['font-variant-numeric']).toContain('tabular-nums');
    const initialCount = Number.parseInt((await wordCountLoc.innerText()).trim(), 10);
    expect(initialCount).toBeGreaterThan(0);

    await titlebar.viewModeRadio(page, 'Raw').click();
    const editor = canvas.cmContent(page);
    await editor.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' alpha beta gamma');
    await expect
      .poll(async () => Number.parseInt((await wordCountLoc.innerText()).trim(), 10))
      .toBe(initialCount + 3);

    // STATE-02: empty note reads "0 words"
    await editor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await expect(wordCountLoc).toHaveText('0 words');
  });

  test('STAT-06 regression: newly created unlinked markdown note must not report JS Detected', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // Confirm linked note starts with JS Detected
    await expect(statusBar.languageBadge(page)).toHaveText('JS Detected');

    // Create a new unlinked markdown note
    await sidebar.newNoteBtn(page).click();
    await expect(sidebar.newNoteInput(page)).toBeVisible();
    await sidebar.newNoteInput(page).fill('audit-test.md');
    await sidebar.newNoteInput(page).press('Enter');

    await expect(titlebar.breadcrumb(page)).toContainText('audit-test.md');
    await expect(titlebar.watchingPill(page)).toHaveCount(0);

    // Spec-faithful assertion: unlinked Markdown note should report Markdown, NOT JS Detected
    await expect(
      statusBar.languageBadge(page),
      'Unlinked markdown note "audit-test.md" must not falsely display "JS Detected"',
    ).toHaveText('Markdown');
  });
});
