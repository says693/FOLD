import { expect, test, type Page } from '@playwright/test';
import {
  attachRuntimeGuards,
  mockOpenAICompatible,
  resetBrowserState,
  restrictOutbound,
  seedViaJsonImport,
} from './helpers/env';
import {
  CUSTOM_MATERIALS,
  createBaseSnapshot,
  createMaliciousSnapshot,
  createMultiRevisionSnapshot,
  type FoldExportSnapshot,
} from './helpers/fixtures';
import {
  cancelCloudConsent,
  confirmCloudConsent,
  goToTab,
  skipToWorkbench,
} from './helpers/nav';

function todayShanghaiIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

async function selectSubstringInReader(page: Page, targetText: string): Promise<void> {
  const ok = await page.evaluate((needle) => {
    const root = document.querySelector('.reader-body') ?? document.querySelector('.reader-sheet');
    if (!root) return false;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Text | null = walker.nextNode() as Text | null;
    while (node) {
      const content = node.textContent ?? '';
      const idx = content.indexOf(needle);
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + needle.length);
        const sel = window.getSelection();
        if (!sel) return false;
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        return true;
      }
      node = walker.nextNode() as Text | null;
    }
    return false;
  }, targetText);
  expect(ok, `Expected to select "${targetText}" inside Reader body`).toBe(true);
}

async function configureMockModelInSettings(page: Page): Promise<void> {
  await goToTab(page, 'settings');
  const modelTab = page.getByRole('tab', { name: /^模型$/ }).first();
  await modelTab.click();

  const keyInput = page.locator('#model-api-key').or(page.getByLabel(/API Key/i)).first();
  await expect(keyInput).toBeVisible();
  if (await keyInput.isEnabled()) {
    await keyInput.fill('sk-e2e-workbench-mock-key-123456');
    const saveOnlyBtn = page.getByRole('button', { name: /只保存/ }).first();
    await expect(saveOnlyBtn).toBeEnabled();
    await saveOnlyBtn.click();
  }
}

async function sendMessageHandlingConsent(page: Page, text: string): Promise<void> {
  const input = page
    .locator('.composer textarea')
    .or(page.getByPlaceholder(/追问|直接提问|在这个分叉里追问/))
    .first();
  await input.fill(text);
  await page.getByRole('button', { name: /^发送$/ }).first().click();

  const consentDialog = page
    .getByRole('dialog')
    .filter({ hasText: /发送|端点|模型|范围/ })
    .first();
  try {
    await consentDialog.waitFor({ state: 'visible', timeout: 2500 });
    await confirmCloudConsent(page);
  } catch {
    // Cloud consent may already be confirmed or running in demo mode
  }
}

