import { readFileSync } from 'node:fs';
import { expect, test, type Locator } from '@playwright/test';
import { waitForAppReady } from './helpers/assertions';
import { canvas, sidebar, splitView, statusBar, titlebar } from './helpers/selectors';
import { DEFAULT_MOCK_WORKSPACE_ROOT, emitSourceFileUpdated, getTauriCalls, installTauriMock } from './helpers/tauriMock';

const note = readFileSync('e2e/helpers/mixed-note.txt', 'utf8').replace(/\r\n/g, '\n').trimEnd();
const snippet = 'function ()=>{\nconsole.log(hrsh)}';

async function checkPreview(host: Locator) {
  const question = host.locator('p').filter({ hasText: 'but how do you know' });
  await expect(question).toBeVisible();
  expect(await question.innerText()).toContain('but how do you know\nthat\n/*\nthe thing');
  const card = host.locator('.drift-code-card').filter({ hasText: 'console.log(hrsh)' });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('js');
  await expect(card.locator('pre code')).toHaveText(snippet);
  await expect(host).toContainText('hi');
}

for (const engineMode of ['local_instant', 'local_ollama'] as const) {
  test(`mixed note settles through ${engineMode} and survives Flow → Split → Raw`, async ({ page }) => {
    await installTauriMock(page, { initialConfig: { engineMode, idleTimeoutMs: 1000 }, ollamaOnline: true });
    await waitForAppReady(page, { url: '/' });
    await canvas.cmContent(page).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(note.slice(0, -4));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('hi');
    await expect(statusBar.undoBanner(page)).toBeVisible();
    const calls = await getTauriCalls(page, 'convert_block');
    expect(calls.at(-1)?.args?.req).toMatchObject({ rawText: note, config: { engineMode: 'local_instant' } });
    await checkPreview(canvas.flowEditorHost(page));

    await titlebar.viewModeRadio(page, 'Split').click();
    await checkPreview(splitView.renderedPreview(page));
    await titlebar.viewModeRadio(page, 'Raw').click();
    const lines = await canvas.cmContent(page).locator('.cm-line').allTextContents();
    expect(lines.join('\n')).toContain('```js\n' + snippet + '\n```');
    expect(lines.join('\n')).toContain('but how do you know\nthat\n/*\n');
    expect(lines.at(-1)).toBe('hi');
  });
}

for (const mode of ['Raw', 'Split'] as const) {
  test(`${mode} formats the note with visible offline fallback`, async ({ page }) => {
    await installTauriMock(page, { initialConfig: { engineMode: 'local_ollama' }, ollamaOnline: false });
    await waitForAppReady(page, { url: '/' });
    await titlebar.viewModeRadio(page, 'Raw').click();
    await canvas.cmContent(page).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(note);
    if (mode === 'Split') await titlebar.viewModeRadio(page, mode).click();
    await page.getByRole('button', { name: 'Format note', exact: true }).click();
    await expect(statusBar.root(page)).toContainText('Ollama offline');
    expect((await getTauriCalls(page, 'convert_document')).at(-1)?.args).toMatchObject({
      rawText: note, config: { engineMode: 'local_ollama' },
    });
    if (mode === 'Raw') await titlebar.viewModeRadio(page, 'Split').click();
    await checkPreview(splitView.renderedPreview(page));
  });
}

for (const mode of ['Raw', 'Split'] as const) {
  test(`${mode} Ctrl+Z restores the last format after the banner fades`, async ({ page }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });
    await titlebar.viewModeRadio(page, 'Raw').click();
    await canvas.cmContent(page).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(note);
    if (mode === 'Split') await titlebar.viewModeRadio(page, mode).click();
    await page.getByRole('button', { name: 'Format note', exact: true }).click();
    const banner = statusBar.undoBanner(page);
    await expect(banner).toBeVisible();
    await expect(banner).toBeHidden({ timeout: 6500 });
    await page.keyboard.press('Control+z');
    if (mode === 'Split') await titlebar.viewModeRadio(page, 'Raw').click();
    await expect.poll(async () =>
      (await canvas.cmContent(page).locator('.cm-line').allTextContents()).join('\n')
    ).toBe(note);
  });
}

