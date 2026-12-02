import { expect, test, type Download, type Page } from '@playwright/test';
import {
  resetBrowserState,
  restrictOutbound,
  seedViaJsonImport,
} from './helpers/env';
import { assertNoHorizontalOverflow } from './helpers/layout';
import {
  createBaseSnapshot,
  createDueReviewSnapshot,
  type FoldExportSnapshot,
} from './helpers/fixtures';
import { enterDemoMode, goToTab, skipToWorkbench } from './helpers/nav';

async function readDownloadText(download: Download): Promise<string> {
  const stream = await download.createReadStream();
  if (!stream) throw new Error('Expected the exported snapshot to be readable');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function exportSnapshot(page: Page): Promise<FoldExportSnapshot> {
  await goToTab(page, 'settings');
  await page.getByRole('tab', { name: /^数据$/ }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /导出 JSON/ }).click(),
  ]);
  return JSON.parse(await readDownloadText(download)) as FoldExportSnapshot;
}

async function seedAndEnterWorkbench(page: Page, snapshot: FoldExportSnapshot): Promise<void> {
  await resetBrowserState(page);
  await skipToWorkbench(page);
  await seedViaJsonImport(page, snapshot);
}

test.describe('Tier 5 — Mainstream Beginner Journeys', () => {
  test('T5-01: beginner onboarding creates a local course without a key or outbound calls', async ({ page }) => {
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    await expect(page.locator('.beginner-value-strip')).toBeVisible();
    await enterDemoMode(page);
    await page.getByRole('button', { name: /自定义资料/ }).first().click();
    await expect(page.locator('.guided-templates')).toBeVisible();
    await page.locator('.guided-template-chip').first().click();

    const material = page.locator('textarea').first();
    await expect(material).not.toHaveValue('');
    await page.getByRole('button', { name: /预览自定义资料/ }).click();
    await page.getByRole('button', { name: /同意并生成首节/ }).click();
    await expect(page.getByRole('heading', { name: /首节已准备好|继续学习/ })).toBeVisible();
    await page.getByRole('button', { name: '进入完整工作台' }).click();

    await expect(page.locator('.today-screen')).toBeVisible();
    await expect(page.locator('.source-mini-row')).toBeVisible();
    await expect(page.locator('.insights-card')).toBeVisible();
    await expect(page.locator('.app-demo-chip')).toBeVisible();
    outbound.assertZeroExternal();
    await outbound.dispose();
  });

  test('T5-02: batch card import activates three cards and search narrows the results', async ({ page }) => {
    const outbound = await restrictOutbound(page);
    await seedAndEnterWorkbench(page, createBaseSnapshot());
    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /批量导入卡片/ }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('textarea').fill(
      'Q: 批量概念一是什么？\nA: 答案一\n\nQ: 批量概念二是什么？\nA: 答案二\n\nQ: 批量概念三是什么？\nA: 答案三',
    );
    await expect(dialog.locator('.batch-import-item')).toHaveCount(3);
    const directActive = dialog.getByRole('checkbox').first();
    await expect(directActive).toBeChecked();
    await dialog.getByRole('button', { name: /导入(?:卡片)?/ }).click();

    const search = page.getByPlaceholder('搜索概念、题目或答案…');
    await expect(search).toBeVisible();
    await expect(page.locator('.cards-head')).toContainText('4 张启用');
    await expect(page.locator('.card-row')).toHaveCount(4);
    await search.fill('批量概念二');
    await expect(page.locator('.card-row')).toHaveCount(1);
    await expect(page.locator('.card-row')).toContainText('批量概念二是什么');
    outbound.assertZeroExternal();
    await outbound.dispose();
  });

  test('T5-03: Reader extraction creates drafts that can be accepted into the queue', async ({ page }) => {
    const outbound = await restrictOutbound(page);
    const snapshot = createBaseSnapshot();
    const content = '# 起步资料\n\n## Heading\n术语：定义是一段说明概念含义的简短文字。';
    const quote = '术语：定义是一段说明概念含义的简短文字。';
    const start = content.indexOf(quote);
    const end = start + quote.length;
    snapshot.data.sourceRevisions[0].content = content;
    snapshot.data.sourceRevisions[0].content_hash = 'hash_reader_t5';
    snapshot.data.chunks[0] = {
      ...snapshot.data.chunks[0],
      heading: 'Heading',
      locator: '§Heading · 第 1 段',
      start_utf16: start,
      end_utf16: end,
      prefix: content.slice(0, start),
      quote_exact: quote,
      suffix: content.slice(end),
    };
    await seedAndEnterWorkbench(page, snapshot);
    await goToTab(page, 'library');
    await page.locator('.source-row').first().getByRole('button').first().click();
    await expect(page.locator('.reader-screen')).toBeVisible();
    await page.getByRole('button', { name: '一键拆为草稿卡' }).click();
    await page.getByRole('button', { name: '去卡片库查看草稿' }).click();
    await expect(page.locator('.cards-screen')).toBeVisible();
    await page.getByRole('button', { name: /^草稿/ }).click();
    const drafts = page.locator('.card-row');
    await expect(drafts).not.toHaveCount(0);
    const draftCount = await drafts.count();
    await page.getByRole('button', { name: '一键收下草稿' }).click();
    await page.getByRole('button', { name: '全部', exact: true }).click();
    await expect(page.locator('.card-row')).toHaveCount(draftCount + 1);
    await goToTab(page, 'review');
    await expect(page.locator('.review-top-meta')).toContainText('新卡');
    outbound.assertZeroExternal();
    await outbound.dispose();
  });

  test('T5-04: Today insights render and the dismissed beginner guide stays hidden', async ({ page }) => {
    const outbound = await restrictOutbound(page);
    await seedAndEnterWorkbench(page, createBaseSnapshot());
    await goToTab(page, 'today');
    await expect(page.locator('.insights-card')).toBeVisible();
    await expect(page.locator('.mastery-bar')).toBeVisible();
    await expect(page.locator('.forecast-chart .forecast-col')).toHaveCount(7);
    await expect(page.locator('.beginner-guide')).toBeVisible();
    await page.getByRole('button', { name: /收起.*指引/ }).click();
    await expect(page.locator('.beginner-guide')).toBeHidden();
    await page.reload();
    await expect(page.locator('.today-screen')).toBeVisible();
    await expect(page.locator('.beginner-guide')).toBeHidden();
    outbound.assertZeroExternal();
    await outbound.dispose();
  });

  test('T5-05: free practice reveals answers on demand and leaves review scheduling untouched', async ({ page }) => {
    const outbound = await restrictOutbound(page);
    const snapshot = createDueReviewSnapshot({ count: 1, dueOn: '2099-12-31', mode: 'self' });
    snapshot.data.cardRevisions[0].answer = 'CRAM_SECRET_MARKER_991';
    await seedAndEnterWorkbench(page, snapshot);

    const before = await exportSnapshot(page);
    const dueOn = (concept: FoldExportSnapshot['data']['concepts'][number]) =>
      (concept as unknown as { dueOn?: string | null }).dueOn ?? concept.due_on;
    expect(dueOn(before.data.concepts[0])).toBe('2099-12-31');
    const completedBefore = before.data.reviews.length;
    await goToTab(page, 'today');
    const completedTodayBefore = await page
      .locator('.stat-strip .stat-box')
      .nth(1)
      .locator('.stat-value')
      .innerText();
    await page.locator('.insights-card').getByRole('button', { name: /自由刷题/ }).click();
    await expect(page.locator('.practice-screen')).toBeVisible();
    await expect(page.locator('.practice-screen')).not.toContainText('CRAM_SECRET_MARKER_991');
    await page.getByRole('button', { name: '显示参考答案' }).click();
    await expect(page.locator('.practice-answer-box')).toContainText('CRAM_SECRET_MARKER_991');
    await page.getByRole('button', { name: '再练一遍' }).click();
    await page.getByRole('button', { name: '显示参考答案' }).click();
    await page.getByRole('button', { name: '已掌握' }).click();
    await expect(page.locator('.practice-summary')).toBeVisible();
    await page.getByRole('button', { name: '回到今日' }).click();
    const completedTodayAfter = await page
      .locator('.stat-strip .stat-box')
      .nth(1)
      .locator('.stat-value')
      .innerText();
    expect(completedTodayAfter).toBe(completedTodayBefore);

    const after = await exportSnapshot(page);
    expect(dueOn(after.data.concepts[0])).toBe(dueOn(before.data.concepts[0]));
    expect(after.data.reviews).toHaveLength(completedBefore);
    outbound.assertZeroExternal();
    await outbound.dispose();
  });

  test('T5-06: manifest is valid and Practice and Batch Import fit phone and desktop widths', async ({ page }) => {
    const outbound = await restrictOutbound(page);
    await seedAndEnterWorkbench(page, createBaseSnapshot());

    const manifestResponse = await page.request.get(new URL('/manifest.webmanifest', page.url()).toString());
    expect(manifestResponse.status()).toBe(200);
    const manifest = (await manifestResponse.json()) as { short_name?: string };
    expect(manifest.short_name).toBe('折页');

    for (const viewport of [
      { width: 360, height: 640 },
      { width: 360, height: 480 },
      { width: 720, height: 700 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await goToTab(page, 'today');
      await page.locator('.insights-card').getByRole('button', { name: /自由刷题/ }).click();
      await expect(page.locator('.practice-screen')).toBeVisible();
      await assertNoHorizontalOverflow(page);

      await page.reload();
      await goToTab(page, 'cards');
      await page.getByRole('button', { name: /批量导入卡片/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await page.keyboard.press('Escape');
    }

    outbound.assertZeroExternal();
    await outbound.dispose();
  });
});