test.describe('Tier 2 — F4 Today Dashboard Boundaries', () => {
  test('F4-B1 clean empty workspace shows zero due / zero completed and prompt to learn', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      await expect(page.locator('.seal-number')).toHaveText('00');
      await expect(page.locator('.seal-label')).toHaveText(/今日清空|CLEAR/);
      await expect(page.locator('.review-hero')).toContainText(/今天的页，已经合上|没有到期复习/);
      await expect(page.getByRole('button', { name: /去读一段/ })).toBeVisible();

      const statStrip = page.locator('.stat-strip');
      await expect(statStrip).toContainText('0 个概念');
      await expect(statStrip).toContainText('0 次确认');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F4-B2 viewing sources or AI explanations does NOT increment completedToday or reviewServedToday (A36)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const llm = await mockOpenAICompatible(page, {
      kind: 'sse',
      chunks: ['这是解释回复，不是复习确认。'],
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const snapshot = createBaseSnapshot();
      await seedViaJsonImport(page, snapshot);
      await configureMockModelInSettings(page);

      // Verify initial Today counters: 0 completed, 0/50 reviewed
      await goToTab(page, 'today');
      await expect(page.locator('.seal-foot')).toContainText('已复习 0 / 50');
      await expect(page.locator('.stat-strip')).toContainText('0 次确认');

      // Open Reader, select text, open Session fork, send message & receive AI explanation
      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await expect(page.locator('.reader-sheet')).toBeVisible();

      await selectSubstringInReader(page, '登记完成后从蓝色盒移入绿色盒。');
      const toolbar = page.locator('[data-selection-toolbar]');
      await expect(toolbar).toBeVisible();
      await toolbar.getByRole('button', { name: /开分叉/ }).click();

      await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();
      await sendMessageHandlingConsent(page, '解释一下这句话');
      await expect(page.locator('.message-assistant')).toContainText('这是解释回复');

      // Return to Today and assert review counters did NOT change
      await goToTab(page, 'today');
      await expect(page.locator('.seal-foot')).toContainText('已复习 0 / 50');
      await expect(page.locator('.stat-strip')).toContainText('0 次确认');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F4-B3 daily quota exhausted preserves backlog real due_on (A19)', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const todayIso = todayShanghaiIso();
      const snapshot = createBaseSnapshot();
      // Configure daily_review = 1, daily_new = 10
      const reviewSetting = snapshot.data.settings.find((s) => s.key === 'study.daily_review');
      if (reviewSetting) reviewSetting.value = '1';

      const sourceId = snapshot.data.sources[0].id;
      const chunkId = snapshot.data.chunks[0].id;

      // Concept 1: already reviewed today
      snapshot.data.concepts[0] = {
        ...snapshot.data.concepts[0],
        id: 'con_done_today',
        name: '今日已完成概念',
        state: 'review',
        reps: 2,
        interval_days: 3,
        due_on: '2099-12-31',
        last_reviewed_at: `${todayIso}T01:00:00Z`,
      };
      snapshot.data.cards[0].concept_id = 'con_done_today';

      // Concepts 2 & 3: still due on 2020-01-01 (backlog)
      for (const idx of [2, 3]) {
        snapshot.data.concepts.push({
          id: `con_backlog_${idx}`,
          name: `积压概念 ${idx}`,
          origin: 'user_selected',
          source_id: sourceId,
          chunk_id: chunkId,
          scheduler: 'fold-sm2e-1',
          state: 'review',
          ease: 2.5,
          interval_days: 2,
          reps: 2,
          lapses: 0,
          due_on: '2020-01-01',
          last_reviewed_at: '2020-01-01T00:00:00Z',
          created_at: '2026-11-15T03:33:51Z',
          archived_at: null,
        });
        snapshot.data.cards.push({
          id: `crd_backlog_${idx}`,
          concept_id: `con_backlog_${idx}`,
          session_id: null,
          kind: 'recall',
          mode: 'self',
          status: 'active',
          paused_reason: null,
          current_revision_id: `crv_backlog_${idx}`,
          created_at: '2026-11-15T03:33:51Z',
          updated_at: '2026-11-15T03:33:51Z',
          archived_at: null,
        });
        snapshot.data.cardRevisions.push({
          id: `crv_backlog_${idx}`,
          card_id: `crd_backlog_${idx}`,
          revision_no: 1,
          question: `积压问题 ${idx}`,
          answer: `积压答案 ${idx}`,
          evidence_chunk_id: chunkId,
          evidence_excerpt: snapshot.data.chunks[0].quote_exact,
          exercise_origin: 'generated',
          origin_note: '积压测试',
          created_at: '2026-11-15T03:33:51Z',
        });
      }

      // 1 confirmed review today consuming the daily_review=1 quota
      snapshot.data.attempts.push({
        id: 'att_today_1',
        assignment_id: 'asg_today_1',
        concept_id: 'con_done_today',
        card_id: snapshot.data.cards[0].id,
        revision_id: snapshot.data.cardRevisions[0].id,
        local_date: todayIso,
        first_answer: '登记完成后',
        draft: '',
        hint_used: 0,
        hint_text: null,
        practice_answers: '[]',
        feedback: null,
        verdict: null,
        suggested_grade: 2,
        feedback_mode: 'self',
        ai_error: null,
        status: 'confirmed',
        is_demo: 0,
        started_at: `${todayIso}T01:00:00Z`,
        answered_at: `${todayIso}T01:00:10Z`,
        feedback_at: `${todayIso}T01:00:10Z`,
        confirmed_at: `${todayIso}T01:00:20Z`,
        latency_ms: 10000,
      });
      snapshot.data.reviews.push({
        id: 'rev_today_1',
        attempt_id: 'att_today_1',
        concept_id: 'con_done_today',
        card_id: snapshot.data.cards[0].id,
        revision_id: snapshot.data.cardRevisions[0].id,
        grade: 2,
        mode: 'self',
        scheduler: 'fold-sm2e-1',
        local_date: todayIso,
        state_before: '{"state":"review","reps":1}',
        state_after: '{"state":"review","reps":2}',
        reviewed_at: `${todayIso}T01:00:20Z`,
      });
      snapshot.counts.concepts = snapshot.data.concepts.length;
      snapshot.counts.cards = snapshot.data.cards.length;
      snapshot.counts.cardRevisions = snapshot.data.cardRevisions.length;
      snapshot.counts.attempts = snapshot.data.attempts.length;
      snapshot.counts.reviews = snapshot.data.reviews.length;

      await seedViaJsonImport(page, snapshot);
      await goToTab(page, 'today');

      await expect(page.locator('.seal-foot')).toContainText('已复习 1 / 1');
      await expect(page.locator('.review-hero')).toContainText('今天的额度已经用完');
      await expect(page.locator('.review-hero')).toContainText('保留原到期日');

      // Verify backlog card still holds real due_on = 2020-01-01 in CardDetail
      await goToTab(page, 'cards');
      await page.getByText('积压问题 2').first().click();
      await expect(page.locator('.card-detail-screen')).toContainText('2020-01-01');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F4-B4 paused and archived sources/cards are excluded from Today due counts', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const snapshot: FoldExportSnapshot = createBaseSnapshot({ dueOn: '2020-01-01' });
      // Card 1: paused due concept
      snapshot.data.concepts[0].state = 'review';
      snapshot.data.concepts[0].reps = 2;
      snapshot.data.cards[0].status = 'paused';
      snapshot.data.cards[0].paused_reason = '手动暂停';

      // Card 2: archived card on archived source
      snapshot.data.sources.push({
        id: 'src_archived_1',
        title: '已归档旧材料',
        kind: 'md',
        origin: 'import',
        trust_tier: 1,
        note: null,
        created_at: '2026-11-15T03:33:51Z',
        last_read_at: '2026-11-15T03:33:51Z',
        archived_at: '2026-11-16T00:00:00Z',
      });
      snapshot.data.concepts.push({
        id: 'con_archived_1',
        name: '已归档概念',
        origin: 'user_selected',
        source_id: 'src_archived_1',
        chunk_id: null,
        scheduler: 'fold-sm2e-1',
        state: 'review',
        ease: 2.5,
        interval_days: 3,
        reps: 2,
        lapses: 0,
        due_on: '2020-01-01',
        last_reviewed_at: '2020-01-01T00:00:00Z',
        created_at: '2026-11-15T03:33:51Z',
        archived_at: '2026-11-16T00:00:00Z',
      });
      snapshot.data.cards.push({
        id: 'crd_archived_1',
        concept_id: 'con_archived_1',
        session_id: null,
        kind: 'recall',
        mode: 'self',
        status: 'archived',
        paused_reason: null,
        current_revision_id: 'crv_archived_1',
        created_at: '2026-11-15T03:33:51Z',
        updated_at: '2026-11-16T00:00:00Z',
        archived_at: '2026-11-16T00:00:00Z',
      });
      snapshot.data.cardRevisions.push({
        id: 'crv_archived_1',
        card_id: 'crd_archived_1',
        revision_no: 1,
        question: '已归档问题',
        answer: '已归档答案',
        evidence_chunk_id: null,
        evidence_excerpt: '',
        exercise_origin: 'unspecified',
        origin_note: null,
        created_at: '2026-11-15T03:33:51Z',
      });
      snapshot.counts.sources = snapshot.data.sources.length;
      snapshot.counts.concepts = snapshot.data.concepts.length;
      snapshot.counts.cards = snapshot.data.cards.length;
      snapshot.counts.cardRevisions = snapshot.data.cardRevisions.length;

      await seedViaJsonImport(page, snapshot);
      await goToTab(page, 'today');

      await expect(page.locator('.seal-number')).toHaveText('00');
      await expect(page.locator('.stat-strip')).toContainText('0 个概念');
      await expect(page.locator('.blocked-strip')).toContainText('被暂停');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F4-B5 unconfigured model banner on Today links to Settings Model tab', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const banner = page.locator('.model-banner').first();
      await expect(banner).toBeVisible();
      await expect(banner).toContainText(/模型.*未配置|尚未配置模型/);

      await banner.getByRole('button', { name: /去配置|去设置|配置模型/ }).first().click();

      const modelTab = page.getByRole('tab', { name: /^模型$/ }).first();
      await expect(modelTab).toBeVisible();
      await expect(modelTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#settings-model')).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F5 Library Boundaries', () => {
  test('F5-B1 empty title, whitespace body, and empty .txt upload are rejected cleanly', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'library');

      await page.getByRole('button', { name: /导入/ }).first().click();
      const dialog = page.getByRole('dialog').first();
      await expect(dialog).toBeVisible();

      // 1. Empty title
      await dialog.getByLabel(/正文/).fill('一段有效的测试材料正文内容。');
      await dialog.getByRole('button', { name: /放上书架/ }).click();
      await expect(dialog).toContainText('请给这份材料一个标题');

      // 2. Whitespace-only body
      await dialog.getByLabel(/标题/).fill('有效标题');
      await dialog.getByLabel(/正文/).fill('   \n\t   ');
      await dialog.getByRole('button', { name: /放上书架/ }).click();
      await expect(dialog).toContainText('正文还是空的');

      // 3. Empty .txt file upload via file chooser / input
      const fileInput = dialog.locator('input[type="file"]').first();
      if ((await fileInput.count()) > 0) {
        await fileInput.setInputFiles({
          name: 'empty.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('   \n  ', 'utf8'),
        });
      } else {
        const dropTrigger = dialog.locator('.dropzone').first();
        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser'),
          dropTrigger.click(),
        ]);
        await chooser.setFiles({
          name: 'empty.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('   \n  ', 'utf8'),
        });
      }
      await expect(dialog).toContainText('这个文件是空的');
      await expect(dialog).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F5-B2 oversized paste over 2,000,000 chars is rejected without creating source', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'library');

      await page.getByRole('button', { name: /导入/ }).first().click();
      const dialog = page.getByRole('dialog').first();
      await dialog.getByLabel(/标题/).fill('超长文本边界测试');

      const bodyField = dialog.getByLabel(/正文/).or(dialog.locator('textarea')).first();
      const hugeText = '甲'.repeat(2_000_005);
      await bodyField.fill(hugeText);
      await dialog.getByRole('button', { name: /放上书架/ }).click();

      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(/200\s*万|上限|过长/);

      await dialog.getByRole('button', { name: /取消/ }).click();
      await expect(page.getByText('书架还是空的')).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F5-B3 duplicate content_hash on latest revision avoids creating redundant R2', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'library');

      const identicalContent = '# 守恒定律\n\n能量既不会凭空产生，也不会凭空消失。';
      await page.getByRole('button', { name: /导入/ }).first().click();
      let dialog = page.getByRole('dialog').first();
      await dialog.getByLabel(/标题/).fill('守恒定律材料');
      await dialog.getByLabel(/正文/).fill(identicalContent);
      await dialog.getByRole('button', { name: /放上书架/ }).click();

      await expect(page.locator('.reader-sheet')).toBeVisible();
      await expect(page.locator('.reader-toolbar')).toContainText('R1');

      // Import exact same content as revision
      await page.getByRole('button', { name: /新修订/ }).first().click();
      dialog = page.getByRole('dialog').first();
      await dialog.getByLabel(/正文/).fill(identicalContent);
      await dialog.getByRole('button', { name: /保存新修订/ }).click();

      // Should remain R1 (must not create redundant R2 for identical content_hash)
      await expect(page.locator('.reader-toolbar')).toContainText('R1');
      await page.getByRole('button', { name: /第 \d+ 版/ }).click();
      await expect(page.locator('.revision-item')).toHaveCount(1);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F5-B4 two sources with identical headings stay isolated in Library and Reader (A01)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'library');

      // Import Material A
      await page.getByRole('button', { name: /导入/ }).first().click();
      let dialog = page.getByRole('dialog').first();
      await dialog.getByLabel(/标题/).fill('材料甲 · 同标题测试');
      await dialog.getByLabel(/正文/).fill('# 第一章 概述\n\n甲材料独特条款：只允许使用蓝色印章。');
      await dialog.getByRole('button', { name: /放上书架/ }).click();
      await expect(page.locator('.reader-sheet')).toContainText('甲材料独特条款');

      // Import Material B with identical # 第一章 概述 heading
      await goToTab(page, 'library');
      await page.getByRole('button', { name: /导入/ }).first().click();
      dialog = page.getByRole('dialog').first();
      await dialog.getByLabel(/标题/).fill('材料乙 · 同标题测试');
      await dialog.getByLabel(/正文/).fill('# 第一章 概述\n\n乙材料独特条款：只允许使用绿色印章。');
      await dialog.getByRole('button', { name: /放上书架/ }).click();
      await expect(page.locator('.reader-sheet')).toContainText('乙材料独特条款');

      // Return to Library and verify both sources remain separate without mixing content
      await goToTab(page, 'library');
      await expect(page.locator('.source-row')).toHaveCount(2);

      await page.locator('.source-main', { hasText: '材料甲 · 同标题测试' }).click();
      await expect(page.locator('.reader-sheet')).toContainText('蓝色印章');
      await expect(page.locator('.reader-sheet')).not.toContainText('绿色印章');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F5-B5 soft-deleting source hides it from Library, pauses linked cards, and keeps past review history (A12)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const todayIso = todayShanghaiIso();
      const snapshot = createBaseSnapshot();
      snapshot.data.attempts.push({
        id: 'att_hist_1',
        assignment_id: null,
        concept_id: snapshot.data.concepts[0].id,
        card_id: snapshot.data.cards[0].id,
        revision_id: snapshot.data.cardRevisions[0].id,
        local_date: todayIso,
        first_answer: '登记完成后',
        draft: '',
        hint_used: 0,
        hint_text: null,
        practice_answers: '[]',
        feedback: null,
        verdict: null,
        suggested_grade: 2,
        feedback_mode: 'self',
        ai_error: null,
        status: 'confirmed',
        is_demo: 0,
        started_at: `${todayIso}T01:00:00Z`,
        answered_at: `${todayIso}T01:00:10Z`,
        feedback_at: `${todayIso}T01:00:10Z`,
        confirmed_at: `${todayIso}T01:00:20Z`,
        latency_ms: 10000,
      });
      snapshot.data.reviews.push({
        id: 'rev_hist_1',
        attempt_id: 'att_hist_1',
        concept_id: snapshot.data.concepts[0].id,
        card_id: snapshot.data.cards[0].id,
        revision_id: snapshot.data.cardRevisions[0].id,
        grade: 2,
        mode: 'self',
        scheduler: 'fold-sm2e-1',
        local_date: todayIso,
        state_before: '{"state":"new"}',
        state_after: '{"state":"review"}',
        reviewed_at: `${todayIso}T01:00:20Z`,
      });
      snapshot.counts.attempts = 1;
      snapshot.counts.reviews = 1;

      await seedViaJsonImport(page, snapshot);
      await goToTab(page, 'library');
      await expect(page.locator('.source-row')).toHaveCount(1);

      await page.getByRole('button', { name: /从书架移除/ }).first().click();
      const deleteDialog = page.getByRole('dialog', { name: /从书架移除/ }).first();
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole('button', { name: /移除并暂停相关卡片/ }).click();

      // Source hidden from Library
      await expect(page.getByText('书架还是空的')).toBeVisible();

      // Linked card is paused with 来源已删除 reason
      await goToTab(page, 'cards');
      await page.getByRole('button', { name: /^暂停/ }).click();
      await expect(page.locator('.card-row')).toHaveCount(1);
      await page.locator('.card-row-main').first().click();
      await expect(page.locator('.decision-box')).toContainText('来源已删除');

      // Historical review count preserved on Today
      await goToTab(page, 'today');
      await expect(page.locator('.stat-strip')).toContainText('1 次确认');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F5-B6 external fragment rejects empty paste and labels valid fragment as 外部片段 / 来源未提供 (A04)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'library');

      await page.getByRole('button', { name: /外部片段/ }).first().click();
      const dialog = page.getByRole('dialog', { name: /外部片段/ }).first();
      await expect(dialog).toBeVisible();

      // Empty external text blocked
      await dialog.getByRole('button', { name: /保存片段/ }).click();
      await expect(dialog).toBeVisible();
      await expect(page.getByText(/片段还是空的/)).toBeVisible();

      // Valid external text creates external fragment with explicit low-trust provenance
      await dialog.locator('textarea').first().fill('这是一段来自网页摘录的外部片段正文。');
      await dialog.getByRole('button', { name: /保存片段/ }).click();

      await expect(page.locator('.reader-sheet')).toBeVisible();
      await expect(page.locator('.reader-kicker')).toContainText('外部片段');
      await expect(page.locator('.reader-byline')).toContainText('来源未提供');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F6 Reader Boundaries', () => {
  test('F6-B1 empty selection or selection inside toolbar/marginalia does not open selection toolbar', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await expect(page.locator('.reader-sheet')).toBeVisible();

      // 1. Collapsed empty selection
      await page.evaluate(() => {
        window.getSelection()?.removeAllRanges();
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      await expect(page.locator('[data-selection-toolbar]')).toHaveCount(0);

      // 2. Selection inside .reader-margin (Marginalia)
      await page.evaluate(() => {
        const margin = document.querySelector('.reader-margin');
        if (!margin) return;
        const walker = document.createTreeWalker(margin, NodeFilter.SHOW_TEXT);
        const textNode = walker.nextNode() as Text | null;
        if (!textNode || !textNode.textContent) return;
        const range = document.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, Math.min(4, textNode.textContent.length));
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      await expect(page.locator('[data-selection-toolbar]')).toHaveCount(0);

      // 3. Valid selection opens toolbar; selecting inside toolbar keeps it stable without re-parsing toolbar text
      await selectSubstringInReader(page, '蓝色盒存放待登记条目');
      const toolbar = page.locator('[data-selection-toolbar]');
      await expect(toolbar).toBeVisible();

      await page.evaluate(() => {
        const tb = document.querySelector('[data-selection-toolbar]');
        if (!tb) return;
        const walker = document.createTreeWalker(tb, NodeFilter.SHOW_TEXT);
        const textNode = walker.nextNode() as Text | null;
        if (!textNode || !textNode.textContent) return;
        const range = document.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, Math.min(2, textNode.textContent.length));
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      // Selection text count should still correspond to '蓝色盒存放待登记条目' (10 chars), NOT toolbar button text
      await expect(toolbar).toContainText('10 字');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F6-B2 UTF-16 offset accuracy on text preceded by surrogate-pair emoji', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'library');

      const rawText = CUSTOM_MATERIALS.unicodeEmojiUtf16;
      const targetQuote = '反射定律指出：反射角等于入射角';
      const expectedStart = rawText.indexOf(targetQuote);
      const expectedEnd = expectedStart + targetQuote.length;

      // Verify surrogate pairs precede targetQuote in UTF-16 code units
      expect(expectedStart).toBeGreaterThan([...rawText.slice(0, expectedStart)].length);

      await page.getByRole('button', { name: /导入/ }).first().click();
      const dialog = page.getByRole('dialog').first();
      await dialog.getByLabel(/标题/).fill('UTF-16 代理对材料');
      await dialog.getByLabel(/正文/).fill(rawText);
      await dialog.getByRole('button', { name: /放上书架/ }).click();

      await expect(page.locator('.reader-sheet')).toBeVisible();
      await selectSubstringInReader(page, targetQuote);

      const toolbar = page.locator('[data-selection-toolbar]');
      await expect(toolbar).toBeVisible();
      await toolbar.getByRole('button', { name: /从选区建卡/ }).click();

      const cardDialog = page.getByRole('dialog', { name: /从选区直接建卡/ }).first();
      await cardDialog.getByLabel(/题目/).fill('反射定律是什么？');
      await cardDialog.getByLabel(/参考答案/).fill('反射角等于入射角。');
      await cardDialog.getByRole('button', { name: /保存草稿/ }).click();

      await expect(page.locator('.card-detail-screen')).toBeVisible();
      await expect(page.locator('.evidence-box')).toContainText(
        `UTF-16 ${expectedStart}–${expectedEnd}`,
      );
      await expect(page.locator('.evidence-excerpt')).toContainText(targetQuote);

      // Click 定位原文 and confirm exact block is marked
      await page.getByRole('button', { name: /定位原文/ }).click();
      await expect(page.locator('[data-marked="true"]')).toContainText(targetQuote);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F6-B3 从选区建卡 requires non-empty concept, question, and answer', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await selectSubstringInReader(page, '管理员先核对编号');

      const toolbar = page.locator('[data-selection-toolbar]');
      await toolbar.getByRole('button', { name: /从选区建卡/ }).click();

      const modal = page.getByRole('dialog', { name: /从选区直接建卡/ }).first();
      await expect(modal).toBeVisible();

      // Clear concept name -> blocked
      await modal.getByLabel(/概念名/).fill('   ');
      await modal.getByLabel(/题目/).fill('测试问题');
      await modal.getByLabel(/参考答案/).fill('测试答案');
      await modal.getByRole('button', { name: /保存草稿/ }).click();
      await expect(modal).toBeVisible();

      // Restore concept, empty question -> blocked
      await modal.getByLabel(/概念名/).fill('核对编号');
      await modal.getByLabel(/题目/).fill('   ');
      await modal.getByRole('button', { name: /保存草稿/ }).click();
      await expect(modal).toBeVisible();

      // Restore question, empty answer -> blocked
      await modal.getByLabel(/题目/).fill('管理员第一步做什么？');
      await modal.getByLabel(/参考答案/).fill('');
      await modal.getByRole('button', { name: /保存草稿/ }).click();
      await expect(modal).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F6-B4 定位原文 on card pinned to R1 opens R1 and ignores newer R3 revision (A02/A03)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createMultiRevisionSnapshot());

      await goToTab(page, 'cards');
      await page.getByText('在材料 A 的版本 1 中').first().click();
      await expect(page.locator('.card-detail-screen')).toBeVisible();

      await page.getByRole('button', { name: /定位原文/ }).click();
      await expect(page.locator('.reader-sheet')).toBeVisible();

      // Must load R1, NOT R3
      await expect(page.locator('.reader-toolbar')).toContainText('R1');
      await expect(page.locator('.reader-sheet')).toContainText('登记完成后从蓝色盒移入绿色盒。');
      await expect(page.locator('.reader-sheet')).not.toContainText('改为双人复核');
      await expect(page.locator('[data-marked="true"]')).toContainText('登记完成后从蓝色盒移入绿色盒');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F6-B5 Marginalia renders exactly 1 entry per annotation without duplicate rows', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      // Base snapshot already has 1 card chunk annotation on chk_base_a_1.
      // Add 1 fork session on a different phrase to test 2 distinct annotations.
      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await expect(page.locator('.annotation-item')).toHaveCount(1);

      await selectSubstringInReader(page, '每日最多处理十个新条目。');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();
      await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();

      // Return to Reader and verify Marginalia lists exactly 2 unique annotations
      await page.getByRole('button', { name: /打开原文/ }).first().click();
      await expect(page.locator('.reader-sheet')).toBeVisible();
      await expect(page.locator('.margin-count')).toContainText('2 处折痕');
      await expect(page.locator('.annotation-item')).toHaveCount(2);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F6-B6 switching revisions in Reader updates displayed content and clears active selection', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createMultiRevisionSnapshot());

      await goToTab(page, 'library');
      await page.locator('.source-main', { hasText: '青石镇档案室' }).first().click();
      await expect(page.locator('.reader-toolbar')).toContainText('R3');
      await expect(page.locator('.reader-sheet')).toContainText('改为双人复核');

      // Select text on R3 so toolbar opens
      await selectSubstringInReader(page, '双人复核');
      await expect(page.locator('[data-selection-toolbar]')).toBeVisible();

      // Switch to R1
      await page.getByRole('button', { name: /第 3 版/ }).click();
      await page.locator('.revision-item', { hasText: 'R1' }).click();

      await expect(page.locator('.reader-toolbar')).toContainText('R1');
      await expect(page.locator('.reader-sheet')).toContainText('登记完成后从蓝色盒移入绿色盒');
      await expect(page.locator('[data-selection-toolbar]')).toHaveCount(0);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F7 Session/Panorama Boundaries', () => {
  test('F7-B1 canceling CloudConsent triggers zero outbound requests (R3-06)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const llm = await mockOpenAICompatible(page, {
      kind: 'sse',
      chunks: ['不应该收到的回复'],
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());
      await configureMockModelInSettings(page);

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await selectSubstringInReader(page, '管理员先核对编号');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

      const input = page
        .locator('.composer textarea')
        .or(page.getByPlaceholder(/追问|在这个分叉里追问/))
        .first();
      await input.fill('请解释这段话');
      await page.getByRole('button', { name: /^发送$/ }).first().click();

      await cancelCloudConsent(page);

      expect(llm.calls).toHaveLength(0);
      tracker.assertZeroExternal();
      await expect(page.locator('.message-assistant')).toHaveCount(0);

      guards.assertNoRuntimeErrors();
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F7-B2 aborting SSE mid-stream marks assistant message failed without fabricating conclusion (A07)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const llm = await mockOpenAICompatible(page, {
      kind: 'abort',
      errorCode: 'aborted',
      delayMs: 250,
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());
      await configureMockModelInSettings(page);

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await selectSubstringInReader(page, '管理员先核对编号');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

      await sendMessageHandlingConsent(page, '请分步骤解释');

      // If a cancel/stop button is shown during the 250ms window, click it to test AbortController directly
      const cancelStreamBtn = page
        .getByRole('button', { name: /停止生成|取消生成|停止|中止/ })
        .first();
      if (await cancelStreamBtn.isVisible().catch(() => false)) {
        await cancelStreamBtn.click();
      }

      const failedBubble = page.locator('.message-failed').first();
      await expect(failedBubble).toBeVisible({ timeout: 10_000 });
      await expect(failedBubble).toContainText(/没有完成|中断|取消|失败/);

      // Reload and ensure user prompt is preserved without fabricated assistant conclusion
      await page.reload({ waitUntil: 'domcontentloaded' });
      await goToTab(page, 'library');
      await page.locator('.recent-row').first().click();
      await expect(page.locator('.message-user')).toContainText('请分步骤解释');
      await expect(page.locator('.message-failed')).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors({
        ignorePatterns: [/Failed to load resource|ERR_FAILED|aborted/i],
      });
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F7-B3 session without bound chunk disables 收成卡片', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const snapshot = createBaseSnapshot();
      snapshot.data.sessions.push({
        id: 'ses_no_chunk',
        parent_id: null,
        fork_message_id: null,
        fork_chunk_id: null,
        fork_exact: null,
        concept_id: null,
        kind: 'root',
        intent: 'unspecified',
        depth: 0,
        parent_anchor: null,
        seed_name: '无片段纯对话线索',
        summary: null,
        created_at: '2026-11-15T03:33:51Z',
        updated_at: '2026-11-15T03:33:51Z',
        archived_at: null,
      });
      snapshot.counts.sessions = 1;

      await seedViaJsonImport(page, snapshot);
      await goToTab(page, 'library');
      await page.locator('.recent-row', { hasText: '无片段纯对话线索' }).first().click();

      const extractBtn = page.getByRole('button', { name: /收成卡片/ }).first();
      await expect(extractBtn).toBeVisible();
      await expect(extractBtn).toBeDisabled();
      await expect(page.locator('.session-screen, .panorama-screen')).toContainText('没有绑定原文');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F7-B4 XSS payload in Markdown source, messages, and LLM response does not execute script (A25)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const llm = await mockOpenAICompatible(page, {
      kind: 'sse',
      chunks: [
        `安全说明如下：\n\n${CUSTOM_MATERIALS.xssPayload}\n\n[恶意链接](javascript:window.__xss=2)`,
      ],
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createMaliciousSnapshot());
      await configureMockModelInSettings(page);

      // 1. Check Reader rendering of malicious source
      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await expect(page.locator('.reader-sheet')).toBeVisible();
      expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();

      // 2. Check existing malicious message in Session + new streamed XSS payload from LLM
      await goToTab(page, 'library');
      await page.locator('.recent-row').first().click();
      await expect(page.locator('.message-assistant').first()).toBeVisible();

      await sendMessageHandlingConsent(page, '继续输出测试文本');
      await expect(page.locator('.message-assistant').last()).toContainText('安全说明如下');

      const xssState = await page.evaluate(() => ({
        xssVar: (window as unknown as { __xss?: unknown }).__xss,
        scriptCount: document.querySelectorAll('.message-body script, .reader-sheet script').length,
        onerrorCount: document.querySelectorAll('.message-body [onerror], .reader-sheet [onerror]').length,
        jsLinks: document.querySelectorAll('.message-body a[href^="javascript:"]').length,
      }));
      expect(xssState.xssVar).toBeUndefined();
      expect(xssState.scriptCount).toBe(0);
      expect(xssState.onerrorCount).toBe(0);
      expect(xssState.jsLinks).toBe(0);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F7-B5 reopening existing fork from 最近的线索 makes 0 LLM calls (A06)', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const llm = await mockOpenAICompatible(page, {
      kind: 'sse',
      chunks: ['首次生成的历史解释。'],
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());
      await configureMockModelInSettings(page);

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await selectSubstringInReader(page, '登记完成后从蓝色盒移入绿色盒。');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

      await sendMessageHandlingConsent(page, '帮我梳理这个条件');
      await expect(page.locator('.message-assistant')).toContainText('首次生成的历史解释');

      // Reset LLM call log, navigate away, reload, and reopen from Library -> 最近的线索
      llm.reset();
      await goToTab(page, 'library');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await goToTab(page, 'library');
      await page.locator('.recent-row').first().click();

      await expect(page.locator('.message-user')).toContainText('帮我梳理这个条件');
      await expect(page.locator('.message-assistant')).toContainText('首次生成的历史解释');
      expect(llm.calls).toHaveLength(0);
      tracker.assertZeroExternal();

      guards.assertNoRuntimeErrors();
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F7-B6 Session intent pills persist across reload and Panorama shows empty root upstream state', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await selectSubstringInReader(page, '管理员先核对编号');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

      const reviewIntentBtn = page.locator('.intent-pills button', { hasText: /^复习$/ }).first();
      await reviewIntentBtn.click();
      await expect(reviewIntentBtn).toHaveClass(/active/);

      // Ensure Panorama / root upstream state has no parent leak
      if (await page.locator('.parent-pane').isVisible().catch(() => false)) {
        const parentPane = page.locator('.parent-pane');
        await expect(parentPane).toContainText(/起始线索|没有上游|ROOT/);
      }

      await page.reload({ waitUntil: 'domcontentloaded' });
      await goToTab(page, 'library');
      await page.locator('.recent-row').first().click();
      await expect(page.locator('.intent-pills button', { hasText: /^复习$/ }).first()).toHaveClass(/active/);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});
