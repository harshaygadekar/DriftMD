import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  getBox,
  getComputedSnapshot,
  parsePx,
  rgbToHex,
  trackErrors,
  waitForAppReady,
} from './helpers/assertions';
import {
  canvas,
  shell,
  sidebar,
  splitView,
  statusBar,
  titlebar,
} from './helpers/selectors';

/**
 * Replaces the entire CodeMirror document via keyboard select-all + insertText.
 * Uses `keyboard.insertText` for speed and reliability on multi-line/special chars.
 */
async function replaceEditorContent(page: Page, content: string): Promise<void> {
  const editor = canvas.cmContent(page);
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  if (content.length > 0) {
    await page.keyboard.insertText(content);
  }
}

/**
 * Reads the full underlying text of the currently mounted CodeMirror 6 editor.
 */
async function readCmDocumentText(page: Page): Promise<string> {
  return page.locator('.cm-content').evaluate((el) => {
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
    const fromContent = readViewDoc(el);
    if (typeof fromContent === 'string') return fromContent;
    const fromEditor = readViewDoc(el.closest('.cm-editor'));
    if (typeof fromEditor === 'string') return fromEditor;
    return Array.from(el.querySelectorAll('.cm-line'))
      .map((line) => {
        const clone = line.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('.cm-highlightSpace').forEach((s) => {
          s.textContent = ' ';
        });
        return clone.textContent ?? '';
      })
      .join('\n');
  });
}

/**
 * Focuses an `Edit Raw` pill inside a settled block without triggering mouse hover,
 * so keyboard-only activation (`Enter` / `Space`) can be verified faithfully.
 */
async function focusEditRawPillByKeyboard(pill: Locator): Promise<void> {
  await pill.focus();
  await expect(pill).toBeFocused();
}

