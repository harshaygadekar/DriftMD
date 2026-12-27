import { expect, test } from '@playwright/test';
import { canvas, sidebar, splitView, titlebar } from './helpers/selectors';
import {
  clearTauriCalls,
  deleteExternalMockFile,
  emitSourceFileUpdated,
  getMockFiles,
  getTauriCalls,
  installTauriMock,
  renameReplaceExternalMockFile,
  writeExternalMockFile,
} from './helpers/tauriMock';

const ROOT = '/mock/practice-problems';

test.describe('Track A Note Safety (A1–A4 + CRLF)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('A1: same-stem closures.md + closures.js NEVER overwrites Markdown bytes without explicit linking', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: {
        'closures.md': 'HANDWRITTEN KEEP ME',
        'closures.js': 'const value = 1;',
      },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'closures.md').waitFor();

    // Opening a same-stem note must NOT auto-link or auto-watch closures.js.
    await expect(titlebar.watchingPill(page)).toHaveCount(0);
    expect(await getTauriCalls(page, 'watch_source_file')).toHaveLength(0);

    // Even if user switches to Split and manually selects closures.js to view side-by-side,
    // external updates to closures.js must NEVER touch closures.md without an explicit sync section.
    await titlebar.viewModeRadio(page, 'Split').click();
    await splitView.sourceSelect(page).selectOption(`${ROOT}/closures.js`);
    await expect(splitView.sourcePre(page)).toContainText('const value = 1;');

    await clearTauriCalls(page);
    await emitSourceFileUpdated(page, {
      sourcePath: `${ROOT}/closures.js`,
      targetMdPath: `${ROOT}/closures.md`,
      sourceContent: 'const value = 2;',
      convertedMarkdown: '```js\nconst value = 2;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
    });

    await expect(splitView.sourcePre(page)).toContainText('const value = 2;');
    await page.waitForTimeout(700);

    await expect(splitView.renderedPreview(page)).toContainText('HANDWRITTEN KEEP ME');
    expect(await getTauriCalls(page, 'write_file')).toHaveLength(0);
    const files = await getMockFiles(page);
    expect(files[`${ROOT}/closures.md`]).toBe('HANDWRITTEN KEEP ME');
  });

  test('A1: explicit synced section updates only its region while preserving outer prose, CRLF, undo, and manual edits', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: {
        'closures.md': 'HANDWRITTEN KEEP ME\r\n',
        'closures.js': 'const value = 1;',
      },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'closures.md').waitFor();

    await titlebar.viewModeRadio(page, 'Split').click();
    await splitView.sourceSelect(page).selectOption(`${ROOT}/closures.js`);
    await page.getByRole('button', { name: 'Insert synced section' }).click();

    await expect
      .poll(async () => (await getMockFiles(page))[`${ROOT}/closures.md`], { timeout: 2500 })
      .toContain('driftmd:sync source="closures.js"');

    // External update to closures.js updates ONLY the synced region.
    await emitSourceFileUpdated(page, {
      sourcePath: `${ROOT}/closures.js`,
      targetMdPath: `${ROOT}/closures.md`,
      sourceContent: 'const value = 2;',
      convertedMarkdown: '```js\nconst value = 2;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
    });

    await expect
      .poll(async () => (await getMockFiles(page))[`${ROOT}/closures.md`], { timeout: 2500 })
      .toContain('const value = 2;');

    const syncedDisk = (await getMockFiles(page))[`${ROOT}/closures.md`];
    expect(syncedDisk).toContain('HANDWRITTEN KEEP ME');
    expect(syncedDisk).toContain('\r\n');
    expect(syncedDisk.replace(/\r\n/g, '')).not.toContain('\n');

    // Undo in Split mode restores the prior synced content.
    await page.keyboard.press('Control+z');
    await expect
      .poll(async () => (await getMockFiles(page))[`${ROOT}/closures.md`], { timeout: 2500 })
      .toContain('const value = 1;');

    // Switch to Raw mode and manually edit inside the sync region.
    await titlebar.viewModeRadio(page, 'Raw').click();
    const editor = canvas.cmContent(page);
    await expect(editor).toContainText('const value = 1;');
    await editor.click();
    await page.keyboard.press('Control+a');
    const handEdited = syncedDisk.replace(/\r\n/g, '\n').replace('const value = 2;', 'const value = 999; // manual');
    await page.keyboard.insertText(handEdited);

    await expect
      .poll(async () => (await getMockFiles(page))[`${ROOT}/closures.md`], { timeout: 2500 })
      .toContain('const value = 999; // manual');

    // Subsequent external source updates must NOT overwrite the hand-edited sync region.
    await emitSourceFileUpdated(page, {
      sourcePath: `${ROOT}/closures.js`,
      targetMdPath: `${ROOT}/closures.md`,
      sourceContent: 'const value = 3;',
      convertedMarkdown: '```js\nconst value = 3;\n```',
      detectedLanguage: 'js',
      durationMs: 2,
    });
    await page.waitForTimeout(700);
    expect((await getMockFiles(page))[`${ROOT}/closures.md`]).toContain('const value = 999; // manual');
    expect((await getMockFiles(page))[`${ROOT}/closures.md`]).not.toContain('const value = 3;');
  });

  test('A2: clean buffer safely reloads on external edit and rename-replace', async ({ page }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Line 1' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').waitFor();
    await page.keyboard.press('Control+3');
    const editor = canvas.cmContent(page);
    await expect(editor).toHaveText('Line 1');

    await writeExternalMockFile(page, 'todo.md', 'Line 1\nEXTERNAL');
    await expect(editor).toContainText('EXTERNAL');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await renameReplaceExternalMockFile(page, 'todo.md', 'Line 1\nEXTERNAL\nRENAMED');
    await expect(editor).toContainText('RENAMED');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('A2: write-time conflict stops save & note switch, and Reload from disk recovers external version', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Base', 'other.md': 'Other' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').click();
    await expect(sidebar.activeFileItem(page)).toHaveText('todo.md');
    await page.keyboard.press('Control+3');
    const editor = canvas.cmContent(page);
    await expect(editor).toHaveText('Base');

    // External edit arrives before watcher notifies (tests write-time revision check).
    await writeExternalMockFile(page, 'todo.md', 'Base\nEXTERNAL', false);

    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type('\nLOCAL');

    // Attempting to switch notes triggers flush -> conflict -> vetoes switch!
    await sidebar.fileItem(page, 'other.md').click();

    const dialog = page.getByRole('alertdialog').filter({ hasText: 'File changed on disk' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('LOCAL');
    await expect(dialog).toContainText('EXTERNAL');
    await expect(sidebar.activeFileItem(page)).toHaveText('todo.md');

    await dialog.getByRole('button', { name: 'Reload from disk' }).click();
    await expect(dialog).toBeHidden();
    await expect(editor).toContainText('EXTERNAL');
    await expect(editor).not.toContainText('LOCAL');
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Base\nEXTERNAL');
  });

  test('A2: Save a copy preserves both disk and local versions and loads a valid revision for the copy', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Base' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').waitFor();
    await page.keyboard.press('Control+3');
    const editor = canvas.cmContent(page);

    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type('\nLOCAL');

    // External edit triggers watcher while buffer is dirty.
    await writeExternalMockFile(page, 'todo.md', 'Base\nEXTERNAL', true);

    const dialog = page.getByRole('alertdialog').filter({ hasText: 'File changed on disk' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Save a copy' }).click();
    await expect(dialog).toBeHidden();

    // Original file retains EXTERNAL; new copy has LOCAL and is open with a valid revision.
    await expect(sidebar.activeFileItem(page)).toHaveText('todo (conflict copy).md');
    let files = await getMockFiles(page);
    expect(files[`${ROOT}/todo.md`]).toBe('Base\nEXTERNAL');
    expect(files[`${ROOT}/todo (conflict copy).md`]).toBe('Base\nLOCAL');

    // Typing into the conflict copy saves cleanly without conflict (valid initial revision).
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' MORE');
    await expect
      .poll(async () => (await getMockFiles(page))[`${ROOT}/todo (conflict copy).md`], { timeout: 2500 })
      .toBe('Base\nLOCAL MORE');
    files = await getMockFiles(page);
    expect(files[`${ROOT}/todo.md`]).toBe('Base\nEXTERNAL');
  });

  test('A2: Explicit overwrite rejects stale conflict resolutions when disk changes again', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Base' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').waitFor();
    await page.keyboard.press('Control+3');
    const editor = canvas.cmContent(page);

    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type('\nLOCAL');
    await writeExternalMockFile(page, 'todo.md', 'Base\nEXTERNAL_1', true);

    const dialog = page.getByRole('alertdialog').filter({ hasText: 'File changed on disk' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('EXTERNAL_1');

    // Second external edit arrives silently before user clicks Overwrite disk.
    await writeExternalMockFile(page, 'todo.md', 'Base\nEXTERNAL_2', false);
    await dialog.getByRole('button', { name: 'Overwrite disk' }).click();

    // Stale overwrite MUST be rejected; dialog refreshes with EXTERNAL_2 and warning banner.
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('File updated again on disk');
    await expect(dialog).toContainText('EXTERNAL_2');
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Base\nEXTERNAL_2');

    // Second click now matches EXTERNAL_2's revision and succeeds.
    await dialog.getByRole('button', { name: 'Overwrite disk' }).click();
    await expect(dialog).toBeHidden();
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Base\nLOCAL');
  });

  test('A2: external deletion opens recovery dialog and allows recreating file on disk', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Keep this note' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').waitFor();
    await page.keyboard.press('Control+3');

    await deleteExternalMockFile(page, 'todo.md', true);

    const dialog = page.getByRole('alertdialog').filter({ hasText: 'File deleted on disk' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Keep this note');

    await dialog.getByRole('button', { name: 'Save & recreate' }).click();
    await expect(dialog).toBeHidden();
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Keep this note');
  });

  test('A3: delete confirmation cancels cleanly and trash_unavailable preserves file and shows error', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Important note' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').waitFor();

    // Cancel leaves file intact with zero delete IPC calls.
    await clearTauriCalls(page);
    await sidebar.fileItem(page, 'todo.md').hover();
    await sidebar.deleteBtn(page, 'todo.md').click();
    const deleteDialog = page.getByRole('dialog').filter({ hasText: 'Delete note' });
    await expect(deleteDialog).toContainText('Move todo.md to Trash');
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(deleteDialog).toBeHidden();
    expect(await getTauriCalls(page, 'rename_or_delete_note')).toHaveLength(0);
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Important note');

    // Inject trash_unavailable: file must NOT be removed from sidebar or disk.
    await page.evaluate(() => {
      window.__DRIFTMD_TAURI_MOCK__!.setFailCommand('rename_or_delete_note', {
        code: 'trash_unavailable',
        message: 'Trash backend unavailable',
      });
    });

    await sidebar.fileItem(page, 'todo.md').hover();
    await sidebar.deleteBtn(page, 'todo.md').click();
    await deleteDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(deleteDialog).toBeHidden();

    await expect(page.getByRole('alert')).toContainText(/Could not move todo\.md to Trash.*not deleted/);
    await expect(sidebar.fileItem(page, 'todo.md')).toBeVisible();
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Important note');
  });

  test('A4: failed save keeps buffer dirty and Retry save succeeds once disk recovers', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'todo.md': 'Original' },
      failCommands: {
        write_file: { code: 'io_error', message: 'Simulated atomic replace failure' },
      },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'todo.md').waitFor();
    await page.keyboard.press('Control+3');
    const editor = canvas.cmContent(page);

    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' updated');

    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Simulated atomic replace failure', { timeout: 2500 });
    await expect(alert.getByRole('button', { name: 'Retry save' })).toBeVisible();
    await expect(sidebar.footerStatusBtn(page)).toHaveText('Save failed · Unsaved');
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Original');

    // Recover write path and click Retry save.
    await page.evaluate(() => {
      window.__DRIFTMD_TAURI_MOCK__!.setFailCommand('write_file', null);
    });
    await alert.getByRole('button', { name: 'Retry save' }).click();

    await expect(alert).toHaveCount(0);
    await expect(sidebar.footerStatusBtn(page)).toHaveText('Saved locally');
    expect((await getMockFiles(page))[`${ROOT}/todo.md`]).toBe('Original updated');
  });

  test('CRLF: editing a CRLF file in Raw mode preserves CRLF line endings on save', async ({
    page,
  }) => {
    await installTauriMock(page, {
      files: { 'win.md': '# Title\r\n\r\nBody' },
    });
    await page.goto('/');
    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'win.md').waitFor();
    await page.keyboard.press('Control+3');
    const editor = canvas.cmContent(page);

    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' edited');

    await expect
      .poll(async () => (await getMockFiles(page))[`${ROOT}/win.md`], { timeout: 2500 })
      .toContain('edited');

    const saved = (await getMockFiles(page))[`${ROOT}/win.md`];
    expect(saved).toBe('# Title\r\n\r\nBody edited');
  });
});
