import { expect, type Locator, type Page } from '@playwright/test';

export type NavKey = 'today' | 'study' | 'library' | 'cards' | 'review' | 'settings';
export type ThemeMode = 'paper' | 'ink';

const NAV_LABEL_PATTERNS: Record<NavKey, RegExp> = {
  today: /^今日$/,
  study: /^(学习|引导学习)$/,
  library: /^书架$/,
  cards: /^卡片$/,
  review: /^复习(?:\s*\d+)?$/,
  settings: /^设置$/,
};

async function findNavTarget(page: Page, key: NavKey): Promise<Locator> {
  const dataNav = page.locator(`[data-nav="${key}"]`).first();
  if ((await dataNav.count()) > 0 && (await dataNav.isVisible())) {
    return dataNav;
  }

  const labelPattern = NAV_LABEL_PATTERNS[key];
  const nav = page.getByRole('navigation').first();
  if ((await nav.count()) > 0) {
    for (const role of ['button', 'tab', 'link'] as const) {
      const candidate = nav.getByRole(role, { name: labelPattern }).first();
      if ((await candidate.count()) > 0 && (await candidate.isVisible())) {
        return candidate;
      }
    }
  }

  // Fallback to banner/header action buttons (e.g. "设置" or "引导学习" in topbar)
  for (const role of ['button', 'tab', 'link'] as const) {
    const candidate = page.getByRole(role, { name: labelPattern }).first();
    if ((await candidate.count()) > 0 && (await candidate.isVisible())) {
      return candidate;
    }
  }

  return dataNav;
}

/**
 * Navigates to one of the primary workbench tabs using `[data-nav="<key>"]`
 * with semantic role + Chinese label fallbacks.
 */
export async function goToTab(page: Page, key: NavKey): Promise<void> {
  const target = await findNavTarget(page, key);
  await expect(target, `Navigation control for "${key}" should be visible`).toBeVisible();
  await target.click();
}

/**
 * Activates explicit Demo / Offline simulation mode from Guided Onboarding.
 */
export async function enterDemoMode(page: Page): Promise<void> {
  const demoButton = page
    .getByRole('button', {
      name: /使用演示模式体验|直接用本地模拟体验|在浏览器模拟连接|先选科目与资料/,
    })
    .first();
  await expect(demoButton, 'Onboarding demo/offline entry button should be visible').toBeVisible();
  await demoButton.click();
}

/**
 * Skips Onboarding directly into the Workbench ("跳过，先进入工作台" / "完整工作台").
 */
export async function skipToWorkbench(page: Page): Promise<void> {
  const skipBtn = page
    .getByRole('button', {
      name: /跳过，先进入工作台|进入完整工作台|完整工作台/,
    })
    .first();
  await expect(skipBtn, 'Skip to workbench button should be visible').toBeVisible();
  await skipBtn.click();

  const workbenchNav = page
    .locator('[data-nav="today"]')
    .or(page.getByRole('navigation').getByRole('button', { name: /^今日$/ }))
    .or(page.getByRole('navigation').getByRole('tab', { name: /^今日$/ }))
    .or(page.getByRole('navigation').getByRole('link', { name: /^今日$/ }));
  await expect(workbenchNav.first()).toBeVisible();
}

/**
 * Reads the active theme from `html[data-theme]`. Defaults to `'ink'` if unset.
 */
export async function getTheme(page: Page): Promise<ThemeMode> {
  const value = await page.locator('html').getAttribute('data-theme');
  return value === 'paper' ? 'paper' : 'ink';
}

/**
 * Sets the active theme (`'paper'` or `'ink'`) via UI toggle or Settings Appearance radio,
 * and asserts `html[data-theme]` updates accordingly.
 */
export async function setTheme(page: Page, theme: ThemeMode): Promise<void> {
  const current = await getTheme(page);
  if (current === theme) return;

  const togglePattern =
    theme === 'paper'
      ? /换成纸色|切换为纸色主题|^纸色$/
      : /换成墨色|切换为墨色主题|^墨色$/;

  const toggleButton = page.getByRole('button', { name: togglePattern }).first();
  if ((await toggleButton.count()) > 0 && (await toggleButton.isVisible())) {
    await toggleButton.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    return;
  }

  const radioPattern = theme === 'paper' ? /^纸色$/ : /^墨色$/;
  const radio = page.getByRole('radio', { name: radioPattern }).first();
  if ((await radio.count()) > 0 && (await radio.isVisible())) {
    await radio.check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    return;
  }

  throw new Error(`Could not locate a visible theme control to switch to "${theme}".`);
}

function getCloudConsentDialog(page: Page): Locator {
  return page
    .getByRole('dialog')
    .filter({ hasText: /发送|端点|模型|范围|Cloud|consent/i })
    .or(page.getByRole('dialog').first())
    .first();
}

/**
 * Verifies the per-send CloudConsent dialog (optional endpoint/model assertions)
 * and confirms sending.
 */
export async function confirmCloudConsent(
  page: Page,
  expectedParts?: { endpoint?: string | RegExp; model?: string | RegExp },
): Promise<void> {
  const dialog = getCloudConsentDialog(page);
  await expect(dialog, 'CloudConsent dialog should be visible').toBeVisible();

  if (expectedParts?.endpoint) {
    await expect(dialog).toContainText(expectedParts.endpoint);
  }
  if (expectedParts?.model) {
    await expect(dialog).toContainText(expectedParts.model);
  }

  const confirmBtn = dialog
    .getByRole('button', {
      name: /同意并继续|我已知晓，继续|确认发送|同意并生成|继续发送/,
    })
    .first();
  await expect(confirmBtn).toBeVisible();
  await confirmBtn.click();
  await expect(dialog).toBeHidden();
}

/**
 * Cancels the per-send CloudConsent dialog without sending any request.
 */
export async function cancelCloudConsent(page: Page): Promise<void> {
  const dialog = getCloudConsentDialog(page);
  await expect(dialog, 'CloudConsent dialog should be visible before cancelling').toBeVisible();

  const cancelBtn = dialog
    .getByRole('button', {
      name: /先不用模型|暂不发送|取消|返回/,
    })
    .first();
  await expect(cancelBtn).toBeVisible();
  await cancelBtn.click();
  await expect(dialog).toBeHidden();
}
