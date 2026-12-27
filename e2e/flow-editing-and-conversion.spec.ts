import { expect, test, type Page } from '@playwright/test';
import { getBox, trackErrors, waitForAppReady } from './helpers/assertions';
import { canvas, splitView, statusBar, titlebar } from './helpers/selectors';
import { getTauriCalls, installTauriMock } from './helpers/tauriMock';

interface CmStateSnapshot {
  doc: string;
  head: number;
  anchor: number;
}

async function readCmState(page: Page): Promise<CmStateSnapshot> {
  return page.locator('.cm-content').evaluate((el) => {
    type CmNode = HTMLElement & {
      cmTile?: {
        root?: {
          view?: {
            state: {
              doc: { toString: () => string };
              selection: { main: { head: number; anchor: number } };
            };
          };
        };
      };
      cmView?: {
        view?: {
          state: {
            doc: { toString: () => string };
            selection: { main: { head: number; anchor: number } };
          };
        };
      };
    };
    const getView = (node: Element | null) => {
      if (!node) return undefined;
      const cm = node as CmNode;
      return cm.cmTile?.root?.view ?? cm.cmView?.view;
    };
    const view = getView(el) ?? getView(el.closest('.cm-editor'));
    if (!view) {
      return { doc: el.textContent ?? '', head: 0, anchor: 0 };
    }
    return {
      doc: view.state.doc.toString(),
      head: view.state.selection.main.head,
      anchor: view.state.selection.main.anchor,
    };
  });
}

async function replaceEditorContent(page: Page, content: string): Promise<void> {
  const editor = canvas.cmContent(page);
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  if (content.length > 0) {
    await page.keyboard.insertText(content);
  }
}

