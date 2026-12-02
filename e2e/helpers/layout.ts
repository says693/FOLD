import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

/**
 * Verifies the document has no horizontal overflow beyond `tolerancePx` (default `1`).
 */
export async function assertNoHorizontalOverflow(
  page: Page,
  tolerancePx = 1,
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
  }));

  expect(
    metrics.scrollWidth,
    `Expected documentElement.scrollWidth (${metrics.scrollWidth}) <= clientWidth (${metrics.clientWidth}) + ${tolerancePx}`,
  ).toBeLessThanOrEqual(metrics.clientWidth + tolerancePx);
}

const DEFAULT_INTERACTIVE_SELECTOR =
  'button, [role="button"], [role="tab"], a[href], input:not([type="hidden"]), textarea, select';

interface ControlBox {
  label: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  clippedHorizontally: boolean;
}

/**
 * Verifies visible primary interactive controls have `width > 0 && height > 0`,
 * stay within horizontal viewport bounds (no horizontal clipping),
 * and do not overlap sibling interactive controls.
 */
export async function assertNoOverlapOrClip(
  page: Page,
  selector = DEFAULT_INTERACTIVE_SELECTOR,
): Promise<void> {
  const result = await page.evaluate((sel) => {
    const viewportWidth = document.documentElement.clientWidth;
    const nodes = Array.from(document.querySelectorAll(sel));
    const visibleControls: { el: Element; box: ControlBox }[] = [];
    const zeroSized: string[] = [];
    const clipped: string[] = [];

    const describe = (el: Element) => {
      const tag = el.tagName.toLowerCase();
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 32);
      const aria = el.getAttribute('aria-label') ?? '';
      return `${tag}[${aria || text || el.className || 'control'}]`;
    };

    const isActuallyVisible = (el: Element): boolean => {
      if (el.getAttribute('aria-hidden') === 'true') return false;
      if (el instanceof HTMLInputElement && el.type === 'file') return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
        return false;
      }
      if (el.classList.contains('sr-only')) return false;
      let cur: Element | null = el;
      while (cur) {
        const s = getComputedStyle(cur);
        if (s.display === 'none' || s.visibility === 'hidden') return false;
        cur = cur.parentElement;
      }
      return true;
    };

    for (const el of nodes) {
      if (!isActuallyVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      // Skip elements intentionally scrolled far offscreen vertically unless zero-sized
      if (rect.width <= 0 || rect.height <= 0) {
        zeroSized.push(describe(el));
        continue;
      }
      const clippedHorizontally = rect.left < -1 || rect.right > viewportWidth + 1;
      if (clippedHorizontally) {
        clipped.push(`${describe(el)} (left=${Math.round(rect.left)}, right=${Math.round(rect.right)}, vw=${viewportWidth})`);
      }
      visibleControls.push({
        el,
        box: {
          label: describe(el),
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
          clippedHorizontally,
        },
      });
    }

    const overlaps: string[] = [];
    for (let i = 0; i < visibleControls.length; i++) {
      for (let j = i + 1; j < visibleControls.length; j++) {
        const a = visibleControls[i];
        const b = visibleControls[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;

        const overlapX = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const overlapY = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (overlapX > 2 && overlapY > 2) {
          overlaps.push(
            `${a.box.label} overlaps ${b.box.label} (${Math.round(overlapX)}x${Math.round(overlapY)}px)`,
          );
        }
      }
    }

    return { zeroSized, clipped, overlaps };
  }, selector);

  expect(result.zeroSized, `Controls with zero dimensions: ${result.zeroSized.join(', ')}`).toEqual([]);
  expect(result.clipped, `Controls clipped outside viewport: ${result.clipped.join('; ')}`).toEqual([]);
  expect(result.overlaps, `Overlapping interactive controls: ${result.overlaps.join('; ')}`).toEqual([]);
}

/**
 * Verifies computed `animationDuration` and `transitionDuration` across representative
 * visible elements are `<= 1ms` (`0.001s` / `1ms`) under `prefers-reduced-motion: reduce`.
 */
export async function assertReducedMotionCompliance(
  page: Page,
  rootSelector?: string,
): Promise<void> {
  const violations = await page.evaluate((rootSel) => {
    const parseMsList = (raw: string): number[] =>
      raw
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const val = parseFloat(part);
          if (Number.isNaN(val)) return 0;
          return part.endsWith('ms') ? val : val * 1000;
        });

    const scopeRoot = rootSel ? document.querySelector(rootSel) : document.body;
    if (!scopeRoot) return [`Missing root selector: ${rootSel}`];

    const candidates = [
      scopeRoot,
      ...Array.from(
        scopeRoot.querySelectorAll(
          'main, header, nav, button, [role="tab"], [role="tabpanel"], [role="dialog"], input, textarea, a, .card-row, .source-row',
        ),
      ).slice(0, 80),
    ];

    const bad: string[] = [];
    for (const el of candidates) {
      const style = getComputedStyle(el);
      if (style.display === 'none') continue;
      const anims = parseMsList(style.animationDuration);
      const trans = parseMsList(style.transitionDuration);
      const maxAnim = Math.max(0, ...anims);
      const maxTrans = Math.max(0, ...trans);
      if (maxAnim > 1 || maxTrans > 1) {
        bad.push(
          `${el.tagName.toLowerCase()}.${Array.from(el.classList).join('.')} anim=${maxAnim}ms trans=${maxTrans}ms`,
        );
      }
    }
    return bad;
  }, rootSelector);

  expect(
    violations,
    `Expected all animations/transitions <= 1ms under reduced-motion, got: ${violations.join('; ')}`,
  ).toEqual([]);
}

export interface DialogAccessibilityOptions {
  /** When `true`, presses Escape and verifies the dialog closes. */
  testEscapeDismissal?: boolean;
}

/**
 * Checks dialog accessibility: `role="dialog"`, `aria-modal="true"`, visible focus inside
 * dialog (on open or after `Tab`), and optional `Escape` dismissal.
 */
export async function assertDialogAccessible(
  page: Page,
  titleMatcher: string | RegExp,
  options: DialogAccessibilityOptions = {},
): Promise<void> {
  const dialog = page.getByRole('dialog', { name: titleMatcher }).first();
  await expect(dialog, `Dialog matching ${String(titleMatcher)} should be visible`).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');

  let hasFocusInside = await dialog.evaluate((el) => el.contains(document.activeElement));
  if (!hasFocusInside) {
    await page.keyboard.press('Tab');
    hasFocusInside = await dialog.evaluate((el) => el.contains(document.activeElement));
  }
  expect(
    hasFocusInside,
    'Focus should be inside the modal dialog initially or after Tab',
  ).toBe(true);

  if (options.testEscapeDismissal) {
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
}

/**
 * Writes an audit PNG screenshot to `test-results/audit-screenshots/<name>.png`.
 * Never writes inside `.agents/teamwork/` or `docs/evidence/`.
 */
export async function captureAuditScreenshot(page: Page, name: string): Promise<string> {
  const sanitized = name
    .replace(/\.png$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'audit-shot';

  const dir = path.resolve(process.cwd(), 'test-results', 'audit-screenshots');
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${sanitized}.png`);
  await page.screenshot({ path: filePath, fullPage: true });
  return filePath;
}
