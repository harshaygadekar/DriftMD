import { expect, type ConsoleMessage, type Locator, type Page, type Response } from '@playwright/test';
import { CSS } from './selectors';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FailedResponse {
  url: string;
  status: number;
  statusText: string;
  method: string;
}

export interface ErrorTracker {
  consoleErrors: string[];
  consoleWarnings: string[];
  pageErrors: string[];
  failedResponses: FailedResponse[];
  dispose: () => void;
}

/**
 * Attaches listeners for console errors/warnings, uncaught page errors, and
 * HTTP responses with status >= 400. Call `dispose()` in cleanup if needed.
 */
export function trackErrors(page: Page): ErrorTracker {
  const consoleErrors: string[] = [];
  const consoleWarnings: string[] = [];
  const pageErrors: string[] = [];
  const failedResponses: FailedResponse[] = [];

  const onConsole = (msg: ConsoleMessage): void => {
    const type = msg.type();
    if (type === 'error') {
      consoleErrors.push(msg.text());
    } else if (type === 'warning') {
      consoleWarnings.push(msg.text());
    }
  };

  const onPageError = (err: Error): void => {
    pageErrors.push(err.stack ?? err.message ?? String(err));
  };

  const onResponse = (res: Response): void => {
    if (res.status() >= 400) {
      failedResponses.push({
        url: res.url(),
        status: res.status(),
        statusText: res.statusText(),
        method: res.request().method(),
      });
    }
  };

  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('response', onResponse);

  return {
    consoleErrors,
    consoleWarnings,
    pageErrors,
    failedResponses,
    dispose: () => {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
    },
  };
}

/**
 * Returns a locator's bounding box, throwing a descriptive error if hidden/detached.
 */
export async function getBox(locator: Locator): Promise<Box> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error(`Expected visible locator ${locator.toString()} to have a bounding box.`);
  }
  return box;
}

/**
 * Asserts two bounding boxes do not overlap beyond `tolerancePx`.
 */
export function expectNoOverlap(
  boxA: Box,
  boxB: Box,
  label = 'elements',
  tolerancePx = 0.5,
): void {
  const overlapX = Math.min(boxA.x + boxA.width, boxB.x + boxB.width) - Math.max(boxA.x, boxB.x);
  const overlapY = Math.min(boxA.y + boxA.height, boxB.y + boxB.height) - Math.max(boxA.y, boxB.y);
  const hasOverlap = overlapX > tolerancePx && overlapY > tolerancePx;

  expect(
    hasOverlap,
    `Expected ${label} not to overlap (overlapX=${overlapX.toFixed(2)}px, overlapY=${overlapY.toFixed(2)}px, ` +
      `boxA=${JSON.stringify(boxA)}, boxB=${JSON.stringify(boxB)})`,
  ).toBe(false);
}

export interface ViewportCheckOptions {
  tolerancePx?: number;
  label?: string;
}

/**
 * Asserts a locator fits entirely within the current viewport bounds.
 */
export async function expectInsideViewport(
  locator: Locator,
  page: Page,
  opts: ViewportCheckOptions = {},
): Promise<Box> {
  const tolerancePx = opts.tolerancePx ?? 1;
  const label = opts.label ?? locator.toString();
  const viewport = page.viewportSize();
  if (!viewport) {
    throw new Error('Viewport size is unavailable on page.');
  }

  const box = await getBox(locator);

  expect(
    box.x,
    `${label} overflows left edge (x=${box.x})`,
  ).toBeGreaterThanOrEqual(-tolerancePx);
  expect(
    box.y,
    `${label} overflows top edge (y=${box.y})`,
  ).toBeGreaterThanOrEqual(-tolerancePx);
  expect(
    box.x + box.width,
    `${label} overflows right edge (right=${box.x + box.width}, viewport=${viewport.width})`,
  ).toBeLessThanOrEqual(viewport.width + tolerancePx);
  expect(
    box.y + box.height,
    `${label} overflows bottom edge (bottom=${box.y + box.height}, viewport=${viewport.height})`,
  ).toBeLessThanOrEqual(viewport.height + tolerancePx);

  return box;
}

/**
 * Asserts a locator's horizontal center matches the viewport's horizontal center.
 */
export async function expectHorizontallyCentered(
  locator: Locator,
  page: Page,
  tolerancePx = 2,
): Promise<Box> {
  const viewport = page.viewportSize();
  if (!viewport) {
    throw new Error('Viewport size is unavailable on page.');
  }

  const box = await getBox(locator);
  const center = box.x + box.width / 2;
  const expectedCenter = viewport.width / 2;

  expect(
    Math.abs(center - expectedCenter),
    `Expected element center (${center.toFixed(2)}px) to match viewport center (${expectedCenter.toFixed(2)}px) within ${tolerancePx}px`,
  ).toBeLessThanOrEqual(tolerancePx);

  return box;
}

/**
 * Parses a CSS pixel value string (e.g. `"28px"`, `"13.5px"`) into a number.
 * Returns `NaN` for non-pixel keywords like `"auto"` or `"none"`.
 */
