import { expect, test } from '@playwright/test';
import {
  expectHorizontallyCentered,
  expectInsideViewport,
  expectNoOverlap,
  getBox,
  parseColor,
  parsePx,
  rgbToHex,
  waitForAppReady,
} from './helpers/assertions';
import {
  commandPalette,
  CSS,
  settingsDrawer,
  shell,
  sidebar,
  statusBar,
  titlebar,
} from './helpers/selectors';

const REFERENCE_VIEWPORT = { width: 1440, height: 900 };
const LAPTOP_VIEWPORT = { width: 1280, height: 720 };
const NARROW_VIEWPORT = { width: 768, height: 600 };

test.describe('Sidebar (SIDE-01 – SIDE-11)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(REFERENCE_VIEWPORT);
    await waitForAppReady(page, { url: '/' });
  });

  test('SIDE-01, SIDE-02, SIDE-03, SIDE-05, SIDE-06: expanded geometry, collapse animation, header, and file row metrics', async ({
    page,
  }) => {
    const aside = sidebar.root(page);
    const asideBox = await getBox(aside);
    expect(Math.abs(asideBox.width - 230)).toBeLessThanOrEqual(2);

    const asideStyles = await aside.evaluate((el) => {
      const s = window.getComputedStyle(el);
      return {
        backgroundColor: s.backgroundColor,
        transitionProperty: s.transitionProperty,
        transitionDuration: s.transitionDuration,
      };
    });
    expect(rgbToHex(asideStyles.backgroundColor)).toBe('#141413');
    expect(asideStyles.transitionProperty).toContain('width');
    expect(asideStyles.transitionDuration).toContain('0.2s');

    // SIDE-03: header folder name + action buttons
    await expect(aside.getByText('practice-problems', { exact: true })).toBeVisible();
    await expect(sidebar.openFolderBtn(page)).toBeVisible();
    await expect(sidebar.newNoteBtn(page)).toBeVisible();

    // SIDE-05: independently scrollable file list
    const fileListOverflowY = await sidebar.fileList(page).evaluate((el) => {
      return window.getComputedStyle(el).overflowY;
    });
    expect(fileListOverflowY).toBe('auto');

    // SIDE-06: file row height ~30px, radius 6px, font 13px
    const activeItem = sidebar.activeFileItem(page);
    const activeItemBox = await getBox(activeItem);
    expect(Math.abs(activeItemBox.height - 30)).toBeLessThanOrEqual(2);
    const itemStyles = await activeItem.evaluate((el) => {
      const wrapper = el.parentElement ?? el;
      const ws = window.getComputedStyle(wrapper);
      const bs = window.getComputedStyle(el);
      return {
        borderRadius: ws.borderRadius,
        fontSize: bs.fontSize,
      };
    });
    expect(parsePx(itemStyles.borderRadius)).toBe(6);
    expect(parsePx(itemStyles.fontSize)).toBe(13);

    // SIDE-01: collapse to 0px and re-expand to 230px
    await titlebar.sidebarToggle(page).click();
    await expect
      .poll(async () => (await aside.boundingBox())?.width ?? -1, { timeout: 1500 })
      .toBeLessThanOrEqual(1);

    await titlebar.sidebarToggle(page).click();
    await expect
      .poll(async () => (await aside.boundingBox())?.width ?? 0, { timeout: 1500 })
      .toBeGreaterThanOrEqual(228);
  });

  test('SIDE-01, A11Y-07: collapsed sidebar has zero focusable/tabbable controls', async ({
    page,
  }) => {
    await titlebar.sidebarToggle(page).click();
    const aside = sidebar.root(page);
    await expect
      .poll(async () => (await aside.boundingBox())?.width ?? -1, { timeout: 1500 })
      .toBeLessThanOrEqual(1);

    const a11yState = await aside.evaluate((el) => {
      const isInert = el.hasAttribute('inert') || Boolean((el as HTMLElement).inert);
      const ariaHidden = el.getAttribute('aria-hidden');
      const style = window.getComputedStyle(el);
      const hiddenFromFocus =
        isInert || style.visibility === 'hidden' || style.display === 'none';

      const tabbable = hiddenFromFocus
        ? []
        : Array.from(
            el.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]',
            ),
          )
            .filter((node) => node.tabIndex >= 0 && !node.closest('[inert]'))
            .map((node) => node.getAttribute('aria-label') || node.textContent?.trim() || node.tagName);

      return { isInert, ariaHidden, visibility: style.visibility, tabbable };
    });

    expect(
      a11yState.isInert || a11yState.ariaHidden === 'true' || a11yState.visibility === 'hidden',
      `Collapsed sidebar must be inert, aria-hidden="true", or visibility:hidden (got ${JSON.stringify(a11yState)})`,
    ).toBe(true);
    expect(
      a11yState.tabbable,
      `Collapsed sidebar must have zero tabbable controls, found: ${a11yState.tabbable.join(', ')}`,
    ).toEqual([]);
  });

  test('SIDE-01, SIDE-04: resize handle drag clamps to 180–340px, arrow keys adjust, Home and double-click reset to 230px', async ({
    page,
  }) => {
    const handle = sidebar.resizeHandle(page);
    await expect(handle).toHaveAttribute('aria-valuenow', '230');

    // Drag left past min bound (180px)
    const startBox = await getBox(handle);
    const midY = startBox.y + startBox.height / 2;
    await page.mouse.move(startBox.x + startBox.width / 2, midY);
    await page.mouse.down();
    await page.mouse.move(80, midY, { steps: 6 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute('aria-valuenow', '180');
    expect(Math.abs((await getBox(sidebar.root(page))).width - 180)).toBeLessThanOrEqual(2);

    // Drag right past max bound (340px)
    const minBox = await getBox(handle);
    await page.mouse.move(minBox.x + minBox.width / 2, minBox.y + minBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(480, minBox.y + minBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(handle).toHaveAttribute('aria-valuenow', '340');
    expect(Math.abs((await getBox(sidebar.root(page))).width - 340)).toBeLessThanOrEqual(2);

    // Double-click resets to 230px
    await handle.dblclick();
    await expect(handle).toHaveAttribute('aria-valuenow', '230');

    // Keyboard ArrowRight / ArrowLeft / Home
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '250');

    await page.keyboard.press('ArrowLeft');
    await expect(handle).toHaveAttribute('aria-valuenow', '240');

    await page.keyboard.press('Home');
    await expect(handle).toHaveAttribute('aria-valuenow', '230');
  });

  test('SIDE-07, SIDE-08: active file shows aria-current="page", sage dot, weight 500, and watched link icon', async ({
    page,
  }) => {
    const active = sidebar.activeFileItem(page);
    await expect(active).toHaveText(/patterns\.md/);
    await expect(active).toHaveAttribute('aria-current', 'page');

    const activeInfo = await active.evaluate((el) => {
      const btnStyle = window.getComputedStyle(el);
      const rowStyle = window.getComputedStyle(el.parentElement ?? el);
      const dot = el.querySelector<HTMLElement>('span[aria-hidden="true"]');
      const dotBg = dot ? window.getComputedStyle(dot).backgroundColor : null;
      return {
        fontWeight: btnStyle.fontWeight,
        rowBg: rowStyle.backgroundColor,
        dotBg,
      };
    });
    expect(Number.parseInt(activeInfo.fontWeight, 10)).toBe(500);
    expect(parseColor(activeInfo.rowBg).a).toBeGreaterThan(0);
    expect(activeInfo.dotBg).not.toBeNull();
    expect(rgbToHex(activeInfo.dotBg!)).toBe('#6ea89e');

    // Watched link icon on patterns.md
    await expect(active.getByLabel('Linked to patterns.js')).toBeVisible();

    // Inactive file styling
    const inactive = sidebar.fileItem(page, 'object-iteration.md');
    await expect(inactive).not.toHaveAttribute('aria-current', 'page');
    const inactiveColor = await inactive.evaluate((el) => window.getComputedStyle(el).color);
    expect(rgbToHex(inactiveColor)).toBe('#8e8b82');

    // Selecting another file updates active indicator and hides watch badge
    await inactive.click();
    await expect(sidebar.activeFileItem(page)).toHaveText(/object-iteration\.md/);
    await expect(titlebar.watchingPill(page)).toHaveCount(0);
  });

  test('SIDE-04: creating a new note in demo mode selects it and preserves unsaved edits in previous note', async ({
    page,
  }) => {
    const marker = 'UNSAVED_DEMO_MARKER_7391';
    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(` ${marker}`);
    await expect(editor).toContainText(marker);

    await sidebar.newNoteBtn(page).click();
    const input = sidebar.newNoteInput(page);
    await expect(input).toBeVisible();
    await input.fill('fresh-note');
    await input.press('Enter');

    await expect(sidebar.activeFileItem(page)).toHaveText(/fresh-note\.md/);
    await expect(titlebar.watchingPill(page)).toHaveCount(0);

    // Switch back to patterns.md and verify unsaved edit was NOT dropped
    await sidebar.fileItem(page, 'patterns.md').click();
    await expect(page.locator(CSS.cmContent)).toContainText(marker);
  });

  test('SIDE-04: pressing Escape during New Note creation cancels without creating a note', async ({
    page,
  }) => {
    const fileRows = sidebar.fileList(page).locator(':scope > span > button');
    const initialCount = await fileRows.count();

    await sidebar.newNoteBtn(page).click();
    const input = sidebar.newNoteInput(page);
    await expect(input).toBeVisible();
    await input.fill('cancelled-note');
    await input.press('Escape');

    await expect(input).toBeHidden();
    await expect(sidebar.fileItem(page, 'cancelled-note.md')).toHaveCount(0);
    expect(await fileRows.count()).toBe(initialCount);
  });

  test('SIDE-04: Rename updates file name, and Escape cancels without renaming', async ({
    page,
  }) => {
    // Cancel rename with Escape
    await sidebar.fileItem(page, 'object-iteration.md').hover();
    await sidebar.renameBtn(page, 'object-iteration.md').click();
    const renameInput = sidebar.renameInput(page, 'object-iteration.md');
    await expect(renameInput).toBeVisible();
    await renameInput.fill('should-not-rename.md');
    await renameInput.press('Escape');

    await expect(renameInput).toBeHidden();
    await expect(sidebar.fileItem(page, 'object-iteration.md')).toBeVisible();
    await expect(sidebar.fileItem(page, 'should-not-rename.md')).toHaveCount(0);

    // Confirm rename with Enter
    await sidebar.fileItem(page, 'object-iteration.md').hover();
    await sidebar.renameBtn(page, 'object-iteration.md').click();
    const renameInput2 = sidebar.renameInput(page, 'object-iteration.md');
    await renameInput2.fill('objects-renamed');
    await renameInput2.press('Enter');

    await expect(sidebar.fileItem(page, 'objects-renamed.md')).toBeVisible();
    await expect(sidebar.fileItem(page, 'object-iteration.md')).toHaveCount(0);
  });

  test('SIDE-04, A11Y-05, A11Y-07: Rename and Delete actions are keyboard-discoverable without mouse hover', async ({
    page,
  }) => {
    // Ensure pointer is completely outside the sidebar file list
    await page.mouse.move(700, 300);

    const fileBtn = sidebar.fileItem(page, 'patterns.md');
    await fileBtn.focus();
    await expect(fileBtn).toBeFocused();

    await expect(
      sidebar.renameBtn(page, 'patterns.md'),
      'Rename button must be reachable via keyboard focus without requiring mouse hover',
    ).toBeVisible();
    await expect(
      sidebar.deleteBtn(page, 'patterns.md'),
      'Delete button must be reachable via keyboard focus without requiring mouse hover',
    ).toBeVisible();
  });

  test('SIDE-04: deleting a note requires confirmation or offers undo', async ({
    page,
  }) => {
    await sidebar.fileItem(page, 'patterns.md').hover();
    await sidebar.deleteBtn(page, 'patterns.md').click();

    const confirmDialog = page.getByRole('dialog').filter({ hasText: /delete|remove/i });
    const confirmBtn = page.getByRole('button', { name: /^(confirm|delete)$/i });
    const undoBtn = page.getByRole('button', { name: /undo/i });
    const stillPresent = await sidebar.fileItem(page, 'patterns.md').isVisible().catch(() => false);
    const hasSafetyNet =
      stillPresent ||
      (await confirmDialog.isVisible().catch(() => false)) ||
      (await confirmBtn.isVisible().catch(() => false)) ||
      (await undoBtn.isVisible().catch(() => false));

    expect(
      hasSafetyNet,
      'Deleting a note must require confirmation or provide an undo affordance instead of deleting irreversibly on one click',
    ).toBe(true);
  });

  test('SIDE-04, STATE-03: deleting the last note clears the Watching pill and shows empty folder state', async ({
    page,
  }) => {
    const noteNames = [
      'patterns.md',
      'object-iteration.md',
      'class-static-inheritance.md',
      'array-object.md',
    ];
    for (const name of noteNames) {
      await sidebar.fileItem(page, name).hover();
      await sidebar.deleteBtn(page, name).click();
      const confirmDialog = page.getByRole('dialog').filter({ hasText: 'Delete note' });
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(confirmDialog).toBeHidden();
    }

    await expect(sidebar.emptyFolderMessage(page)).toBeVisible();
    await expect(sidebar.emptyFolderCreateBtn(page)).toBeVisible();
    await expect(
      titlebar.watchingPill(page),
      'Watching pill in titlebar must be cleared when the last note is deleted',
    ).toHaveCount(0);
  });

  test('SIDE-09, SIDE-10, SIDE-11: pinned 40px footer status text and theme toggle button', async ({
    page,
  }) => {
    const footer = sidebar.footer(page);
    const footerBox = await getBox(footer);
    const asideBox = await getBox(sidebar.root(page));

    expect(Math.abs(footerBox.height - 40)).toBeLessThanOrEqual(2);
    expect(Math.abs(footerBox.y + footerBox.height - (asideBox.y + asideBox.height))).toBeLessThanOrEqual(2);

    const statusBtn = sidebar.footerStatusBtn(page);
    await expect(statusBtn).toHaveText('Watching patterns.js');

    await sidebar.fileItem(page, 'object-iteration.md').click();
    await expect(statusBtn).toHaveText('Demo workspace');

    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'dark');
    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');
    await expect(
      page.getByRole('button', { name: 'Switch to Dark Stone' }),
    ).toBeVisible();

    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'dark');
  });
});

