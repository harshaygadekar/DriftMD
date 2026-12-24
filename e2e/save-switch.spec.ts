import { expect, test } from '@playwright/test';
import { canvas, sidebar } from './helpers/selectors';
import { getMockFiles, installTauriMock } from './helpers/tauriMock';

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
