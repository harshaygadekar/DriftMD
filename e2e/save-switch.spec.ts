import { expect, test } from '@playwright/test';
import { canvas, sidebar } from './helpers/selectors';
import { getMockFiles, installTauriMock } from './helpers/tauriMock';

test('quick switch saves both the source and its explicitly synced Markdown section before watcher delivery', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, {
    files: { 'a.md': 'before', 'a.js': '// before', 'b.md': 'other' },
    links: { 'a.md': 'a.js' },
  });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'a.md').waitFor();
  await page.keyboard.press('Control+2');
  await page.getByRole('button', { name: 'Insert synced section' }).click();
  await page.getByRole('button', { name: 'Edit source file' }).click();
  await page.locator('.drift-split-source-textarea').fill('// source revision');
  await sidebar.fileItem(page, 'b.md').click();
  await expect(sidebar.activeFileItem(page)).toHaveText('b.md');
  const files = await getMockFiles(page);
  expect(files['/mock/practice-problems/a.js']).toBe('// source revision');
  expect(files['/mock/practice-problems/a.md']).toContain('before');
  expect(files['/mock/practice-problems/a.md']).toContain('source revision');
  expect(files['/mock/practice-problems/b.md']).toBe('other');
});

test('confirmed deletion discards the draft even when writing it would fail', async ({ page }) => {
  await installTauriMock(page, {
    files: { 'a.md': 'first', 'b.md': 'second' },
    failCommands: { write_file: 'Read only' },
  });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'a.md').waitFor();
  await page.keyboard.press('Control+3');
  await canvas.cmContent(page).click();
  await page.keyboard.type(' draft');
  await sidebar.fileItem(page, 'a.md').hover();
  await sidebar.deleteBtn(page, 'a.md').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(canvas.cmContent(page)).toHaveText('second');
  expect((await getMockFiles(page))['/mock/practice-problems/a.md']).toBeUndefined();
});

test('switching notes before the debounce saves the last edit to the original file', async ({ page }) => {
  await installTauriMock(page, { files: { 'a.md': 'before', 'b.md': 'other' } });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'a.md').waitFor();
  await page.keyboard.press('Control+3');
  const editor = canvas.cmContent(page);
  await expect(editor).toHaveText('before');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' edit');
  await expect(editor).toHaveText('before edit');
  await sidebar.fileItem(page, 'b.md').click();
  await expect(editor).toHaveText('other');
  await sidebar.fileItem(page, 'a.md').click();
  await expect(sidebar.activeFileItem(page)).toHaveText('a.md');
  expect(await getMockFiles(page)).toMatchObject({
    '/mock/practice-problems/a.md': 'before edit',
    '/mock/practice-problems/b.md': 'other',
  });
  await expect(editor).toHaveText('before edit');
});

test('a failed write keeps the edited note open until retry succeeds', async ({ page }) => {
  await installTauriMock(page, {
    files: { 'a.md': 'first', 'b.md': 'second' },
    failCommands: { write_file: 'Disk full' },
  });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'a.md').waitFor();
  await page.keyboard.press('Control+3');
  const editor = canvas.cmContent(page);
  await expect(editor).toHaveText('first');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' draft');
  await sidebar.fileItem(page, 'b.md').click();
  await expect(page.getByText('Disk full')).toBeVisible();
  await expect(editor).toHaveText('first draft');
  await page.evaluate(() => window.__DRIFTMD_TAURI_MOCK__!.setFailCommand('write_file', null));
  await sidebar.fileItem(page, 'b.md').click();
  await expect(editor).toHaveText('second');
  expect((await getMockFiles(page))['/mock/practice-problems/a.md']).toBe('first draft');
});

test('Flow opens the first note with its heading rendered after a delayed read', async ({ page }) => {
  await installTauriMock(page, {
    files: { 'a.md': '# Heading\r\n\r\nLast paragraph' },
    commandDelayMs: { read_file: 250 },
  });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await expect(canvas.settledBlocks(page).first()).toContainText('Heading');
  await expect(canvas.activeRawFirst(page)).toHaveText('Last paragraph');
});