test.describe('Command Palette & Shortcuts (CMD-01 – CMD-14, A11Y-05 – A11Y-08)', () => {
  async function waitForDialogSettled(dialog: ReturnType<typeof commandPalette.dialog>) {
    await expect(dialog).toBeVisible();
    await expect
      .poll(
        async () =>
          dialog.evaluate((el) => {
            const transform = window.getComputedStyle(el).transform;
            const settledTransform =
              transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
            const runningAnimations = el
              .getAnimations()
              .filter((anim) => anim.playState === 'running').length;
            return settledTransform && runningAnimations === 0;
          }),
        { timeout: 2000 },
      )
      .toBe(true);
  }

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(LAPTOP_VIEWPORT);
    await waitForAppReady(page, { url: '/' });
  });

  test('CMD-01, CMD-04, A11Y-08: Ctrl+K opens centered 520px palette at ~16vh with scrim/blur, auto-focuses input, and Escape restores focus', async ({
    page,
  }) => {
    const trigger = titlebar.pauseLockToggle(page);
    await trigger.focus();
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Control+k');
    const dialog = commandPalette.dialog(page);
    await waitForDialogSettled(dialog);

    // Horizontal centering, 520px width, ~16vh top offset, inside viewport
    const box = await expectHorizontallyCentered(dialog, page, 4);
    expect(Math.abs(box.width - 520)).toBeLessThanOrEqual(4);
    const expectedTop = LAPTOP_VIEWPORT.height * 0.16;
    expect(
      Math.abs(box.y - expectedTop),
      `Expected palette top (~${expectedTop.toFixed(1)}px / 16vh), got ${box.y.toFixed(1)}px`,
    ).toBeLessThanOrEqual(16);
    await expectInsideViewport(dialog, page, { tolerancePx: 1, label: 'Command Palette' });

    // Backdrop scrim and blur
    const backdropStyle = await dialog.evaluate((el) => {
      const s = window.getComputedStyle(el, '::backdrop');
      return {
        backgroundColor: s.backgroundColor,
        backdropFilter: s.backdropFilter,
      };
    });
    expect(parseColor(backdropStyle.backgroundColor).a).toBeGreaterThan(0);
    expect(backdropStyle.backdropFilter).toContain('blur');

    // Search input auto-focused
    await expect(commandPalette.input(page)).toBeFocused();

    // Escape closes and restores focus
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('CMD-01: Command Palette remains horizontally centered and unclipped at 768×600', async ({
    page,
  }) => {
    await page.setViewportSize(NARROW_VIEWPORT);
    await page.keyboard.press('Control+k');
    const dialog = commandPalette.dialog(page);
    await waitForDialogSettled(dialog);

    await expectHorizontallyCentered(dialog, page, 4);
    await expectInsideViewport(dialog, page, { tolerancePx: 1, label: 'Command Palette (768×600)' });
  });

  test('CMD-02, CMD-03, CMD-14: grouped results (Files, View Modes, Actions) with keycaps, fuzzy filtering, and empty-match state', async ({
    page,
  }) => {
    await page.keyboard.press('Control+k');
    const results = commandPalette.results(page);
    await expect(results).toBeVisible();

    await expect(results.getByText('Files', { exact: true })).toBeVisible();
    await expect(results.getByText('View Modes', { exact: true })).toBeVisible();
    await expect(results.getByText('Actions', { exact: true })).toBeVisible();

    // Keycaps
    for (const keycap of ['Ctrl+1', 'Ctrl+2', 'Ctrl+3', 'Ctrl+O', 'Ctrl+Shift+P', 'Ctrl+,']) {
      await expect(results.getByText(keycap, { exact: true })).toBeVisible();
    }

    // Fuzzy search
    const input = commandPalette.input(page);
    await input.fill('swsp');
    await expect(commandPalette.item(page, /Switch to Split Mode/)).toBeVisible();

    // Empty-match state
    await input.fill('zzzz-no-such-command-999');
    await expect(commandPalette.emptyState(page)).toBeVisible();
  });

  test('CMD-12, A11Y-06: ArrowDown/ArrowUp moves aria-selected, scrolls active row into view, and Enter executes', async ({
    page,
  }) => {
    await page.keyboard.press('Control+k');
    const items = commandPalette.items(page);
    const total = await items.count();
    expect(total).toBeGreaterThanOrEqual(10);

    // First row should expose aria-selected="true"
    await expect(items.first()).toHaveAttribute('aria-selected', 'true');

    // Navigate near the bottom of the scrollable list
    for (let i = 0; i < total - 1; i += 1) {
      await page.keyboard.press('ArrowDown');
    }

    const lastItem = items.last();
    await expect(lastItem).toHaveAttribute('aria-selected', 'true');

    const navBox = await getBox(commandPalette.results(page));
    const lastBox = await getBox(lastItem);
    expect(
      lastBox.y + lastBox.height,
      `Expected active item (bottom=${lastBox.y + lastBox.height}) to be scrolled into view inside results container (bottom=${navBox.y + navBox.height})`,
    ).toBeLessThanOrEqual(navBox.y + navBox.height + 2);
    expect(lastBox.y).toBeGreaterThanOrEqual(navBox.y - 2);

    // ArrowUp wraps/moves back
    await page.keyboard.press('ArrowUp');
    await expect(items.nth(total - 2)).toHaveAttribute('aria-selected', 'true');

    // Filter and Enter executes selected item
    await commandPalette.input(page).fill('Switch to Raw Mode');
    await page.keyboard.press('Enter');
    await expect(commandPalette.dialog(page)).toBeHidden();
    await expect(titlebar.viewModeRadio(page, 'Raw')).toBeChecked();
  });

  test('A11Y-05, A11Y-06: Command Palette dialog has a direct accessible name', async ({
    page,
  }) => {
    await page.keyboard.press('Control+k');
    const dialog = commandPalette.dialog(page);
    await expect(dialog).toBeVisible();

    const accessibleName = await dialog.evaluate((el) => {
      const ariaLabel = el.getAttribute('aria-label')?.trim();
      if (ariaLabel) return ariaLabel;
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        return labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
          .filter(Boolean)
          .join(' ');
      }
      return '';
    });

    expect(
      accessibleName.length,
      'Command Palette <dialog> element must have a direct accessible name via aria-label or aria-labelledby',
    ).toBeGreaterThan(0);
  });

  test('CMD-05, CMD-06, CMD-07, CMD-08, CMD-13: Ctrl+1/2/3 and Ctrl+Shift+P work and call preventDefault()', async ({
    page,
  }) => {
    await page.evaluate(() => {
      (window as unknown as { __driftPrevented: Record<string, boolean> }).__driftPrevented = {};
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey) {
          const combo = `${e.shiftKey ? 'Shift+' : ''}${e.key.toLowerCase()}`;
          (window as unknown as { __driftPrevented: Record<string, boolean> }).__driftPrevented[combo] =
            e.defaultPrevented;
        }
      });
    });

    await page.keyboard.press('Control+2');
    await expect(titlebar.viewModeRadio(page, 'Split')).toBeChecked();

    await page.keyboard.press('Control+3');
    await expect(titlebar.viewModeRadio(page, 'Raw')).toBeChecked();

    await page.keyboard.press('Control+1');
    await expect(titlebar.viewModeRadio(page, 'Flow')).toBeChecked();

    await page.keyboard.press('Control+Shift+P');
    await expect(titlebar.pauseLockToggle(page)).toHaveAccessibleName('Resume auto-format');
    await expect(statusBar.rhythmTrigger(page)).toContainText('Paused');

    const prevented = await page.evaluate(
      () => (window as unknown as { __driftPrevented: Record<string, boolean> }).__driftPrevented,
    );
    expect(prevented['2']).toBe(true);
    expect(prevented['3']).toBe(true);
    expect(prevented['1']).toBe(true);
    expect(prevented['Shift+p']).toBe(true);
  });

  test('CMD-13, A11Y-08: global shortcuts do not leak through open Command Palette', async ({
    page,
  }) => {
    await expect(titlebar.viewModeRadio(page, 'Flow')).toBeChecked();
    await expect(titlebar.pauseLockToggle(page)).toHaveAccessibleName('Pause auto-format');

    await page.keyboard.press('Control+k');
    await expect(commandPalette.dialog(page)).toBeVisible();

    await page.keyboard.press('Control+2');
    await page.keyboard.press('Control+Shift+P');

    await expect(titlebar.viewModeRadio(page, 'Flow')).toBeChecked();
    await expect(titlebar.pauseLockToggle(page)).toHaveAccessibleName('Pause auto-format');
  });

  test('CMD-13, A11Y-08: global shortcuts do not leak through open Settings Drawer or Ollama inputs', async ({
    page,
  }) => {
    await expect(titlebar.viewModeRadio(page, 'Flow')).toBeChecked();
    await expect(titlebar.pauseLockToggle(page)).toHaveAccessibleName('Pause auto-format');

    await titlebar.settingsTrigger(page).click();
    await expect(settingsDrawer.dialog(page)).toBeVisible();

    await settingsDrawer.engineRadio(page, 'Local AI (Ollama)').click();
    const urlInput = settingsDrawer.ollamaUrlInput(page);
    await urlInput.focus();
    await expect(urlInput).toBeFocused();

    await page.keyboard.press('Control+3');
    await page.keyboard.press('Control+Shift+P');

    await expect(titlebar.viewModeRadio(page, 'Flow')).toBeChecked();
    await expect(titlebar.pauseLockToggle(page)).toHaveAccessibleName('Pause auto-format');
  });
});