export function parsePx(value: string): number {
  const trimmed = value.trim();
  if (trimmed === '0') return 0;
  const match = /^(-?\d+(?:\.\d+)?)px$/i.exec(trimmed);
  return match ? Number.parseFloat(match[1]) : Number.NaN;
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0');
}

/**
 * Parses `#rgb`, `#rrggbb`, `rgb(...)`, or `rgba(...)` (comma or space syntax).
 */
export function parseColor(input: string): RgbaColor {
  const value = input.trim();

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3) {
      return {
        r: Number.parseInt(raw[0] + raw[0], 16),
        g: Number.parseInt(raw[1] + raw[1], 16),
        b: Number.parseInt(raw[2] + raw[2], 16),
        a: 1,
      };
    }
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
      a: 1,
    };
  }

  const rgbMatch = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (rgbMatch) {
    const body = rgbMatch[1].trim();
    const parts = body.includes(',')
      ? body.split(',').map((p) => p.trim())
      : body.split(/[\s/]+/).map((p) => p.trim()).filter(Boolean);

    if (parts.length >= 3) {
      const parseChannel = (token: string): number =>
        token.endsWith('%')
          ? (Number.parseFloat(token) / 100) * 255
          : Number.parseFloat(token);
      const parseAlpha = (token: string | undefined): number => {
        if (!token) return 1;
        return token.endsWith('%')
          ? Number.parseFloat(token) / 100
          : Number.parseFloat(token);
      };
      return {
        r: clampByte(parseChannel(parts[0])),
        g: clampByte(parseChannel(parts[1])),
        b: clampByte(parseChannel(parts[2])),
        a: Math.max(0, Math.min(1, parseAlpha(parts[3]))),
      };
    }
  }

  throw new Error(`Unsupported color format: "${input}"`);
}

/**
 * Converts a CSS `rgb(...)`, `rgba(...)`, or hex color string to lowercase `#rrggbb`.
 */
export function rgbToHex(rgb: string): string {
  const { r, g, b } = parseColor(rgb);
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

function relativeLuminance(color: RgbaColor): number {
  const linearize = (channel: number): number => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(color.r) + 0.7152 * linearize(color.g) + 0.0722 * linearize(color.b);
}

/**
 * Computes WCAG 2.1 contrast ratio (1..21) between foreground and background colors.
 * Accepts hex (`#rrggbb` / `#rgb`) or `rgb(...)` / `rgba(...)`.
 */
export function contrastRatio(fg: string, bg: string): number {
  const bgColor = parseColor(bg);
  let fgColor = parseColor(fg);

  // Alpha-composite translucent foregrounds over the background color.
  if (fgColor.a < 1) {
    fgColor = {
      r: fgColor.r * fgColor.a + bgColor.r * (1 - fgColor.a),
      g: fgColor.g * fgColor.a + bgColor.g * (1 - fgColor.a),
      b: fgColor.b * fgColor.a + bgColor.b * (1 - fgColor.a),
      a: 1,
    };
  }

  const l1 = relativeLuminance(fgColor);
  const l2 = relativeLuminance(bgColor);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface WaitForAppReadyOptions {
  /** Optional path or full URL to navigate to before waiting (e.g. `'/'`). */
  url?: string;
  /** Whether to wait for CodeMirror `.cm-editor` to mount (default `true`). */
  waitForEditor?: boolean;
  /** Timeout per milestone in milliseconds (default `15_000`). */
  timeoutMs?: number;
}

/**
 * Waits until the DriftMD 4-region shell (`header`, `main`, status-bar `footer`),
 * CodeMirror editor (unless skipped), and web fonts are ready.
 */
export async function waitForAppReady(
  page: Page,
  options: WaitForAppReadyOptions = {},
): Promise<void> {
  const { url, waitForEditor = true, timeoutMs = 15_000 } = options;

  if (url !== undefined) {
    await page.goto(url);
  }

  await expect(page.locator(CSS.titlebar)).toBeVisible({ timeout: timeoutMs });
  await expect(page.locator(CSS.main)).toBeVisible({ timeout: timeoutMs });
  await expect(page.locator(CSS.statusBar)).toBeVisible({ timeout: timeoutMs });

  if (waitForEditor) {
    await expect(page.locator(CSS.cmEditor)).toBeVisible({ timeout: timeoutMs });
  }

  await page.evaluate(async () => {
    if ('fonts' in document && document.fonts?.ready) {
      await document.fonts.ready;
    }
  });
}

/**
 * Reads a map of computed CSS properties from the target locator.
 */
export async function getComputedSnapshot<K extends string>(
  locator: Locator,
  props: readonly K[],
): Promise<Record<K, string>> {
  return locator.evaluate(
    (el, propertyNames) => {
      const style = window.getComputedStyle(el);
      const out: Record<string, string> = {};
      for (const prop of propertyNames) {
        out[prop] = style.getPropertyValue(prop);
      }
      return out;
    },
    props,
  ) as Promise<Record<K, string>>;
}
