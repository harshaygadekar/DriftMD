import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  contrastRatio,
  getComputedSnapshot,
  parsePx,
  rgbToHex,
  waitForAppReady,
} from './helpers/assertions';
import {
  canvas,
  CSS,
  rhythmPopover,
  shell,
  sidebar,
  splitView,
  statusBar,
  titlebar,
} from './helpers/selectors';
import { installTauriMock } from './helpers/tauriMock';

const MARKDOWN_REGRESSION_NOTE = `# Heading One

## Heading Two

- Bullet alpha
- Bullet beta

1. Ordered one
2. Ordered two

- [ ] Todo unchecked
- [x] Todo checked

Trailing active paragraph for Flow settlement.
`;

const SHIKI_SAMPLE_NOTE = `# Syntax Palette Sample

\`\`\`js
// Stone comment line
const label = "Rahul sharma";
const count = 42;
const pattern = /\\s+/g;
return label.trim().replace(pattern, " ");
\`\`\`

Trailing active paragraph.
`;

function parseDurationMs(value: string): number {
  const parts = value
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  let maxMs = 0;
  for (const part of parts) {
    if (part.endsWith('ms')) {
      maxMs = Math.max(maxMs, Number.parseFloat(part));
    } else if (part.endsWith('s')) {
      maxMs = Math.max(maxMs, Number.parseFloat(part) * 1000);
    }
  }
  return maxMs;
}

async function assertZeroGradients(page: Page, selectorsToCheck: string[]): Promise<void> {
  for (const selector of selectorsToCheck) {
    const loc = page.locator(selector).first();
    if ((await loc.count()) === 0) continue;
    const bgImage = await loc.evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(bgImage, `Expected zero gradients (backgroundImage === 'none') on ${selector}`).toBe(
      'none',
    );
  }
}

async function assertNoUnderline(locator: Locator, label: string): Promise<void> {
  const lines = await locator.evaluateAll((els) =>
    els.map((el) => ({
      text: (el.textContent ?? '').trim().slice(0, 40),
      decoration: getComputedStyle(el).textDecorationLine,
    })),
  );
  for (const entry of lines) {
    expect(
      entry.decoration,
      `Expected ${label} ("${entry.text}") not to be underlined, got "${entry.decoration}"`,
    ).toBe('none');
  }
}