test.describe('Settings Drawer (SET-01, SET-03, SET-05)', () => {
  async function waitForDrawerSettled(drawer: ReturnType<typeof settingsDrawer.dialog>) {
    await expect(drawer).toBeVisible();
    await expect
      .poll(
        async () =>
          drawer.evaluate((el) => {
            const style = window.getComputedStyle(el);
            const transform = style.transform;
            const settledTransform =
              transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
            const runningAnimations = el
              .getAnimations()
              .filter((anim) => anim.playState === 'running').length;
            return settledTransform && runningAnimations === 0;
          }),
        { timeout: 2000 },
      )
      .toBe(true);
  }

  test('SET-01: drawer fits inside right edge at 1280×720 with header padding, clear subtitle border, and unclipped shortcuts', async ({
    page,
  }) => {
    await page.setViewportSize(LAPTOP_VIEWPORT);
    await waitForAppReady(page, { url: '/' });

    await titlebar.settingsTrigger(page).click();
    const drawer = settingsDrawer.dialog(page);
    await waitForDrawerSettled(drawer);

    // Must fit completely inside viewport right edge (no 11px overflow)
    const drawerBox = await expectInsideViewport(drawer, page, {
      tolerancePx: 1,
      label: 'Settings drawer (1280×720)',
    });

    // Header top padding > 0
    const titleEl = drawer.getByText('Settings', { exact: true }).first();
    const titleBox = await getBox(titleEl);
    expect(
      titleBox.y - drawerBox.y,
      `Settings header title has insufficient top padding (${(titleBox.y - drawerBox.y).toFixed(2)}px)`,
    ).toBeGreaterThanOrEqual(8);

    // Subtitle must not touch or overlap header bottom divider
    const subtitleEl = drawer.getByText('Local-first preferences and auto-format rhythm');
    const subBox = await getBox(subtitleEl);
    const headerBorderGap = await subtitleEl.evaluate((el) => {
      const header = el.closest('header') ?? el.parentElement?.parentElement;
      if (!header) return 0;
      const hRect = header.getBoundingClientRect();
      const sRect = el.getBoundingClientRect();
      return hRect.bottom - sRect.bottom;
    });
    expect(
      headerBorderGap,
      `Settings subtitle touches/overlaps header divider (gap=${headerBorderGap.toFixed(2)}px, subBottom=${(subBox.y + subBox.height).toFixed(1)}px)`,
    ).toBeGreaterThanOrEqual(6);

    // Sticky footer must not overlap bottom Keyboard Shortcuts rows
    const footerEl = drawer.locator('.astryx-layout-footer, footer').first();
    const footerBox = await getBox(footerEl);
    const lastShortcutRow = drawer.getByText('Open Settings', { exact: true });
    await lastShortcutRow.scrollIntoViewIfNeeded();
    const lastRowBox = await getBox(lastShortcutRow);
    expectNoOverlap(lastRowBox, footerBox, 'Last shortcut row vs Done footer', 0.5);
    expect(lastRowBox.y + lastRowBox.height).toBeLessThanOrEqual(footerBox.y + 1);
  });

  test('SET-01: drawer fits completely inside right viewport edge at 1440×900', async ({
    page,
  }) => {
    await page.setViewportSize(REFERENCE_VIEWPORT);
    await waitForAppReady(page, { url: '/' });

    await titlebar.settingsTrigger(page).click();
    const drawer = settingsDrawer.dialog(page);
    await waitForDrawerSettled(drawer);

    await expectInsideViewport(drawer, page, {
      tolerancePx: 1,
      label: 'Settings drawer (1440×900)',
    });
  });

  test('SET-01, A11Y-08: Escape closes the Settings Drawer', async ({ page }) => {
    await page.setViewportSize(LAPTOP_VIEWPORT);
    await waitForAppReady(page, { url: '/' });

    await titlebar.settingsTrigger(page).click();
    const drawer = settingsDrawer.dialog(page);
    await expect(drawer).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('SET-01, SET-03: theme toggle, Panel Reset, Rhythm controls, and Ollama inputs work', async ({
    page,
  }) => {
    await page.setViewportSize(REFERENCE_VIEWPORT);
    await waitForAppReady(page, { url: '/' });

    // Customize sidebar width so Panel Reset becomes enabled
    const handle = sidebar.resizeHandle(page);
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '250');

    await titlebar.settingsTrigger(page).click();
    const drawer = settingsDrawer.dialog(page);
    await expect(drawer).toBeVisible();

    // Panel Reset
    const resetBtn = settingsDrawer.resetLayoutBtn(page);
    await expect(resetBtn).toBeEnabled();
    await resetBtn.click();
    await expect(drawer.getByText('Sidebar 230px · Split 48% / 52%')).toBeVisible();
    await expect(resetBtn).toBeDisabled();

    // Theme toggle
    await settingsDrawer.themeRadio(page, 'Warm Stone Paper').click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');

    // Rhythm controls
    await settingsDrawer.presetBtn(page, '10s').click();
    await expect(settingsDrawer.presetBtn(page, '10s')).toHaveAttribute('aria-pressed', 'true');
    await expect(statusBar.rhythmTrigger(page)).toContainText('10s');

    await settingsDrawer.pauseLockSwitch(page).click();
    await expect(statusBar.rhythmTrigger(page)).toContainText('Paused');
    await settingsDrawer.pauseLockSwitch(page).click();
    await expect(statusBar.rhythmTrigger(page)).toContainText('10s');

    await settingsDrawer.autoFormatSwitch(page).click();
    await expect(statusBar.rhythmTrigger(page)).toContainText('Manual');
    await settingsDrawer.autoFormatSwitch(page).click();

    await settingsDrawer.stripCommentsCheckbox(page).click();
    await expect(settingsDrawer.stripCommentsCheckbox(page)).not.toBeChecked();
    await settingsDrawer.arrowsToTablesCheckbox(page).click();
    await expect(settingsDrawer.arrowsToTablesCheckbox(page)).not.toBeChecked();

    // Ollama endpoint & model inputs
    await settingsDrawer.engineRadio(page, 'Local AI (Ollama)').click();
    const urlInput = settingsDrawer.ollamaUrlInput(page);
    const modelInput = settingsDrawer.ollamaModelInput(page);
    await expect(urlInput).toHaveValue('http://localhost:11434');
    await expect(modelInput).toHaveValue('qwen2.5:3b');

    await urlInput.fill('http://localhost:11435');
    await modelInput.fill('qwen2.5:7b');
    await expect(urlInput).toHaveValue('http://localhost:11435');
    await expect(modelInput).toHaveValue('qwen2.5:7b');

    await settingsDrawer.doneBtn(page).click();
    await expect(drawer).toBeHidden();
  });

  test('SET-05: theme preference persists across page reload', async ({ page }) => {
    await page.setViewportSize(REFERENCE_VIEWPORT);
    await waitForAppReady(page, { url: '/' });

    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'dark');
    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');

    await page.reload();
    await waitForAppReady(page);
    await expect(
      shell.themeRoot(page),
      'Selected Warm Stone Paper theme must persist across page reload',
    ).toHaveAttribute('data-theme', 'light');
  });
});