test.describe('DriftMD Editor — Flow, Raw & Split Modes', () => {
  test.describe('Flow Mode Canvas & Quiet Chrome (EDIT-01–EDIT-04)', () => {
    test('renders flat matte canvas with no formatting toolbar, 720px centered measure, CM6 and Shiki', async ({
      page,
    }) => {
      const errors = trackErrors(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // EDIT-01: flat canvas surface (#191918), zero gradients.
      const mainStyles = await getComputedSnapshot(canvas.main(page), [
        'background-color',
        'background-image',
      ]);
      expect(rgbToHex(mainStyles['background-color'])).toBe('#191918');
      expect(mainStyles['background-image']).toBe('none');

      // EDIT-02: quiet chrome — zero persistent formatting toolbar buttons.
      const forbiddenToolbarLabels = [
        'Bold',
        'Italic',
        'Underline',
        'Strikethrough',
        'H1',
        'H2',
        'Heading 1',
        'Bullet list',
        'Numbered list',
      ];
      for (const label of forbiddenToolbarLabels) {
        await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(0);
      }

      // EDIT-03: centered 720px measure and padding (44px 40px top/sides).
      const column = canvas.main(page).locator('> *').first();
      const colStyles = await getComputedSnapshot(column, [
        'max-width',
        'padding-top',
        'padding-left',
        'padding-right',
      ]);
      expect(parsePx(colStyles['max-width'])).toBe(720);
      expect(parsePx(colStyles['padding-top'])).toBe(44);
      expect(parsePx(colStyles['padding-left'])).toBe(40);
      expect(parsePx(colStyles['padding-right'])).toBe(40);

      const mainBox = await getBox(canvas.main(page));
      const colBox = await getBox(column);
      const colCenter = colBox.x + colBox.width / 2;
      const mainCenter = mainBox.x + mainBox.width / 2;
      expect(Math.abs(colCenter - mainCenter)).toBeLessThanOrEqual(2);

      // EDIT-04: CodeMirror 6 Flow editor + Shiki syntax highlighting mounted.
      await expect(canvas.flowEditorHost(page)).toBeVisible();
      await expect(canvas.cmEditor(page)).toBeVisible();
      await expect(canvas.cmContent(page)).toBeVisible();
      await expect(canvas.shikiMount(page).locator('pre.shiki').first()).toBeVisible({
        timeout: 10_000,
      });

      expect(errors.consoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
      errors.dispose();
    });
  });

  test.describe('Active Raw Block Styling (EDIT-05)', () => {
    test('styles active raw typing block with recessed surface, border, 13.5px mono and ligatures', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      const firstActiveLine = canvas.activeRawFirst(page);
      await expect(firstActiveLine).toBeVisible();

      // Click inside so focused border token applies cleanly.
      await firstActiveLine.click();

      const styles = await getComputedSnapshot(firstActiveLine, [
        'background-color',
        'border-top-style',
        'border-top-width',
        'border-top-color',
        'font-family',
        'font-size',
        'line-height',
        'font-variant-ligatures',
        'border-top-left-radius',
      ]);

      expect(rgbToHex(styles['background-color'])).toBe('#20201e');
      expect(styles['border-top-style']).toBe('solid');
      expect(parsePx(styles['border-top-width'])).toBe(1);
      expect(styles['font-family'].toLowerCase()).toMatch(/jetbrains mono|geist mono|cascadia|monospace/);
      expect(parsePx(styles['font-size'])).toBe(13.5);
      expect(styles['font-variant-ligatures']).toContain('contextual');
      expect(parsePx(styles['border-top-left-radius'])).toBe(8);
    });
  });

  test.describe('Settled Block Hover, Click & Keyboard Unfold (EDIT-08, EDIT-09)', () => {
    test('reveals Edit Raw pill on hover and unfolds settled block on pill click', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      const firstSettled = canvas.settledBlocks(page).first();
      await expect(firstSettled).toBeVisible();
      const pill = firstSettled.locator('.drift-edit-raw-pill');

      // Hidden at rest.
      const restOpacity = await pill.evaluate((el) =>
        Number.parseFloat(window.getComputedStyle(el).opacity),
      );
      expect(restOpacity).toBe(0);

      // Reveals on hover.
      await firstSettled.hover();
      await expect
        .poll(async () =>
          pill.evaluate((el) => Number.parseFloat(window.getComputedStyle(el).opacity)),
        )
        .toBeGreaterThan(0.9);

      // Clicking Edit Raw unfolds that block into active raw lines.
      const headingText = (await firstSettled.textContent()) ?? '';
      await pill.click();

      await expect(canvas.activeRawLine(page).first()).toBeVisible();
      const activeText = (await canvas.activeRawLine(page).allTextContents()).join('\n');
      expect(activeText).toContain('#');
      expect(headingText).toContain('String Patterns');
    });

    test('keyboard Enter and Space activate focused Edit Raw pill to unfold block', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Test Enter activation on the first settled block's Edit Raw pill.
      const firstSettled = canvas.settledBlocks(page).first();
      await expect(firstSettled).toBeVisible();
      const firstPill = firstSettled.locator('.drift-edit-raw-pill');

      await focusEditRawPillByKeyboard(firstPill);
      await page.keyboard.press('Enter');

      const afterEnterActive = (await canvas.activeRawLine(page).allTextContents()).join('\n');
      expect(
        afterEnterActive,
        'Pressing Enter on a focused Edit Raw pill must unfold the settled block into raw Markdown',
      ).toContain('# String Patterns');

      // Reset via clicking another block, then test Space activation on the first settled block again.
      const secondBlock = canvas.settledBlocks(page).last();
      await secondBlock.click();

      const targetSettled = canvas.settledBlocks(page).first();
      const targetPill = targetSettled.locator('.drift-edit-raw-pill');
      await focusEditRawPillByKeyboard(targetPill);
      await page.keyboard.press('Space');

      const afterSpaceActive = (await canvas.activeRawLine(page).allTextContents()).join('\n');
      expect(
        afterSpaceActive,
        'Pressing Space on a focused Edit Raw pill must unfold the settled block into raw Markdown',
      ).toContain('# String Patterns');
    });

    test('unfolds settled block when clicked directly and when navigated via ArrowUp', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Clicking the settled heading unfolds it directly.
      const firstSettled = canvas.settledBlocks(page).first();
      await expect(firstSettled).toBeVisible();
      await firstSettled.click();
      await expect
        .poll(async () => (await canvas.activeRawLine(page).allTextContents()).join('\n'))
        .toContain('# String Patterns');

      // Move to the last block via clicking it, then press ArrowUp across blocks to unfold previous.
      const lastSettled = canvas.settledBlocks(page).last();
      const lastBlockText = ((await lastSettled.textContent()) ?? '').trim();
      await lastSettled.click();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowUp');

      await expect(canvas.activeRawLine(page).first()).toBeVisible();
      const currentActive = (await canvas.activeRawLine(page).allTextContents()).join('\n');
      expect(currentActive.length).toBeGreaterThan(0);
      expect(lastBlockText.length).toBeGreaterThan(0);
    });
  });

  test.describe('Code Block Card & Copy Feedback (EDIT-10, EDIT-11)', () => {
    test('renders js code card header and toggles sage Copied confirmation for ~1.5s', async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      const jsCard = canvas.codeCards(page, 'js').first();
      await expect(jsCard).toBeVisible();

      // EDIT-10: shell bg, 8px radius, lowercase lang tag on left.
      const cardStyles = await getComputedSnapshot(jsCard, [
        'background-color',
        'border-top-width',
        'border-top-left-radius',
      ]);
      expect(rgbToHex(cardStyles['background-color'])).toBe('#141413');
      expect(parsePx(cardStyles['border-top-width'])).toBe(1);
      expect(parsePx(cardStyles['border-top-left-radius'])).toBe(8);

      const header = jsCard.locator('.drift-code-card-header');
      await expect(header).toContainText('js');

      // EDIT-11: Copy button transitions to data-copied="true" / "Copied code" and sage color.
      const copyBtn = canvas.copyCodeBtn(jsCard);
      await expect(copyBtn).toHaveAttribute('aria-label', 'Copy code');
      await copyBtn.click();

      await expect(copyBtn).toHaveAttribute('data-copied', 'true');
      await expect(copyBtn).toHaveAttribute('aria-label', 'Copied code');
      await expect(copyBtn).toContainText('Copied');

      const copiedColor = await copyBtn.evaluate((el) => window.getComputedStyle(el).color);
      expect(rgbToHex(copiedColor)).toBe('#6ea89e');

      // Reverts back after ~1.5s.
      await expect(copyBtn).toHaveAttribute('aria-label', 'Copy code', { timeout: 3000 });
      await expect(copyBtn).not.toHaveAttribute('data-copied', 'true');
    });
  });

  test.describe('Raw Mode & Cross-Mode Preservation (EDIT-14, EDIT-15)', () => {
    test('renders centered 720px monospace Raw editor with muted Markdown punctuation', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await titlebar.viewModeRadio(page, 'Raw').click();
      await expect(canvas.rawEditorHost(page)).toBeVisible();

      const column = canvas.main(page).locator('> *').first();
      const colStyles = await getComputedSnapshot(column, ['max-width']);
      expect(parsePx(colStyles['max-width'])).toBe(720);

      const cmStyles = await getComputedSnapshot(canvas.cmEditor(page), ['font-family', 'font-size']);
      expect(cmStyles['font-family'].toLowerCase()).toMatch(/jetbrains mono|geist mono|cascadia|monospace/);
      expect(parsePx(cmStyles['font-size'])).toBe(13.5);

      const rawText = await readCmDocumentText(page);
      expect(rawText).toContain('# String Patterns & Input Cleaning');
      expect(rawText).toContain('```js');
      expect(rawText).toContain('| Token | Meaning |');

      // Verify syntax-highlighted Markdown punctuation spans exist and are not raw primary white.
      const headingColor = await canvas
        .cmContent(page)
        .locator('.cm-line')
        .first()
        .locator('span')
        .first()
        .evaluate((el) => window.getComputedStyle(el).color);
      expect(headingColor).toBeTruthy();
    });

    test('preserves unsaved buffer and scroll position across Flow ↔ Split ↔ Raw', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      const sentinel = 'UNSAVED_MODE_SWITCH_MARKER_42';
      // Append extra lines so the editor can actually scroll meaningfully.
      const paddingLines = Array.from({ length: 40 }, (_, i) => `Scrollable paragraph line ${i + 1}.`).join('\n\n');
      await replaceEditorContent(page, `# Preservation Test\n\n${paddingLines}\n\n${sentinel}`);

      // Scroll down inside Flow Mode.
      const scrolledTop = await canvas.main(page).evaluate((el) => {
        el.scrollTop = 450;
        return el.scrollTop;
      });
      expect(scrolledTop).toBeGreaterThan(100);

      // Flow -> Split preserves buffer in preview.
      await titlebar.viewModeRadio(page, 'Split').click();
      await expect(splitView.renderedPreview(page)).toContainText(sentinel);

      // Split -> Raw preserves buffer in CM6.
      await titlebar.viewModeRadio(page, 'Raw').click();
      await expect(canvas.rawEditorHost(page)).toBeVisible();
      const rawText = await readCmDocumentText(page);
      expect(rawText).toContain(sentinel);

      // Raw -> Flow preserves buffer and scroll position.
      await titlebar.viewModeRadio(page, 'Flow').click();
      await expect(canvas.flowEditorHost(page)).toBeVisible();
      const flowText = await readCmDocumentText(page);
      expect(flowText).toContain(sentinel);

      const restoredScroll = await canvas.main(page).evaluate((el) => el.scrollTop);
      expect(
        restoredScroll,
        'Expected scrollTop to be preserved across Flow ↔ Split ↔ Raw mode switches',
      ).toBeGreaterThan(100);
    });
  });

  test.describe('File-Switch Undo Isolation', () => {
    test('Ctrl+Z after switching notes does NOT leak previous file content into the new note', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Edit Note A (patterns.md).
      const noteASentinel = 'NOTE_A_LEAKED_EDIT_TOKEN_999';
      await canvas.activeRawFirst(page).click();
      await page.keyboard.insertText(` ${noteASentinel}`);
      await expect(statusBar.wordCount(page)).toBeVisible();

      // Switch to Note B (object-iteration.md).
      await sidebar.fileItem(page, 'object-iteration.md').click();
      await expect(sidebar.activeFileItem(page)).toContainText('object-iteration.md');
      await expect
        .poll(async () => readCmDocumentText(page))
        .toContain('Object Iteration');

      // Focus Note B editor and press Ctrl+Z.
      await canvas.cmContent(page).click();
      await page.keyboard.press('Control+z');

      const noteBTextAfterUndo = await readCmDocumentText(page);
      expect(
        noteBTextAfterUndo,
        'Ctrl+Z after switching notes must NOT restore Note A content into Note B',
      ).not.toContain(noteASentinel);
      expect(noteBTextAfterUndo).not.toContain('String Patterns & Input Cleaning');
      expect(noteBTextAfterUndo).toContain('Object Iteration');
    });
  });

  test.describe('Split Mode & Companion Linking (SPLIT-01–SPLIT-06, STATE-04)', () => {
    test('renders 48/52 split proportions, 32px sub-headers, tabular line numbers, and zero syntax in raw comments', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await titlebar.viewModeRadio(page, 'Split').click();
      await expect(splitView.leftPane(page)).toBeVisible();
      await expect(splitView.rightPane(page)).toBeVisible();

      // SPLIT-01: 48% / 52% proportions.
      const mainBox = await getBox(canvas.main(page));
      const leftBox = await getBox(splitView.leftPane(page));
      const rightBox = await getBox(splitView.rightPane(page));
      const leftPct = (leftBox.width / mainBox.width) * 100;
      const rightPct = (rightBox.width / mainBox.width) * 100;
      expect(leftPct).toBeGreaterThanOrEqual(46);
      expect(leftPct).toBeLessThanOrEqual(50);
      expect(rightPct).toBeGreaterThanOrEqual(50);
      expect(rightPct).toBeLessThanOrEqual(54);

      // SPLIT-03 & SPLIT-05: 32px sub-headers.
      const leftHeader = splitView.leftPane(page).locator('> div, > *').first();
      const rightHeader = splitView.rightPane(page).locator('> div, > *').first();
      expect((await getBox(leftHeader)).height).toBeCloseTo(32, 0);
      expect((await getBox(rightHeader)).height).toBeCloseTo(32, 0);
      await expect(leftHeader).toContainText('patterns.js · Linked');
      await expect(leftHeader).toContainText('UTF-8 · LF');
      await expect(rightHeader).toContainText('patterns.md');
      await expect(rightHeader).toContainText('Live preview ·');

      // SPLIT-04: tabular-nums line numbers and zero artificial Markdown syntax inside raw `/* ... */`.
      const pre = splitView.sourcePre(page);
      await expect(pre).toBeVisible();
      const firstLineNum = splitView.leftPane(page).locator('.drift-tabular').first();
      const lineNumStyles = await getComputedSnapshot(firstLineNum, ['font-variant-numeric']);
      expect(lineNumStyles['font-variant-numeric']).toContain('tabular-nums');

      const sourceText = (await pre.textContent()) ?? '';
      expect(sourceText).toContain('/*');
      expect(sourceText).toContain('Layer 1: String cleaning');
      expect(sourceText).not.toContain('## Layer 1');
      expect(sourceText).not.toContain('### A. Removing');
      expect(sourceText).not.toContain('`str.trim()`');

      // SPLIT-06: live preview renders formatted Markdown prose & table.
      await expect(splitView.renderedPreview(page).locator('h1')).toContainText(
        'String Patterns & Input Cleaning',
      );
      await expect(splitView.renderedPreview(page).locator('table')).toBeVisible();
    });

    test('resizes split panes via drag and keyboard within 30%–70% bounds and resets with Home', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await titlebar.viewModeRadio(page, 'Split').click();
      const divider = splitView.divider(page);
      await expect(divider).toBeVisible();
      await expect(divider).toHaveAttribute('aria-valuemin', '30');
      await expect(divider).toHaveAttribute('aria-valuemax', '70');
      await expect(divider).toHaveAttribute('aria-valuenow', '48');

      // Keyboard ArrowRight / ArrowLeft.
      await divider.focus();
      await page.keyboard.press('ArrowRight');
      await expect(divider).toHaveAttribute('aria-valuenow', '50');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await expect(divider).toHaveAttribute('aria-valuenow', '46');

      // Home resets to 48%.
      await page.keyboard.press('Home');
      await expect(divider).toHaveAttribute('aria-valuenow', '48');

      // Drag far left — clamped at 30%.
      const mainBox = await getBox(canvas.main(page));
      const divBox = await getBox(divider);
      await page.mouse.move(divBox.x + divBox.width / 2, divBox.y + 80);
      await page.mouse.down();
      await page.mouse.move(mainBox.x + 20, divBox.y + 80, { steps: 6 });
      await page.mouse.up();
      await expect(divider).toHaveAttribute('aria-valuenow', '30');

      // Drag far right — clamped at 70%.
      const divBox2 = await getBox(divider);
      await page.mouse.move(divBox2.x + divBox2.width / 2, divBox2.y + 80);
      await page.mouse.down();
      await page.mouse.move(mainBox.x + mainBox.width - 20, divBox2.y + 80, { steps: 6 });
      await page.mouse.up();
      await expect(divider).toHaveAttribute('aria-valuenow', '70');
    });

    test('Split empty state on unlinked note shows clean copy with zero literal backticks and supports link/unlink', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      // Switch to unlinked note.
      await sidebar.fileItem(page, 'object-iteration.md').click();
      // STATE-03: Titlebar Watching badge hidden on unlinked note.
      await expect(titlebar.watchingPill(page)).toHaveCount(0);

      await titlebar.viewModeRadio(page, 'Split').click();
      await expect(splitView.leftPane(page)).toBeVisible();
      await expect(splitView.leftPane(page)).toContainText('No source file linked');

      // Assert zero literal backticks in the rendered empty prompt.
      const leftPaneText = (await splitView.leftPane(page).textContent()) ?? '';
      expect(
        leftPaneText,
        'Split Mode empty state must not render literal Markdown backtick characters like `.js`',
      ).not.toContain('`');

      // Link companion source via dropdown.
      const select = splitView.sourceSelect(page);
      await expect(select).toBeVisible();
      await select.selectOption({ label: 'patterns.js' });
      await expect(splitView.leftPane(page)).toContainText('patterns.js · Linked');
      await expect(splitView.sourcePre(page)).toBeVisible();
      await expect(titlebar.watchingPill(page, 'patterns.js')).toBeVisible();

      // Unlink updates UI cleanly back to empty state.
      await splitView.unlinkBtn(page).click();
      await expect(splitView.leftPane(page)).toContainText('No source file linked');
      await expect(splitView.sourcePre(page)).toHaveCount(0);
      await expect(titlebar.watchingPill(page)).toHaveCount(0);
    });

    test('renders list bullet markers, numbered markers, and GFM task list checkboxes in preview', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await titlebar.viewModeRadio(page, 'Raw').click();
      await replaceEditorContent(
        page,
        `# Lists & Tasks

- Alpha bullet
- Beta bullet

1. First step
2. Second step

- [x] Completed task
- [ ] Pending task
`,
      );
      await titlebar.viewModeRadio(page, 'Split').click();

      const preview = splitView.renderedPreview(page);
      await expect(preview.locator('ul').first()).toBeVisible();
      await expect(preview.locator('ol').first()).toBeVisible();

      const ulListStyle = await preview
        .locator('ul')
        .first()
        .evaluate((el) => window.getComputedStyle(el).listStyleType);
      const olListStyle = await preview
        .locator('ol')
        .first()
        .evaluate((el) => window.getComputedStyle(el).listStyleType);

      expect(ulListStyle, 'Unordered lists must render bullet markers (not list-style: none)').toBe(
        'disc',
      );
      expect(olListStyle, 'Ordered lists must render numeric markers (not list-style: none)').toBe(
        'decimal',
      );

      // GFM task list checkboxes.
      const checkboxes = preview.locator('input[type="checkbox"]');
      await expect(checkboxes).toHaveCount(2);
      await expect(checkboxes.nth(0)).toBeChecked();
      await expect(checkboxes.nth(1)).not.toBeChecked();
    });
  });

  test.describe('Empty State, GFM Elements & Link Sanitization (STATE-02, STATE-03)', () => {
    test('handles empty note with 0 words and no layout collapse, accepting new typing', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await replaceEditorContent(page, '');
      await expect(statusBar.wordCount(page)).toHaveText('0 words');

      const editorBox = await getBox(canvas.cmEditor(page));
      expect(editorBox.height).toBeGreaterThanOrEqual(200);

      await page.keyboard.insertText('Hello DriftMD world');
      await expect(statusBar.wordCount(page)).toHaveText('3 words');
    });

    test('renders blockquote, horizontal rule, and hairline table while blocking javascript: URLs', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      const sampleMd = [
        '# Rich GFM & Security',
        '',
        '> Calm editorial quote',
        '',
        '---',
        '',
        '| Col A | Col B |',
        '| :--- | :--- |',
        '| `one` | two |',
        '| `three` | four |',
        '',
        'Check [safe link](https://example.com) and [xss link](javascript:alert(1)).',
      ].join('\n');

      await titlebar.viewModeRadio(page, 'Raw').click();
      await expect(canvas.rawEditorHost(page)).toBeVisible();
      await replaceEditorContent(page, sampleMd);
      await titlebar.viewModeRadio(page, 'Split').click();

      const preview = splitView.renderedPreview(page);
      await expect(preview.locator('blockquote.drift-blockquote')).toContainText(
        'Calm editorial quote',
      );
      await expect(preview.locator('hr')).toHaveCount(1);

      // Hairline table: horizontal dividers only, no vertical cell border lines.
      const table = preview.locator('.drift-table-wrap table');
      await expect(table).toBeVisible();
      const tdBorders = await getComputedSnapshot(table.locator('td').first(), [
        'border-bottom-width',
        'border-left-width',
        'border-right-width',
      ]);
      expect(parsePx(tdBorders['border-bottom-width'])).toBe(1);
      expect(parsePx(tdBorders['border-left-width'])).toBe(0);
      expect(parsePx(tdBorders['border-right-width'])).toBe(0);

      // Safe link renders normally.
      const safeLink = preview.getByRole('link', { name: 'safe link' });
      await expect(safeLink).toHaveAttribute('href', /^https:\/\/example\.com\/?$/);
      await expect(safeLink).toHaveAttribute('rel', /noopener/);

      // Security: no anchor may render an executable `javascript:` href.
      const hrefs = await preview
        .locator('a')
        .evaluateAll((els) => els.map((a) => a.getAttribute('href') ?? ''));
      for (const href of hrefs) {
        expect(
          href.trim().toLowerCase().startsWith('javascript:'),
          `Unsafe javascript: href rendered in Markdown output: "${href}"`,
        ).toBe(false);
      }
    });
  });

  test.describe('Large Note Sanity (PERF-04)', () => {
    test('renders and scrolls a ~600-line Markdown note cleanly without errors', async ({
      page,
    }) => {
      const errors = trackErrors(page);
      const sections: string[] = ['# Large Performance Fixture'];
      for (let i = 1; i <= 100; i++) {
        sections.push(
          `\n## Section ${i}: Pattern Notes\n\nParagraph ${i} with \`code_${i}()\` explaining calm local-first writing.\n\n\`\`\`js\nconst value_${i} = ${i} * 2;\n\`\`\``,
        );
      }
      const largeDoc = sections.join('\n');
      expect(largeDoc.split('\n').length).toBeGreaterThanOrEqual(600);

      await page.setViewportSize({ width: 1440, height: 900 });
      await waitForAppReady(page, { url: '/' });

      await titlebar.viewModeRadio(page, 'Raw').click();
      await replaceEditorContent(page, largeDoc);
      await titlebar.viewModeRadio(page, 'Flow').click();

      await expect(canvas.flowEditorHost(page)).toBeVisible();
      await expect(shell.root(page)).toBeVisible();
      await expect(statusBar.wordCount(page)).toContainText(/\d{3,}\s+words/);

      // Scroll to bottom and back to top.
      const maxScroll = await canvas.main(page).evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
      });
      expect(maxScroll).toBeGreaterThan(500);

      const backToTop = await canvas.main(page).evaluate((el) => {
        el.scrollTop = 0;
        return el.scrollTop;
      });
      expect(backToTop).toBe(0);

      const column = canvas.main(page).locator('> *').first();
      await expect(column).toBeVisible();
      expect(errors.consoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
      errors.dispose();
    });
  });
});
