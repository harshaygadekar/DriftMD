import { expect, test } from '@playwright/test';
import { canvas, sidebar } from './helpers/selectors';

test('filter, recover from no matches and open the first result by keyboard', async ({ page }) => {
  await page.goto('/');
  const filter = page.getByRole('textbox', { name: 'Filter notes' });
  await filter.fill('missing');
  await expect(page.getByText('No matching notes')).toBeVisible();
  await filter.press('Escape');
  await expect(sidebar.fileItem(page, 'patterns.md')).toBeVisible();
  await filter.fill('OBJECT-ITER');
  await filter.press('Enter');
  await expect(sidebar.activeFileItem(page)).toHaveText('object-iteration.md');
  await expect(filter).toHaveValue('');
});

test('outline and toolbar edit the live document and respect undo', async ({ page }) => {
  await page.goto('/');
  await sidebar.fileItem(page, 'patterns.md').waitFor();
  await page.keyboard.press('Control+3');
  const outline = page.getByRole('navigation', { name: 'Document outline' });
  await outline.getByRole('button', { name: /Layer 1/ }).click();
  await page.keyboard.press('Shift+End');
  await page.getByRole('button', { name: 'Bold', exact: true }).click();
  await expect(canvas.cmContent(page)).toContainText('**## Layer 1');
  await page.keyboard.press('Control+z');
  await expect(canvas.cmContent(page)).not.toContainText('**## Layer 1');
});

test('apply and undo a starter without replacing the note title', async ({ page }) => {
  await page.goto('/');
  await sidebar.newNoteBtn(page).click();
  await sidebar.newNoteInput(page).fill('Review');
  await sidebar.newNoteInput(page).press('Enter');
  await page.getByRole('button', { name: 'Meeting', exact: true }).click();
  await expect(canvas.cmContent(page)).toContainText('Agenda');
  await page.getByRole('button', { name: 'Undo edit' }).click();
  await expect(canvas.cmContent(page)).not.toContainText('Agenda');
  await expect(canvas.cmContent(page)).toContainText('Review');
});

test('Split preserves literal regex escapes and jumps to the rendered heading', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await sidebar.fileItem(page, 'patterns.md').waitFor();
  await page.keyboard.press('Control+2');
  const preview = page.getByLabel('Rendered Markdown preview');
  await expect(preview).toContainText(String.raw`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`);
  await page.getByRole('navigation', { name: 'Document outline' })
    .getByRole('button', { name: /Layer 1/ }).click();
  await expect(preview.getByRole('heading', { name: /Layer 1/ })).toBeFocused();
});

test('Split respects Markdown pipe escaping inside regex table cells', async ({ page }) => {
  await page.goto('/');
  await sidebar.fileItem(page, 'patterns.md').waitFor();
  await page.keyboard.press('Control+3');
  await canvas.cmContent(page).click();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('| Pattern |\n| --- |\n| test = /a\\|b/ |');
  await page.keyboard.press('Control+2');
  await expect(page.getByLabel('Rendered Markdown preview').getByRole('cell')).toHaveText('test = /a|b/');
});
