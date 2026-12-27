import { expect, test } from '@playwright/test';
import { waitForAppReady } from './helpers/assertions';
import {
  CSS,
  rhythmPopover,
  settingsDrawer,
  sidebar,
  splitView,
  statusBar,
  titlebar,
} from './helpers/selectors';
import {
  clearTauriCalls,
  DEFAULT_MOCK_PATTERNS_JS,
  DEFAULT_MOCK_WORKSPACE_ROOT,
  emitSourceFileUpdated,
  getMockFiles,
  getTauriCalls,
  installTauriMock,
  type ConversionConfig,
} from './helpers/tauriMock';

const VIEWPORT = { width: 1440, height: 900 };

test.describe('Tauri IPC Mocked Flows', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
  });

  test('WATCH-01, WATCH-02, IPC-04, IPC-05: Open folder invokes dialog & open_workspace_folder, lists files, and switching invokes read_file', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();

    await expect(sidebar.fileItem(page, 'patterns.md')).toBeVisible();
    await expect(sidebar.fileItem(page, 'object-iteration.md')).toBeVisible();
    await expect(sidebar.fileItem(page, 'class-static-inheritance.md')).toBeVisible();
    await expect(sidebar.fileItem(page, 'array-object.md')).toBeVisible();

    const dialogCalls = await getTauriCalls(page, 'plugin:dialog|open');
    expect(dialogCalls.length).toBeGreaterThanOrEqual(1);

    const openCalls = await getTauriCalls(page, 'open_workspace_folder');
    expect(openCalls.length).toBeGreaterThanOrEqual(1);
    expect(openCalls[0].args?.path).toBe(DEFAULT_MOCK_WORKSPACE_ROOT);

    const initialReadCalls = await getTauriCalls(page, 'read_file');
    expect(initialReadCalls.length).toBeGreaterThanOrEqual(1);
    expect(initialReadCalls[0].args?.path).toBe(
      `${DEFAULT_MOCK_WORKSPACE_ROOT}/array-object.md`,
    );

    // Switching to linked file triggers read_file and shows watched source badge
    await clearTauriCalls(page);
    await sidebar.fileItem(page, 'patterns.md').click();

    await expect(titlebar.watchingPill(page, 'patterns.js')).toBeVisible();
    const readCalls = await getTauriCalls(page, 'read_file');
    expect(readCalls).toHaveLength(1);
    expect(readCalls[0].args?.path).toBe(`${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.md`);

    // Ctrl+O shortcut also invokes plugin:dialog|open
    await clearTauriCalls(page);
    await page.keyboard.press('Control+o');
    await expect
      .poll(async () => (await getTauriCalls(page, 'plugin:dialog|open')).length)
      .toBeGreaterThanOrEqual(1);
  });

  test('WATCH-03, IPC-06: typing in a mocked workspace file triggers debounced (~500ms) write_file IPC call', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'object-iteration.md').click();
    await expect(sidebar.activeFileItem(page)).toHaveText(/object-iteration\.md/);

    await clearTauriCalls(page);
    const marker = 'DEBOUNCED_WRITE_MARKER_500MS';
    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(` ${marker}`);

    // Should not immediately fire before debounce window
    const immediateWrites = await getTauriCalls(page, 'write_file');
    expect(immediateWrites).toHaveLength(0);

    // Should fire after ~500ms debounce with updated content
    await expect
      .poll(
        async () => {
          const writes = await getTauriCalls(page, 'write_file');
          return writes.find((c) =>
            String(c.args?.content ?? '').includes(marker),
          );
        },
        { timeout: 2500 },
      )
      .toBeTruthy();

    const writes = await getTauriCalls(page, 'write_file');
    const matching = writes.find((c) => String(c.args?.content ?? '').includes(marker));
    expect(matching?.args?.path).toBe(`${DEFAULT_MOCK_WORKSPACE_ROOT}/object-iteration.md`);

    const mockFiles = await getMockFiles(page);
    expect(mockFiles[`${DEFAULT_MOCK_WORKSPACE_ROOT}/object-iteration.md`]).toContain(marker);
  });

  test('WATCH-05, WATCH-06, SPLIT-07, IPC-07: Split mode on linked note invokes watch_source_file and source-file-updated updates preview within 300ms', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'patterns.md').click();

    await expect
      .poll(async () => (await getTauriCalls(page, 'watch_source_file')).length)
      .toBeGreaterThanOrEqual(1);

    const watchCalls = await getTauriCalls(page, 'watch_source_file');
    expect(watchCalls[0].args?.sourcePath).toBe(`${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.js`);
    expect(watchCalls[0].args?.targetMdPath).toBe(`${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.md`);

    await titlebar.viewModeRadio(page, 'Split').click();
    await expect(splitView.leftPane(page)).toBeVisible();
    await expect(splitView.rightPane(page)).toBeVisible();

    // Explicit opt-in sync section required before source watcher modifies note Markdown.
    await page.getByRole('button', { name: 'Insert synced section' }).click();

    const updatedSource = `${DEFAULT_MOCK_PATTERNS_JS}\n// Live Watch Sync Heading 901`;
    const updatedMarkdown = '# Live Watch Sync Heading 901\n\nUpdated via companion watcher.';

    const startedAt = Date.now();
    const notified = await emitSourceFileUpdated(page, {
      sourcePath: `${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.js`,
      targetMdPath: `${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.md`,
      sourceContent: updatedSource,
      convertedMarkdown: updatedMarkdown,
      detectedLanguage: 'js',
      durationMs: 4,
    });
    expect(notified).toBeGreaterThanOrEqual(1);

    await expect(splitView.renderedPreview(page)).toContainText('Live Watch Sync Heading 901', {
      timeout: 300,
    });
    const elapsedMs = Date.now() - startedAt;
    expect(elapsedMs).toBeLessThanOrEqual(300);

    await expect(splitView.sourcePre(page)).toContainText('Live Watch Sync Heading 901');
  });

  test('WATCH-07, RHYTHM-10: when pauseLocked is true, source-file-updated must NOT overwrite active editor edits', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'patterns.md').click();

    const localEdit = 'USER_UNSAVED_EDIT_WHILE_PAUSED';
    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(` ${localEdit}`);
    await expect(editor).toContainText(localEdit);

    // Enable Pause Lock
    await page.keyboard.press('Control+Shift+P');
    await expect(titlebar.pauseLockToggle(page)).toHaveAccessibleName('Resume auto-format');

    await emitSourceFileUpdated(page, {
      sourcePath: `${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.js`,
      targetMdPath: `${DEFAULT_MOCK_WORKSPACE_ROOT}/patterns.md`,
      sourceContent: '// external update',
      convertedMarkdown: '# EXTERNAL_OVERWRITE_SHOULD_BLOCK',
      detectedLanguage: 'js',
      durationMs: 2,
    });

    await page.waitForTimeout(250);
    await expect(
      editor,
      'Active user edits must NOT be overwritten by source-file-updated while pauseLocked is true',
    ).toContainText(localEdit);
    await expect(editor).not.toContainText('EXTERNAL_OVERWRITE_SHOULD_BLOCK');
  });

  test('SIDE-04: creating, renaming, and deleting notes invoke IPC cleanly and rename resets stale linkedSource', async ({
    page,
  }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await expect(sidebar.fileItem(page, 'patterns.md')).toBeVisible();

    // Create
    await sidebar.newNoteBtn(page).click();
    const newInput = sidebar.newNoteInput(page);
    await newInput.fill('ipc-created');
    await newInput.press('Enter');

    await expect(sidebar.fileItem(page, 'ipc-created.md')).toBeVisible();
    const createCalls = await getTauriCalls(page, 'create_note');
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args?.folderPath).toBe(DEFAULT_MOCK_WORKSPACE_ROOT);
    expect(createCalls[0].args?.name).toBe('ipc-created');

    let files = await getMockFiles(page);
    expect(files[`${DEFAULT_MOCK_WORKSPACE_ROOT}/ipc-created.md`]).toBeDefined();

    // Rename linked patterns.md -> renamed-unlinked.md and verify stale linkedSource clears
    await sidebar.fileItem(page, 'patterns.md').click();
    await expect(titlebar.watchingPill(page, 'patterns.js')).toBeVisible();

    await sidebar.fileItem(page, 'patterns.md').hover();
    await sidebar.renameBtn(page, 'patterns.md').click();
    const renameInput = sidebar.renameInput(page, 'patterns.md');
    await renameInput.fill('renamed-unlinked');
    await renameInput.press('Enter');

    await expect(sidebar.fileItem(page, 'renamed-unlinked.md')).toBeVisible();
    const renameCalls = (await getTauriCalls(page, 'rename_or_delete_note')).filter(
      (c) => c.args?.action === 'rename',
    );
    expect(renameCalls).toHaveLength(1);
    expect(renameCalls[0].args?.newName).toBe('renamed-unlinked');

    // Renamed file stem no longer matches patterns.js; stale linkedSource must be cleared
    await expect(
      sidebar.fileItem(page, 'renamed-unlinked.md').getByLabel('Linked to patterns.js'),
      'Renaming a note so its stem no longer matches companion source must clear stale linkedSource',
    ).toHaveCount(0);

    // Delete ipc-created.md
    await sidebar.fileItem(page, 'ipc-created.md').hover();
    await sidebar.deleteBtn(page, 'ipc-created.md').click();
    const deleteDialog = page.getByRole('dialog').filter({ hasText: 'Delete note' });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(deleteDialog).toBeHidden();

    await expect(sidebar.fileItem(page, 'ipc-created.md')).toHaveCount(0);
    const deleteCalls = (await getTauriCalls(page, 'rename_or_delete_note')).filter(
      (c) => c.args?.action === 'delete',
    );
    expect(deleteCalls).toHaveLength(1);
    expect(deleteCalls[0].args?.path).toBe(`${DEFAULT_MOCK_WORKSPACE_ROOT}/ipc-created.md`);

    files = await getMockFiles(page);
    expect(files[`${DEFAULT_MOCK_WORKSPACE_ROOT}/ipc-created.md`]).toBeUndefined();
  });

  test('SET-02, IPC-08: load_config populates initial settings and changes invoke save_config with camelCase ConversionConfig', async ({
    page,
  }) => {
    await installTauriMock(page, {
      initialConfig: {
        idleTimeoutMs: 10000,
        autoFormatEnabled: false,
        pauseLocked: true,
        engineMode: 'local_ollama',
        stripCodeComments: false,
        arrowsToTables: false,
        ollamaUrl: 'http://localhost:11500',
        ollamaModel: 'llama3.2:3b',
      },
    });
    await waitForAppReady(page, { url: '/' });

    await expect
      .poll(async () => (await getTauriCalls(page, 'load_config')).length)
      .toBeGreaterThanOrEqual(1);

    await titlebar.settingsTrigger(page).click();
    const drawer = settingsDrawer.dialog(page);
    await expect(drawer).toBeVisible();

    await expect(settingsDrawer.autoFormatSwitch(page)).not.toBeChecked();
    await expect(settingsDrawer.pauseLockSwitch(page)).toBeChecked();
    await expect(settingsDrawer.presetBtn(page, '10s')).toHaveAttribute('aria-pressed', 'true');
    await expect(settingsDrawer.stripCommentsCheckbox(page)).not.toBeChecked();
    await expect(settingsDrawer.arrowsToTablesCheckbox(page)).not.toBeChecked();
    await expect(settingsDrawer.engineRadio(page, 'Local AI (Ollama)')).toBeChecked();
    await expect(settingsDrawer.ollamaUrlInput(page)).toHaveValue('http://localhost:11500');
    await expect(settingsDrawer.ollamaModelInput(page)).toHaveValue('llama3.2:3b');

    await clearTauriCalls(page);
    await settingsDrawer.engineRadio(page, 'Local Instant (<10ms)').click();
    await settingsDrawer.pauseLockSwitch(page).click();
    await settingsDrawer.autoFormatSwitch(page).click();
    await settingsDrawer.stripCommentsCheckbox(page).click();
    await settingsDrawer.arrowsToTablesCheckbox(page).click();
    await settingsDrawer.presetBtn(page, '2s').click();

    await expect
      .poll(async () => {
        const calls = await getTauriCalls(page, 'save_config');
        const last = calls[calls.length - 1]?.args?.config as Partial<ConversionConfig> | undefined;
        return last?.idleTimeoutMs;
      })
      .toBe(2000);

    const saveCalls = await getTauriCalls(page, 'save_config');
    const saved = saveCalls[saveCalls.length - 1].args?.config as Record<string, unknown>;
    expect(saved).toMatchObject({
      idleTimeoutMs: 2000,
      autoFormatEnabled: true,
      pauseLocked: false,
      engineMode: 'local_instant',
      stripCodeComments: true,
      arrowsToTables: true,
      ollamaUrl: 'http://localhost:11500',
      ollamaModel: 'llama3.2:3b',
    });
    // Ensure camelCase keys only (no snake_case drift)
    expect(Object.keys(saved).every((k) => !k.includes('_'))).toBe(true);
  });

  test('SET-02, STATE-05: Manual preset persists across page reload', async ({ page }) => {
    await installTauriMock(page);
    await waitForAppReady(page, { url: '/' });

    await statusBar.rhythmTrigger(page).click();
    await expect(rhythmPopover.root(page)).toBeVisible();
    await rhythmPopover.presetBtn(page, 'Manual').click();
    await expect(statusBar.rhythmTrigger(page)).toContainText('Manual');

    // Manual preset must be persisted via save_config (not dropped from ConversionConfig)
    await page.waitForTimeout(300);
    const saveCalls = await getTauriCalls(page, 'save_config');
    expect(
      saveCalls.length,
      'Selecting Manual preset must invoke save_config so manual mode persists across reload',
    ).toBeGreaterThanOrEqual(1);

    await page.reload();
    await waitForAppReady(page);
    await expect(statusBar.rhythmTrigger(page)).toContainText('Manual');
  });

  test('ENGINE-12, STATE-07, SET-04: offline Ollama falls back gracefully without blocking typing and Settings reports Ollama status', async ({
    page,
  }) => {
    await installTauriMock(page, {
      ollamaOnline: false,
      initialConfig: {
        engineMode: 'local_ollama',
        idleTimeoutMs: 2000,
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'object-iteration.md').click();

    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Layer 2: Offline Fallback Check');

    // Force convert triggers convert_block with local_ollama -> offline fallback note
    await page.keyboard.press('Control+Shift+Enter');

    await expect(
      statusBar.root(page),
      'Offline Ollama must surface a graceful fallback status note',
    ).toContainText(/Ollama offline|Local Instant/i);

    // Typing remains responsive after fallback
    await page.keyboard.type(' still-typing');
    await expect(editor).toContainText('still-typing');

    // Settings Drawer must invoke check_ollama_status and display Ollama offline status
    await titlebar.settingsTrigger(page).click();
    const drawer = settingsDrawer.dialog(page);
    await expect(drawer).toBeVisible();

    await expect
      .poll(async () => (await getTauriCalls(page, 'check_ollama_status')).length, {
        timeout: 1500,
      })
      .toBeGreaterThanOrEqual(1);
    await expect(drawer).toContainText(/offline|unreachable|disconnected/i);
  });

  test('IPC-09: injected write_file failure surfaces a visible error message', async ({
    page,
  }) => {
    await installTauriMock(page, {
      failCommands: {
        write_file: 'Disk full: failed to write file',
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.fileItem(page, 'object-iteration.md').click();

    const editor = page.locator(CSS.cmContent);
    await editor.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' FAIL_WRITE_TEST');

    await expect
      .poll(async () => (await getTauriCalls(page, 'write_file')).length, { timeout: 2500 })
      .toBeGreaterThanOrEqual(1);

    await expect(
      page.getByText(/Disk full|failed to write|Auto-save failed/i),
      'IPC write_file error must be surfaced to the user instead of silently swallowed',
    ).toBeVisible();
  });

  test('IPC-09: injected create_note failure surfaces a visible error message', async ({
    page,
  }) => {
    await installTauriMock(page, {
      failCommands: {
        create_note: 'Permission denied creating note',
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();
    await sidebar.newNoteBtn(page).click();
    const input = sidebar.newNoteInput(page);
    await input.fill('blocked-note');
    await input.press('Enter');

    await expect
      .poll(async () => (await getTauriCalls(page, 'create_note')).length, { timeout: 1500 })
      .toBeGreaterThanOrEqual(1);

    await expect(
      page.getByText(/Permission denied|Failed to create note/i),
      'IPC create_note error must be surfaced to the user instead of silently swallowed',
    ).toBeVisible();
  });

  test('IPC-09: injected open_workspace_folder failure surfaces a visible error message', async ({
    page,
  }) => {
    await installTauriMock(page, {
      failCommands: {
        open_workspace_folder: 'Folder unreadable',
      },
    });
    await waitForAppReady(page, { url: '/' });

    await sidebar.openFolderBtn(page).click();

    await expect
      .poll(async () => (await getTauriCalls(page, 'open_workspace_folder')).length, {
        timeout: 1500,
      })
      .toBeGreaterThanOrEqual(1);

    await expect(
      page.getByText(/Folder unreadable|Failed to open workspace folder/i),
      'IPC open_workspace_folder error must be surfaced to the user instead of silently swallowed',
    ).toBeVisible();
  });
});