test.describe('Themes, Flat Matte Surfaces, Typography, Markdown & Accessibility', () => {
  test('THEME-01 / THEME-03 / THEME-05 / THEME-12: Dark Stone default palette, zero gradients, flat matte layering', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'dark');

    const titleBg = rgbToHex(
      (await getComputedSnapshot(titlebar.root(page), ['background-color']))['background-color'],
    );
    const sideBg = rgbToHex(
      (await getComputedSnapshot(sidebar.root(page), ['background-color']))['background-color'],
    );
    const statusBg = rgbToHex(
      (await getComputedSnapshot(statusBar.root(page), ['background-color']))['background-color'],
    );
    const canvasBg = rgbToHex(
      (await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color'],
    );
    const activeRawBg = rgbToHex(
      (await getComputedSnapshot(canvas.activeRawLine(page).first(), ['background-color']))[
        'background-color'
      ],
    );
    const proseColor = rgbToHex(
      (await getComputedSnapshot(canvas.prose(page).locator('p').first(), ['color'])).color,
    );
    const sageToken = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--accent-sage').trim().toLowerCase(),
    );

    expect(titleBg).toBe('#141413');
    expect(sideBg).toBe('#141413');
    expect(statusBg).toBe('#141413');
    expect(canvasBg).toBe('#191918');
    expect(activeRawBg).toBe('#20201e');
    expect(proseColor).toBe('#eceae4');
    expect(proseColor).not.toBe('#ffffff');
    expect(sageToken).toBe('#6ea89e');

    // THEME-03: zero gradients anywhere
    await assertZeroGradients(page, [
      'html',
      'body',
      CSS.shell,
      CSS.titlebar,
      CSS.sidebar,
      CSS.statusBar,
      CSS.main,
      CSS.cmEditor,
      CSS.cmActiveLine,
      CSS.codeCard,
    ]);

    // THEME-12: flat matte layering (no heavy drop shadows on chrome, canvas, or code cards)
    for (const sel of [CSS.titlebar, CSS.sidebar, CSS.statusBar, CSS.main, CSS.codeCard]) {
      const boxShadow = await page.locator(sel).first().evaluate((el) => getComputedStyle(el).boxShadow);
      expect(boxShadow, `Expected flat surface (no box-shadow) on ${sel}`).toBe('none');
    }
  });

  test('THEME-02 / THEME-03 / THEME-04 / SIDE-11: Warm Stone Paper light toggle, flat surfaces, zero gradients', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');
    await expect(sidebar.themeToggle(page)).toHaveAttribute('aria-label', 'Switch to Dark Stone');

    const colorScheme = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
    expect(colorScheme).toBe('light');

    const titleBg = rgbToHex(
      (await getComputedSnapshot(titlebar.root(page), ['background-color']))['background-color'],
    );
    const sideBg = rgbToHex(
      (await getComputedSnapshot(sidebar.root(page), ['background-color']))['background-color'],
    );
    const statusBg = rgbToHex(
      (await getComputedSnapshot(statusBar.root(page), ['background-color']))['background-color'],
    );
    const canvasBg = rgbToHex(
      (await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color'],
    );
    const activeRawBg = rgbToHex(
      (await getComputedSnapshot(canvas.activeRawLine(page).first(), ['background-color']))[
        'background-color'
      ],
    );
    const proseColor = rgbToHex(
      (await getComputedSnapshot(canvas.prose(page).locator('p').first(), ['color'])).color,
    );
    const sageToken = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--accent-sage').trim().toLowerCase(),
    );

    expect(titleBg).toBe('#efece4');
    expect(sideBg).toBe('#efece4');
    expect(statusBg).toBe('#efece4');
    expect(canvasBg).toBe('#f7f5f0');
    expect(activeRawBg).toBe('#f0ede6');
    expect(proseColor).toBe('#1f1e1b');
    expect(proseColor).not.toBe('#000000');
    expect(sageToken).toBe('#3e7a70');

    // THEME-03: zero gradients in Warm Stone Paper
    await assertZeroGradients(page, [
      'html',
      'body',
      CSS.shell,
      CSS.titlebar,
      CSS.sidebar,
      CSS.statusBar,
      CSS.main,
      CSS.cmEditor,
      CSS.cmActiveLine,
      CSS.codeCard,
    ]);

    // Toggle back to Dark Stone cleanly
    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'dark');
  });

  test('THEME-07 / THEME-08 / THEME-09 / EDIT-13: font stacks, ligatures, tabular-nums, headings & inline code pills', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    const prose = canvas.prose(page);

    // THEME-07: font stacks & contextual ligatures
    const bodyFont = (await getComputedSnapshot(prose.first(), ['font-family']))['font-family'];
    expect(bodyFont).toMatch(/^"?DM Sans/);
    expect(await page.evaluate(async () => {
      const faces = await document.fonts.load('600 32px "DM Sans"');
      return faces.some((face) => face.status === 'loaded');
    })).toBe(true);

    const codePre = canvas.codeCards(page).first().locator('pre').first();
    const codeSnap = await getComputedSnapshot(codePre, ['font-family', 'font-variant-ligatures']);
    expect(codeSnap['font-family']).toMatch(/JetBrains Mono|Geist Mono|Cascadia Code|monospace/i);
    expect(codeSnap['font-variant-ligatures']).toContain('contextual');

    const rawLineSnap = await getComputedSnapshot(canvas.activeRawLine(page).first(), [
      'font-family',
      'font-variant-ligatures',
    ]);
    expect(rawLineSnap['font-family']).toMatch(/JetBrains Mono|Geist Mono|Cascadia Code|monospace/i);
    expect(rawLineSnap['font-variant-ligatures']).toContain('contextual');

    // THEME-08: tabular-nums on word count, slider readout, and Split line numbers
    expect(
      (await getComputedSnapshot(statusBar.wordCount(page), ['font-variant-numeric']))[
        'font-variant-numeric'
      ],
    ).toContain('tabular-nums');

    await statusBar.rhythmTrigger(page).click();
    await expect(rhythmPopover.root(page)).toBeVisible();
    const sliderReadout = rhythmPopover.root(page).locator('.drift-tabular').first();
    expect(
      (await getComputedSnapshot(sliderReadout, ['font-variant-numeric']))['font-variant-numeric'],
    ).toContain('tabular-nums');
    await page.keyboard.press('Escape');

    // THEME-09: calibrated heading scale (H1 43.2px/600, H2 22px/600 NOT 700, H3 16.5px/600)
    const h1Snap = await getComputedSnapshot(prose.locator('h1').first(), [
      'font-size',
      'font-weight',
      'line-height',
    ]);
    expect(parsePx(h1Snap['font-size'])).toBeCloseTo(43.2, 0);
    expect(h1Snap['font-weight']).toBe('600');
    expect(parsePx(h1Snap['line-height']) / parsePx(h1Snap['font-size'])).toBeCloseTo(1.12, 1);

    const h2Snap = await getComputedSnapshot(prose.locator('h2').first(), [
      'font-size',
      'font-weight',
      'line-height',
      'margin-top',
      'margin-bottom',
    ]);
    expect(parsePx(h2Snap['font-size'])).toBeCloseTo(22, 0);
    expect(h2Snap['font-weight']).toBe('600');
    expect(h2Snap['font-weight']).not.toBe('700');
    expect(parsePx(h2Snap['line-height']) / parsePx(h2Snap['font-size'])).toBeCloseTo(1.32, 1);
    expect(parsePx(h2Snap['margin-top'])).toBeCloseTo(16, 0);
    expect(parsePx(h2Snap['margin-bottom'])).toBeCloseTo(10, 0);

    const h3Snap = await getComputedSnapshot(prose.locator('h3').first(), [
      'font-size',
      'font-weight',
      'line-height',
      'margin-top',
      'margin-bottom',
    ]);
    expect(Math.abs(parsePx(h3Snap['font-size']) - 16.5)).toBeLessThanOrEqual(0.5);
    expect(h3Snap['font-weight']).toBe('600');
    expect(parsePx(h3Snap['line-height']) / parsePx(h3Snap['font-size'])).toBeCloseTo(1.4, 1);
    expect(parsePx(h3Snap['margin-top'])).toBeCloseTo(20, 0);
    expect(parsePx(h3Snap['margin-bottom'])).toBeCloseTo(8, 0);

    // Body prose: 15px / 1.7 / max-width 720px
    const pSnap = await getComputedSnapshot(prose.locator('p').first(), [
      'font-size',
      'line-height',
      'max-width',
    ]);
    expect(parsePx(pSnap['font-size'])).toBeCloseTo(15, 0);
    expect(parsePx(pSnap['line-height']) / parsePx(pSnap['font-size'])).toBeCloseTo(1.7, 1);
    expect(parsePx((await getComputedSnapshot(prose.first(), ['max-width']))['max-width'])).toBeCloseTo(
      720,
      0,
    );

    // EDIT-13: inline code pills (padding 1px 5px, radius 4px, margin-inline 0, 1px border)
    const inlineCode = prose.locator(':not(pre) > code').first();
    const inlineSnap = await getComputedSnapshot(inlineCode, [
      'padding-top',
      'padding-bottom',
      'padding-left',
      'padding-right',
      'border-top-left-radius',
      'margin-left',
      'margin-right',
      'border-top-width',
      'font-size',
    ]);
    expect(parsePx(inlineSnap['padding-top'])).toBeCloseTo(1, 0);
    expect(parsePx(inlineSnap['padding-bottom'])).toBeCloseTo(1, 0);
    expect(parsePx(inlineSnap['padding-left'])).toBeCloseTo(5, 0);
    expect(parsePx(inlineSnap['padding-right'])).toBeCloseTo(5, 0);
    expect(parsePx(inlineSnap['border-top-left-radius'])).toBeCloseTo(4, 0);
    expect(parsePx(inlineSnap['margin-left'])).toBe(0);
    expect(parsePx(inlineSnap['margin-right'])).toBe(0);
    expect(parsePx(inlineSnap['border-top-width'])).toBe(1);
    expect(Math.abs(parsePx(inlineSnap['font-size']) - 13)).toBeLessThanOrEqual(0.5);

    // THEME-08 (Split line numbers tabular-nums)
    await titlebar.viewModeRadio(page, 'Split').click();
    await expect(splitView.leftPane(page)).toBeVisible();
    const lineNumberSnap = await splitView
      .leftPane(page)
      .locator('.drift-tabular')
      .first()
      .evaluate((el) => getComputedStyle(el).fontVariantNumeric);
    expect(lineNumberSnap).toContain('tabular-nums');
  });

  test('EDIT-10 / EDIT-12 / THEME-10: settled code cards, Shiki stone syntax + italic comments, hairline tables', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installTauriMock(page, {
      files: {
        'shiki-sample.md': SHIKI_SAMPLE_NOTE,
        'patterns.md': `# Table Sample

| Token | Meaning |
| :--- | :--- |
| \`//\` | defines a regex |
| \`\\s\` | matches whitespace |

Trailing active paragraph.
`,
      },
    });
    await waitForAppReady(page, { url: '/' });
    await sidebar.openFolderBtn(page).click();
    await expect(sidebar.fileItem(page, 'shiki-sample.md')).toBeVisible();
    await sidebar.fileItem(page, 'patterns.md').click();
    await expect(titlebar.breadcrumb(page)).toContainText('patterns.md');

    // EDIT-12: Table styling — radius 8px, header tint, horizontal dividers only, NO vertical borders
    const tableWrap = canvas.main(page).locator('.drift-table-wrap').first();
    await expect(tableWrap).toBeVisible();
    const wrapSnap = await getComputedSnapshot(tableWrap, [
      'border-top-left-radius',
      'border-top-width',
      'overflow',
    ]);
    expect(parsePx(wrapSnap['border-top-left-radius'])).toBe(8);
    expect(parsePx(wrapSnap['border-top-width'])).toBe(1);
    expect(wrapSnap.overflow).toBe('hidden');

    const headerRowBg = await tableWrap
      .locator('thead tr')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(headerRowBg).not.toBe('rgba(0, 0, 0, 0)');

    const cellBorders = await tableWrap.locator('th, td').evaluateAll((cells) =>
      cells.map((c) => {
        const cs = getComputedStyle(c);
        return {
          tag: c.tagName,
          left: cs.borderLeftWidth,
          right: cs.borderRightWidth,
          bottom: cs.borderBottomWidth,
        };
      }),
    );
    expect(cellBorders.length).toBeGreaterThan(0);
    for (const c of cellBorders) {
      expect(parsePx(c.left), `No vertical left border on ${c.tag}`).toBe(0);
      expect(parsePx(c.right), `No vertical right border on ${c.tag}`).toBe(0);
    }

    // Open Shiki sample note to verify settled code block card + stone syntax + italic comments
    await sidebar.fileItem(page, 'shiki-sample.md').click();
    const card = canvas.codeCards(page, 'js').first();
    await expect(card).toBeVisible();

    const darkCardSnap = await getComputedSnapshot(card, [
      'background-color',
      'border-top-width',
      'border-top-left-radius',
    ]);
    expect(rgbToHex(darkCardSnap['background-color'])).toBe('#141413');
    expect(parsePx(darkCardSnap['border-top-width'])).toBe(1);
    expect(parsePx(darkCardSnap['border-top-left-radius'])).toBe(8);

    // Wait for async Shiki highlight
    const shikiPre = canvas.shikiMount(card).locator('pre.shiki');
    await expect(shikiPre).toBeVisible({ timeout: 10_000 });

    const darkTokens = await shikiPre.locator('span:not(.line)').evaluateAll((spans) =>
      spans.map((s) => ({
        text: (s.textContent ?? '').trim(),
        color: getComputedStyle(s).color,
        fontStyle: getComputedStyle(s).fontStyle,
      })),
    );
    const darkComment = darkTokens.find((t) => t.text.includes('Stone comment'));
    expect(darkComment, 'Expected Shiki comment token').toBeDefined();
    expect(rgbToHex(darkComment!.color)).toBe('#6e6b64');
    expect(darkComment!.fontStyle).toBe('italic');

    const darkKeyword = darkTokens.find((t) => t.text === 'const');
    expect(darkKeyword, 'Expected Shiki keyword token').toBeDefined();
    expect(rgbToHex(darkKeyword!.color)).toBe('#b898c9');

    const darkString = darkTokens.find((t) => t.text.includes('Rahul sharma'));
    expect(darkString, 'Expected Shiki string token').toBeDefined();
    expect(rgbToHex(darkString!.color)).toBe('#c8a878');

    // Switch to Warm Stone Paper and verify light card + light Shiki stone palette
    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');
    expect(
      rgbToHex((await getComputedSnapshot(card, ['background-color']))['background-color']),
    ).toBe('#efece4');

    await expect
      .poll(async () => {
        const spans = await canvas
          .shikiMount(card)
          .locator('pre.shiki span:not(.line)')
          .evaluateAll((els) =>
            els.map((s) => ({
              text: (s.textContent ?? '').trim(),
              color: getComputedStyle(s).color,
              fontStyle: getComputedStyle(s).fontStyle,
            })),
          );
        const comment = spans.find((t) => t.text.includes('Stone comment'));
        return comment ? `${comment.color}|${comment.fontStyle}` : '';
      })
      .toBe('rgb(138, 134, 124)|italic');

    const lightTokens = await canvas
      .shikiMount(card)
      .locator('pre.shiki span:not(.line)')
      .evaluateAll((spans) =>
        spans.map((s) => ({
          text: (s.textContent ?? '').trim(),
          color: getComputedStyle(s).color,
          fontStyle: getComputedStyle(s).fontStyle,
        })),
      );
    const lightComment = lightTokens.find((t) => t.text.includes('Stone comment'));
    expect(rgbToHex(lightComment!.color)).toBe('#8a867c');
    expect(lightComment!.fontStyle).toBe('italic');
    const lightKeyword = lightTokens.find((t) => t.text === 'const');
    expect(rgbToHex(lightKeyword!.color)).toBe('#7d4e96');
  });

  test('THEME-10 regression: Dark Stone CM6 syntax highlighting in Raw mode and active Flow lines uses readable dark tokens (no light-mode defaultHighlightStyle)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    await titlebar.viewModeRadio(page, 'Raw').click();
    await expect(canvas.rawEditorHost(page)).toBeVisible();

    const canvasBg = rgbToHex(
      (await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color'],
    );
    expect(canvasBg).toBe('#191918');

    const lowContrastTokens = await canvas
      .cmContent(page)
      .locator('.cm-line span')
      .evaluateAll(
        (spans, bg) => {
          const results: Array<{ text: string; color: string; ratio: number }> = [];
          const parseRgb = (str: string) => {
            const m = /rgba?\(([^)]+)\)/.exec(str);
            if (!m) return null;
            const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number.parseFloat);
            return { r: parts[0], g: parts[1], b: parts[2] };
          };
          const lum = (c: { r: number; g: number; b: number }) => {
            const lin = (v: number) => {
              const s = v / 255;
              return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
          };
          const bgRgb = parseRgb(bg);
          if (!bgRgb) return results;
          const bgL = lum(bgRgb);

          for (const s of spans) {
            const text = (s.textContent ?? '').trim();
            if (!text) continue;
            const color = getComputedStyle(s).color;
            const fgRgb = parseRgb(color);
            if (!fgRgb) continue;
            const fgL = lum(fgRgb);
            const ratio = (Math.max(fgL, bgL) + 0.05) / (Math.min(fgL, bgL) + 0.05);
            if (ratio < 4.5) {
              results.push({ text: text.slice(0, 30), color, ratio: Number(ratio.toFixed(2)) });
            }
          }
          return results;
        },
        `rgb(${0x19}, ${0x19}, ${0x18})`,
      );

    expect(
      lowContrastTokens,
      `Found low-contrast light-mode CM6 syntax tokens on Dark Stone (#191918): ${JSON.stringify(
        lowContrastTokens.slice(0, 10),
      )}`,
    ).toEqual([]);
  });

  test('Markdown list & heading regressions: ul/ol markers visible, task checkboxes rendered, headings not underlined in Raw or active Flow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installTauriMock(page, {
      files: {
        'lists-and-headings.md': MARKDOWN_REGRESSION_NOTE,
      },
    });
    await waitForAppReady(page, { url: '/' });
    await sidebar.openFolderBtn(page).click();
    await expect(sidebar.fileItem(page, 'lists-and-headings.md')).toBeVisible();

    await sidebar.fileItem(page, 'lists-and-headings.md').click();
    await expect(canvas.flowEditorHost(page)).toBeVisible();

    const prose = canvas.prose(page);

    // Unordered list must show bullet markers (not reset to list-style: none)
    const ul = prose.locator('ul').first();
    await expect(ul).toBeVisible();
    const ulStyle = await getComputedSnapshot(ul, ['list-style-type']);
    expect(ulStyle['list-style-type']).not.toBe('none');

    // Ordered list must show decimal numbers
    const ol = prose.locator('ol').first();
    await expect(ol).toBeVisible();
    const olStyle = await getComputedSnapshot(ol, ['list-style-type']);
    expect(olStyle['list-style-type']).toBe('decimal');

    // GFM task list (- [ ] / - [x]) must render checkbox inputs with correct checked state
    const checkboxes = prose.locator('input[type="checkbox"]');
    await expect(
      checkboxes,
      'Expected GFM task list items "- [ ]" and "- [x]" to render checkbox inputs',
    ).toHaveCount(2);
    await expect(checkboxes.nth(0)).not.toBeChecked();
    await expect(checkboxes.nth(1)).toBeChecked();

    // Active Flow heading lines must NOT be underlined
    const activeHeadingLine = canvas.activeRawLine(page).first();
    const activeText = (await activeHeadingLine.textContent()) ?? '';
    if (!activeText.includes('# Heading One')) {
      await prose.locator('h1').first().click();
    }
    await expect(activeHeadingLine).toContainText('# Heading One');
    await assertNoUnderline(activeHeadingLine, 'active Flow heading line');
    await assertNoUnderline(activeHeadingLine.locator('span'), 'active Flow heading spans');

    // Raw mode headings (# Heading One, ## Heading Two) must NOT be underlined
    await titlebar.viewModeRadio(page, 'Raw').click();
    await expect(canvas.rawEditorHost(page)).toBeVisible();
    const h1RawLine = canvas.cmContent(page).locator('.cm-line', { hasText: '# Heading One' }).first();
    const h2RawLine = canvas.cmContent(page).locator('.cm-line', { hasText: '## Heading Two' }).first();
    await assertNoUnderline(h1RawLine, 'Raw mode H1 line');
    await assertNoUnderline(h1RawLine.locator('span'), 'Raw mode H1 spans');
    await assertNoUnderline(h2RawLine, 'Raw mode H2 line');
    await assertNoUnderline(h2RawLine.locator('span'), 'Raw mode H2 spans');
  });

  test('A11Y-01: primary prose WCAG contrast >= 4.5:1 in Dark Stone and Warm Stone Paper', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // Dark Stone
    const darkFg = (await getComputedSnapshot(canvas.prose(page).locator('p').first(), ['color'])).color;
    const darkBg = (await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color'];
    const darkContrast = contrastRatio(darkFg, darkBg);
    expect(darkContrast, `Dark Stone prose contrast (${darkContrast.toFixed(2)}:1)`).toBeGreaterThanOrEqual(
      4.5,
    );

    // Warm Stone Paper
    await sidebar.themeToggle(page).click();
    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');
    const lightFg = (await getComputedSnapshot(canvas.prose(page).locator('p').first(), ['color'])).color;
    const lightBg = (await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color'];
    const lightContrast = contrastRatio(lightFg, lightBg);
    expect(
      lightContrast,
      `Warm Stone Paper prose contrast (${lightContrast.toFixed(2)}:1)`,
    ).toBeGreaterThanOrEqual(4.5);
  });

  test('A11Y-02: visible 2px solid sage focus ring when keyboard-tabbing chrome controls', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitForAppReady(page, { url: '/' });

    // Start keyboard focus before titlebar controls
    await titlebar.sidebarToggle(page).focus();

    const controlsToVerify = [
      titlebar.sidebarToggle(page),
      titlebar.commandPaletteTrigger(page),
      titlebar.pauseLockToggle(page),
      titlebar.settingsTrigger(page),
      sidebar.themeToggle(page),
      statusBar.rhythmTrigger(page),
    ];

    for (const control of controlsToVerify) {
      await control.focus();
      // Trigger :focus-visible by issuing a keyboard event (Shift does not mutate state)
      await page.keyboard.press('Shift');
      const snap = await getComputedSnapshot(control, [
        'outline-style',
        'outline-width',
        'outline-color',
      ]);
      const label = (await control.getAttribute('aria-label')) ?? 'control';
      expect(snap['outline-style'], `Expected solid focus ring on "${label}"`).toBe('solid');
      expect(parsePx(snap['outline-width']), `Expected >=2px focus ring on "${label}"`).toBeGreaterThanOrEqual(
        2,
      );
      expect(rgbToHex(snap['outline-color']), `Expected sage focus ring on "${label}"`).toBe('#6ea89e');
    }
  });

  test('A11Y-04: prefers-reduced-motion disables or shortens transitions (<= 80ms)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await waitForAppReady(page, { url: '/' });

    const sidebarDuration = parseDurationMs(
      (await getComputedSnapshot(sidebar.root(page), ['transition-duration']))['transition-duration'],
    );
    expect(sidebarDuration, 'sidebar transition-duration under reduced motion').toBeLessThanOrEqual(80);

    const winBtnDuration = parseDurationMs(
      (await getComputedSnapshot(titlebar.closeBtn(page), ['transition-duration']))[
        'transition-duration'
      ],
    );
    expect(winBtnDuration, 'window button transition-duration under reduced motion').toBeLessThanOrEqual(
      80,
    );

    const firstSettled = canvas.settledBlocks(page).first();
    await firstSettled.hover();
    const editRawDuration = parseDurationMs(
      (await getComputedSnapshot(firstSettled.locator(CSS.editRawPill), ['transition-duration']))[
        'transition-duration'
      ],
    );
    expect(
      editRawDuration,
      'Edit Raw pill transition-duration under reduced motion',
    ).toBeLessThanOrEqual(80);

    const copyBtnDuration = parseDurationMs(
      (await getComputedSnapshot(canvas.copyCodeBtn(page).first(), ['transition-duration']))[
        'transition-duration'
      ],
    );
    expect(copyBtnDuration, 'Copy button transition-duration under reduced motion').toBeLessThanOrEqual(
      80,
    );

    // Trigger idle countdown to inspect live .drift-cm-settle-label transition
    await canvas.activeRawLine(page).first().click();
    await page.keyboard.type(' x');
    await expect(canvas.settleLabel(page)).toBeVisible({ timeout: 4000 });
    const settleLabelDuration = parseDurationMs(
      (await getComputedSnapshot(canvas.settleLabel(page), ['transition-duration']))[
        'transition-duration'
      ],
    );
    expect(
      settleLabelDuration,
      'settle label transition-duration under reduced motion',
    ).toBeLessThanOrEqual(80);
  });

  test('ASTRYX-08: explicit data-theme overrides OS prefers-color-scheme cleanly', async ({
    page,
  }) => {
    // OS prefers light, DriftMD defaults to Dark Stone
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
    await waitForAppReady(page, { url: '/' });

    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'dark');
    expect(
      rgbToHex((await getComputedSnapshot(titlebar.root(page), ['background-color']))['background-color']),
    ).toBe('#141413');
    expect(
      rgbToHex((await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color']),
    ).toBe('#191918');
    expect(
      rgbToHex((await getComputedSnapshot(canvas.prose(page).locator('p').first(), ['color'])).color),
    ).toBe('#eceae4');

    // OS prefers dark, user explicitly selects Warm Stone Paper
    await page.emulateMedia({ colorScheme: 'dark' });
    await waitForAppReady(page, { url: '/' });
    await sidebar.themeToggle(page).click();

    await expect(shell.themeRoot(page)).toHaveAttribute('data-theme', 'light');
    expect(
      rgbToHex((await getComputedSnapshot(titlebar.root(page), ['background-color']))['background-color']),
    ).toBe('#efece4');
    expect(
      rgbToHex((await getComputedSnapshot(canvas.main(page).locator('.drift-sheet'), ['background-color']))['background-color']),
    ).toBe('#f7f5f0');
    expect(
      rgbToHex((await getComputedSnapshot(canvas.prose(page).locator('p').first(), ['color'])).color),
    ).toBe('#1f1e1b');
  });
});