for (const moveCaret of [false, true]) {
  test(`Flow settles a paste ending in blank lines ${moveCaret ? 'after caret movement' : 'without any keystroke'}`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await installTauriMock(page, { initialConfig: { idleTimeoutMs: 1000 } });
    await waitForAppReady(page, { url: '/' });
    await canvas.cmContent(page).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await page.evaluate(text => navigator.clipboard.writeText(text), note + '\n\n');
    await page.keyboard.press('Control+v');
    // A selection update in the trailing whitespace must not discard the paste.
    if (moveCaret) await page.keyboard.press('ArrowLeft');
    await expect(statusBar.undoBanner(page)).toBeVisible();
    await checkPreview(canvas.flowEditorHost(page));
    expect(await getTauriCalls(page, 'convert_block')).toHaveLength(1);
    await page.keyboard.press('Control+z');
    await expect(statusBar.undoBanner(page)).toBeHidden();
    await titlebar.viewModeRadio(page, 'Raw').click();
    expect((await canvas.cmContent(page).locator('.cm-line').allTextContents()).join('\n')).toBe(note + '\n\n');
  });
}

test('Split Ctrl+Z cannot revert a newer sync with identical Markdown', async ({ page }) => {
  const root = DEFAULT_MOCK_WORKSPACE_ROOT;
  const targetMdPath = `${root}/patterns.md`;
  await installTauriMock(page, {
    files: { [targetMdPath]: 'Layer 1: Cleaning', [`${root}/patterns.js`]: '// Cleaning' },
    links: { 'patterns.md': 'patterns.js' },
  });
  await waitForAppReady(page, { url: '/' });
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'patterns.md').click();
  await titlebar.viewModeRadio(page, 'Split').click();
  await page.getByRole('button', { name: 'Format note', exact: true }).click();
  await expect(statusBar.undoBanner(page)).toBeVisible();
  await emitSourceFileUpdated(page, {
    sourcePath: `${root}/patterns.js`, targetMdPath, sourceContent: '// Layer 1: Cleaning',
    convertedMarkdown: '## Layer 1: Cleaning', detectedLanguage: 'js', durationMs: 4,
  });
  await expect(statusBar.undoBanner(page)).toBeHidden({ timeout: 1500 });
  await page.keyboard.press('Control+z');
  await titlebar.viewModeRadio(page, 'Raw').click();
  await expect(canvas.cmContent(page)).toContainText('## Layer 1: Cleaning');
});

for (const headingReview of ['apply', 'keep'] as const) {
  test(`Local AI previews the heading before choosing ${headingReview}`, async ({ page }) => {
    await installTauriMock(page, { ollamaOnline: true, suggestHeading: true });
    await waitForAppReady(page, { url: '/' });
    await titlebar.viewModeRadio(page, 'Raw').click();
    const editor = canvas.cmContent(page);
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('Deployment checklist');
    await page.keyboard.press('Control+Shift+A');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('## Deployment checklist');
    await dialog.getByRole('button', {
      name: headingReview === 'apply' ? 'Apply heading' : 'Keep original',
    }).click();
    if (headingReview === 'apply') {
      await expect(editor).toHaveText('## Deployment checklist');
      await page.keyboard.press('Control+z');
    } else {
      await expect(statusBar.root(page)).toContainText('Note unchanged');
    }
    await expect(editor).toHaveText('Deployment checklist');
  });
}

test('a stale heading cannot overwrite a newer revision', async ({ page }) => {
  await installTauriMock(page, {
    ollamaOnline: true,
    suggestHeading: true,
    commandDelayMs: { 'convert_document': 800 },
  });
  await waitForAppReady(page, { url: '/' });
  await titlebar.viewModeRadio(page, 'Raw').click();
  const editor = canvas.cmContent(page);
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('Deployment checklist');
  await page.keyboard.press('Control+Shift+A');
  await expect.poll(async () => (await getTauriCalls(page, 'convert_document')).length).toBe(1);
  await page.keyboard.insertText(' updated');
  // Wait beyond the delayed suggestion.
  await page.waitForTimeout(1000);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(editor).toHaveText('Deployment checklist updated');
  await expect(statusBar.undoBanner(page)).toBeHidden();
});