test.describe('Flow & Raw Real-Keystroke Editing, Cursor Placement & Multi-Block Conversion', () => {
  test('Enter and Shift+Enter work cleanly on ordered lists in Flow and Raw without spawning/deleting markers or premature collapse', async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    await replaceEditorContent(page, '2. validate -> check input\n\n3. validating user input');

    // Real Enter at end of "3. validating user input" must go to the next line cleanly —
    // NOT spawn "\n\n4. " and NOT collapse the active block.
    await page.keyboard.press('Enter');
    await expect(canvas.activeRawLine(page)).toHaveCount(2);
    const activeAfterSingleEnter = (await canvas.activeRawLine(page).allTextContents()).join('\n');
    expect(activeAfterSingleEnter).toContain('3. validating user input');

    await page.keyboard.type('why /* email  = console.log(h+h) */');

    // Shift+Enter at end of block keeps the active block open and adds a new line.
    await page.keyboard.press('Shift+Enter');
    await expect(canvas.activeRawLine(page)).toHaveCount(3);
    await page.keyboard.type('extra detail line');

    // Double Enter cleanly separates into a new empty active block box at EOF.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(canvas.activeRawLine(page)).toHaveCount(1);
    await page.keyboard.type('4.');

    // Pressing Enter on "4." must insert a newline and MUST NOT delete "4.".
    await page.keyboard.press('Enter');
    const after4Enter = await readCmState(page);
    expect(after4Enter.doc).toContain('4.\n');
    expect(after4Enter.doc).not.toContain('5.');
    await expect(canvas.activeRawLine(page)).toHaveCount(2);

    await page.keyboard.type('next point body');
    const flowFinal = await readCmState(page);
    expect(flowFinal.doc).toBe(
      [
        '2. validate -> check input',
        '',
        '3. validating user input',
        'why /* email  = console.log(h+h) */',
        'extra detail line',
        '',
        '4.',
        'next point body',
      ].join('\n'),
    );

    // Switch to Raw mode and verify Enter / Shift+Enter on "4." and ordered list lines there too.
    await titlebar.viewModeRadio(page, 'Raw').click();
    await expect(canvas.rawEditorHost(page)).toBeVisible();
    await canvas.cmContent(page).click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('5.');
    await page.keyboard.press('Enter');
    await page.keyboard.type('raw enter works');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('raw shift enter works');

    const rawFinal = await readCmState(page);
    expect(rawFinal.doc).toContain('5.\nraw enter works\nraw shift enter works');

    expect(errors.consoleErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
    errors.dispose();
  });

  test('clicking the right edge of a settled block places caret at end-of-line, bottom sheet click focuses EOF, and EOF arrow keys unfold settled last block', async ({
    page,
  }) => {
    await installTauriMock(page, {
      initialConfig: { idleTimeoutMs: 1000, autoFormatEnabled: true },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    const doc = [
      '# Heading',
      '',
      '3. validating user input',
      'why /* email  = console.log(h+h) */',
      '',
      '4.',
    ].join('\n');
    await replaceEditorContent(page, doc);

    // Move caret up to Heading so blocks 3 and 4 settle cleanly.
    await canvas.settledBlocks(page).first().click();
    await expect(canvas.activeRawLine(page)).toContainText('# Heading');

    // Click near the right edge of line 2 of settled Block 3.
    const block3 = canvas.settledBlocks(page).filter({ hasText: 'validating user input' }).first();
    await expect(block3).toBeVisible();
    const box3 = await getBox(block3);
    await page.mouse.click(box3.x + box3.width - 12, box3.y + box3.height - 6);

    const afterClick3 = await readCmState(page);
    const expectedLine2End =
      afterClick3.doc.indexOf('why /* email  = console.log(h+h) */') +
      'why /* email  = console.log(h+h) */'.length;
    expect(
      afterClick3.head,
      'Clicking past the right edge of line 2 in a settled block must place the caret at end-of-line, not column 0',
    ).toBe(expectedLine2End);

    // Pressing Enter and typing appends cleanly on the next line after line 2.
    await page.keyboard.press('Enter');
    await page.keyboard.type('appended after click');
    const afterEnter3 = await readCmState(page);
    expect(afterEnter3.doc).toContain(
      'why /* email  = console.log(h+h) */\nappended after click',
    );

    // Now click to the right of single-line settled block "4." (well right of "4.", left of Edit Raw pill).
    const block4 = canvas.settledBlocks(page).last();
    await expect(block4).toBeVisible();
    const box4 = await getBox(block4);
    await page.mouse.click(box4.x + 140, box4.y + box4.height / 2);

    const afterClick4 = await readCmState(page);
    expect(afterClick4.head).toBe(afterClick4.doc.length);

    await page.keyboard.press('Enter');
    await page.keyboard.type('after four');
    const afterEnter4 = await readCmState(page);
    expect(afterEnter4.doc).toContain('4.\nafter four');

    // Wait for the last block to auto-settle with caret at EOF, then verify ArrowRight/End unfolds it.
    await expect(canvas.activeRawLine(page)).toHaveCount(0, { timeout: 4000 });
    await page.keyboard.press('ArrowRight');
    await expect(canvas.activeRawLine(page).first()).toBeVisible();
    const unfoldedText = (await canvas.activeRawLine(page).allTextContents()).join('\n');
    expect(unfoldedText).toContain('after four');

    // Click in the empty bottom padding of `.drift-sheet` below `.drift-cm-host` and verify EOF focus.
    await canvas.settledBlocks(page).first().click();
    await expect(canvas.activeRawLine(page)).toContainText('# Heading');

    const sheet = page.locator('.drift-sheet');
    const host = canvas.flowEditorHost(page);
    const sheetBox = await getBox(sheet);
    const hostBox = await getBox(host);
    const clickY = Math.min(sheetBox.y + sheetBox.height - 16, hostBox.y + hostBox.height + 32);
    await sheet.scrollIntoViewIfNeeded();
    await page.mouse.click(sheetBox.x + sheetBox.width / 2, clickY);

    const afterSheetClick = await readCmState(page);
    expect(afterSheetClick.head).toBe(afterSheetClick.doc.length);
    await page.keyboard.press('Enter');
    await page.keyboard.type('bottom click line');
    expect((await readCmState(page)).doc).toContain('after four\nbottom click line');
  });

  test('real-time multi-block conversion settles Case A + Case C into JS code cards and restores atomically with Ctrl+Z', async ({
    page,
  }) => {
    await installTauriMock(page, {
      initialConfig: {
        idleTimeoutMs: 1500,
        autoFormatEnabled: true,
        stripCodeComments: true,
        arrowsToTables: true,
      },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // Type Case A (Block 2), Case C (Block 3), and trailing `4.` using real keystrokes.
    await replaceEditorContent(page, '');
    await page.keyboard.type('2. validate -> check user input before saving');
    await page.keyboard.press('Enter');
    await page.keyboard.type('methods: Regex + .test(), .match(), .trim()');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/*');
    await page.keyboard.press('Enter');
    await page.keyboard.type('  emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/');
    await page.keyboard.press('Enter');
    await page.keyboard.type('  return emailPattern.test(rawEmail.trim())');
    await page.keyboard.press('Enter');
    await page.keyboard.type('*/');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('3. validating user input');
    await page.keyboard.press('Enter');
    await page.keyboard.type('why /* email  = console.log(h+h) */');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('4.');

    // Grace window (0–1000ms) must stay quiet.
    await page.waitForTimeout(300);
    await expect(canvas.settleOverlay(page)).toBeHidden();

    // After idle timeout, BOTH Block 2 and Block 3 convert in one reversible transaction.
    await expect(statusBar.undoBanner(page)).toBeVisible({ timeout: 5000 });

    const convertCalls = await getTauriCalls(page, 'convert_block');
    expect(convertCalls.length).toBeGreaterThanOrEqual(1);

    // Both JS snippets render as Shiki code cards in Flow mode alongside formatted Markdown.
    const flowHost = canvas.flowEditorHost(page);
    const emailCard = flowHost.locator('.drift-code-card').filter({ hasText: 'emailPattern' });
    const consoleCard = flowHost.locator('.drift-code-card').filter({ hasText: 'console.log(h+h)' });
    await expect(emailCard).toHaveCount(1);
    await expect(consoleCard).toHaveCount(1);
    await expect(emailCard).toContainText('js');
    await expect(consoleCard).toContainText('js');
    await expect(flowHost.locator('strong').filter({ hasText: 'validate' })).toBeVisible();
    await expect(flowHost.locator('code.drift-inline-code').filter({ hasText: '.test()' })).toBeVisible();

    // Single Ctrl+Z restores exact raw text for BOTH Block 2 and Block 3 atomically.
    await page.keyboard.press('Control+z');
    await expect(statusBar.undoBanner(page)).toBeHidden();
    const restored = await readCmState(page);
    expect(restored.doc).toContain('2. validate -> check user input before saving');
    expect(restored.doc).toContain('why /* email  = console.log(h+h) */');
    expect(restored.doc).toContain('4.');
  });

  test('disjoint dirty blocks are preserved across clicks, convert in one atomic transaction, and undo together', async ({
    page,
  }) => {
    await installTauriMock(page, {
      initialConfig: {
        idleTimeoutMs: 1500,
        autoFormatEnabled: true,
        stripCodeComments: true,
        arrowsToTables: true,
      },
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    await replaceEditorContent(
      page,
      [
        '# Top Heading',
        '',
        'Untouched middle paragraph stays intact.',
        '',
        'Bottom placeholder',
      ].join('\n'),
    );

    // Wait for initial paste to settle (idempotent, no changes).
    await page.waitForTimeout(1800);

    // Edit top block (Block 0) without waiting for settle.
    await canvas.settledBlocks(page).first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('a -> first');
    await page.keyboard.press('Enter');
    await page.keyboard.type('b -> second');

    // Immediately click past the untouched middle block to edit the bottom block.
    const bottomSettled = canvas.settledBlocks(page).filter({ hasText: 'Bottom placeholder' });
    await bottomSettled.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('x -> left');
    await page.keyboard.press('Enter');
    await page.keyboard.type('y -> right');

    // Wait for idle settle: BOTH disjoint blocks must convert in ONE transaction.
    const banner = statusBar.undoBanner(page);
    await expect(banner).toBeVisible({ timeout: 5000 });
    await expect(banner).toContainText('Formatted 2 blocks');

    const flowHost = canvas.flowEditorHost(page);
    await expect(flowHost.locator('table')).toHaveCount(2);
    await expect(flowHost).toContainText('Untouched middle paragraph stays intact.');

    // One Ctrl+Z restores BOTH disjoint blocks simultaneously.
    await page.keyboard.press('Control+z');
    await expect(banner).toBeHidden();
    const afterUndo = await readCmState(page);
    expect(afterUndo.doc).toContain('a -> first');
    expect(afterUndo.doc).toContain('x -> left');
    expect(afterUndo.doc).toContain('Untouched middle paragraph stays intact.');
  });

  test('renders multi-paragraph list items as separate paragraphs instead of collapsing text', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    const multiParaList = [
      '1. First paragraph inside item one.',
      '',
      '   Second paragraph inside item one.',
      '',
      '   ```js',
      '   const insideList = 42;',
      '   ```',
    ].join('\n');

    await titlebar.viewModeRadio(page, 'Raw').click();
    await replaceEditorContent(page, multiParaList);
    await titlebar.viewModeRadio(page, 'Split').click();

    const preview = splitView.renderedPreview(page);
    const listItem = preview.locator('ol > li').first();
    await expect(listItem).toBeVisible();
    await expect(listItem.locator('p')).toHaveCount(2);
    await expect(listItem.locator('p').nth(0)).toHaveText('First paragraph inside item one.');
    await expect(listItem.locator('p').nth(1)).toHaveText('Second paragraph inside item one.');
    await expect(listItem.locator('.drift-code-card')).toHaveCount(1);
  });
});
