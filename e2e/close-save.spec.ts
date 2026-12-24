import { expect, test } from '@playwright/test';
import { canvas, sidebar, titlebar } from './helpers/selectors';
import { getMockFiles, getTauriCalls, installTauriMock } from './helpers/tauriMock';

test('closing from the titlebar waits for the pending edit', async ({ page }) => {
  await installTauriMock(page, { files: { 'a.md': 'first' } });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'a.md').waitFor();
  await page.keyboard.press('Control+3');
  const editor = canvas.cmContent(page);
  await expect(editor).toHaveText('first');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' draft');
  await titlebar.closeBtn(page).click();
  await expect.poll(async () => (await getTauriCalls(page, 'plugin:window|close')).length).toBe(1);
  const calls = (await getTauriCalls(page)).map(({ cmd }) => cmd);
  expect(calls.slice(0, calls.indexOf('plugin:window|close'))).toContain('write_file');
  expect((await getMockFiles(page))['/mock/practice-problems/a.md']).toBe('first draft');
});

test('OS close is vetoed on write failure and can be retried', async ({ page }) => {
  await installTauriMock(page, { files: { 'a.md': 'first' }, failCommands: { write_file: 'Disk full' } });
  await page.goto('/');
  await sidebar.openFolderBtn(page).click();
  await sidebar.fileItem(page, 'a.md').waitFor();
  await page.keyboard.press('Control+3');
  const editor = canvas.cmContent(page);
  await expect(editor).toHaveText('first');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' draft');
  const close = () => page.evaluate(() =>
    window.__DRIFTMD_TAURI_MOCK__!.emitEvent('tauri://close-requested', null));
  await close();
  await expect(page.getByRole('alert')).toContainText(/Disk full.*close again to retry/);
  await expect(editor).toHaveText('first draft');
  expect(await getTauriCalls(page, 'plugin:window|destroy')).toHaveLength(0);
  await page.evaluate(() => window.__DRIFTMD_TAURI_MOCK__!.setFailCommand('write_file', null));
  await close();
  await expect.poll(async () => (await getTauriCalls(page, 'plugin:window|destroy')).length).toBe(1);
  expect((await getMockFiles(page))['/mock/practice-problems/a.md']).toBe('first draft');
});
