import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import {
  attachRuntimeGuards,
  mockOpenAICompatible,
  resetBrowserState,
  restrictOutbound,
  seedViaJsonImport,
  type OpenAIMockRequest,
} from './helpers/env';
import {
  CUSTOM_MATERIALS,
  MALFORMED_JSON_FIXTURES,
  createBaseSnapshot,
  createDueReviewSnapshot,
  createMultiRevisionSnapshot,
  createRelearningSnapshot,
  type FoldExportSnapshot,
} from './helpers/fixtures';
import {
  cancelCloudConsent,
  confirmCloudConsent,
  enterDemoMode,
  getTheme,
  goToTab,
  setTheme,
  skipToWorkbench,
} from './helpers/nav';

async function readDownloadText(download: Download): Promise<string> {
  const stream = await download.createReadStream();
  if (!stream) {
    throw new Error('Expected download stream to be readable');
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function selectExactTextInReader(page: Page, targetText: string): Promise<void> {
  const selected = await page.evaluate((needle) => {
    const blocks = Array.from(document.querySelectorAll('.reader-block, .reader-heading'));
    for (const block of blocks) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const text = node.textContent ?? '';
        const idx = text.indexOf(needle);
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + needle.length);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          return true;
        }
      }
    }
    return false;
  }, targetText);

  expect(selected, `Should locate and select "${targetText}" inside Reader`).toBe(true);
  await expect(page.locator('[data-selection-toolbar]')).toBeVisible();
}

async function maybeConfirmCloudConsent(
  page: Page,
  expectedParts?: { endpoint?: string | RegExp; model?: string | RegExp },
): Promise<boolean> {
  const dialog = page.getByRole('dialog').filter({ hasText: /发送|端点|模型|范围|Cloud|consent/i }).first();
  try {
    await dialog.waitFor({ state: 'visible', timeout: 1500 });
    await confirmCloudConsent(page, expectedParts);
    return true;
  } catch {
    return false;
  }
}

async function configureModelSettings(
  page: Page,
  options: {
    baseUrl: string;
    model: string;
    apiKey: string;
    saveOnly?: boolean;
  },
): Promise<void> {
  await goToTab(page, 'settings');
  const modelTab = page.getByRole('tab', { name: /^模型$/ }).first();
  await expect(modelTab).toBeVisible();
  await modelTab.click();

  const advBtn = page.getByRole('button', { name: /高级设置|收起高级设置/ }).first();
  if ((await advBtn.count()) > 0) {
    const expanded = await advBtn.getAttribute('aria-expanded');
    if (expanded !== 'true') {
      await advBtn.click();
    }
  }

  const baseUrlInput = page.getByLabel(/Base URL/i).first();
  await expect(baseUrlInput).toBeVisible();
  await baseUrlInput.fill(options.baseUrl);

  const modelInput = page.getByLabel(/模型名|Model/i).first();
  await expect(modelInput).toBeVisible();
  await modelInput.fill(options.model);

  const keyInput = page.locator('#model-api-key').or(page.getByLabel(/API Key/i)).first();
  await expect(keyInput).toBeVisible();
  await keyInput.fill(options.apiKey);

  const saveBtn = options.saveOnly
    ? page.getByRole('button', { name: /只保存/ }).first()
    : page.getByRole('button', { name: /保存并测试/ }).first();
  await expect(saveBtn).toBeEnabled();
  await saveBtn.click();
}

async function completeGuidedFourStages(page: Page): Promise<void> {
  for (let cardIdx = 0; cardIdx < 3; cardIdx++) {
    await expect(page.getByRole('heading', { name: /讲解/ })).toBeVisible();
    await page.getByRole('button', { name: /答一题/ }).click();

    await expect(page.getByRole('heading', { name: /想一想/ })).toBeVisible();
    if (cardIdx === 1) {
      await page.getByRole('button', { name: /想不起来/ }).click();
    } else {
      const answerBox = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
      await answerBox.fill(`第 ${cardIdx + 1} 题回答：反射角等于入射角，且在同一平面内。`);
      await page.getByRole('button', { name: /看答案/ }).click();
    }

    await expect(page.getByRole('heading', { name: /核对答案/ })).toBeVisible();
    if (cardIdx === 1) {
      await page.getByRole('button', { name: /下次再练/ }).click();
    } else {
      await page.getByRole('button', { name: /我答对了/ }).click();
    }
  }
  await expect(page.getByRole('heading', { name: '本节完成', exact: true })).toBeVisible();
}

function getComposerBox(page: Page): Locator {
  return page
    .locator('.composer textarea, .session-composer textarea')
    .or(page.getByPlaceholder(/追问|输入问题|发消息/))
    .first();
}

test.describe('Tier 3 — Cross-Feature Pairwise Combinations', () => {
  test('T3-01: Onboarding topic -> Guided 4-stage Study -> Cards, Library & Today stats reflect unified data', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    await enterDemoMode(page);
    await page.getByRole('button', { name: /物理 · 光的反射/ }).click();
    await page.getByRole('button', { name: /查找资料/ }).click();

    await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
    await page.getByRole('button', { name: /同意并生成首节/ }).click();

    await expect(page.getByRole('heading', { name: /首节已准备好|继续学习/ })).toBeVisible();
    await page.getByRole('button', { name: /开始学习/ }).click();

    await completeGuidedFourStages(page);

    await page.getByRole('button', { name: /进入完整工作台/ }).click();
    await expect(page.locator('.today-screen')).toBeVisible();
    await expect(page.locator('.stat-strip')).toContainText(/今日完成/);

    await goToTab(page, 'library');
    await expect(page.locator('.source-list').first()).toContainText(/光的反射/);

    await goToTab(page, 'cards');
    const cardRows = page.locator('.card-row');
    await expect(cardRows).toHaveCount(3);
    await expect(page.locator('.cards-screen')).toContainText(/启用|未开始|复习中|重学/);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-02: Library import -> Reader UTF-16 selection -> Fork Session -> SSE -> Extract Card -> Accept -> Review', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    await restrictOutbound(page);
    const targetQuote = '反射角等于入射角';

    const mockCtrl = await mockOpenAICompatible(page, (req: OpenAIMockRequest) => {
      if (req.isModelsRequest) {
        return {
          kind: 'json',
          body: { object: 'list', data: [{ id: 'gpt-4.1-mini', object: 'model' }] },
        };
      }
      const promptText = JSON.stringify(req.jsonBody ?? {});
      if (promptText.includes('草稿') || promptText.includes('question') || promptText.includes('exercise_origin') || promptText.includes('出卡')) {
        return {
          kind: 'json',
          content: JSON.stringify({
            concept_name: '光的反射定律',
            question: '在光的反射中，反射角与入射角有什么定量关系？',
            answer: '反射角等于入射角。',
            evidence_excerpt: targetQuote,
            exercise_origin: 'generated',
            origin_note: '从分叉讨论提取',
          }),
        };
      }
      if (promptText.includes('verdict') || promptText.includes('批改') || promptText.includes('first_answer') || promptText.includes('评分')) {
        return {
          kind: 'json',
          content: JSON.stringify({
            verdict: 'correct',
            suggested_grade: 2,
            hits: ['准确说出反射角等于入射角'],
            observed_errors: [],
            missing_points: [],
            evidence_excerpts: [targetQuote],
            note: '回答准确。',
          }),
        };
      }
      return {
        kind: 'sse',
        chunks: ['根据原文：', `「${targetQuote}」`, '说明二者角度始终相等。'],
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await configureModelSettings(page, {
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-t3-02-key',
    });

    await goToTab(page, 'library');
    await page.getByRole('button', { name: /^导入$/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder('输入材料标题').fill('UTF-16 光学实验记录');
    await dialog.getByPlaceholder(/把原文粘贴在这里/).fill(CUSTOM_MATERIALS.unicodeEmojiUtf16);
    await dialog.getByRole('button', { name: /放上书架/ }).click();

    await expect(page.locator('.reader-screen')).toBeVisible();
    await selectExactTextInReader(page, targetQuote);
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

    await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();
    const firstPrompt = page.getByRole('button', { name: /这段原文在说什么/ });
    if ((await firstPrompt.count()) > 0 && (await firstPrompt.first().isVisible())) {
      await firstPrompt.first().click();
    } else {
      const box = getComposerBox(page);
      await box.fill('请解释这段光学定律。');
      await box.press('Enter');
    }

    await maybeConfirmCloudConsent(page, { model: /gpt-4\.1-mini/ });
    await expect(page.locator('.session-thread')).toContainText(targetQuote);

    await page.getByRole('button', { name: /收成卡片|生成草稿/ }).first().click();
    await maybeConfirmCloudConsent(page);

    await expect(page.locator('.card-detail-screen')).toBeVisible();
    await expect(page.locator('.card-detail-screen')).toContainText(/草稿/);
    await page.getByRole('button', { name: /收下并加入队列/ }).click();
    await expect(page.locator('.card-detail-screen')).toContainText(/启用/);

    await goToTab(page, 'review');
    await expect(page.locator('.review-screen')).toBeVisible();
    await expect(page.locator('.review-screen')).not.toContainText('参考答案');
    await page.locator('.answer-panel textarea').fill('反射角等于入射角。');
    await page.getByRole('button', { name: /提交作答|保存并自评/ }).click();
    await maybeConfirmCloudConsent(page);

    await expect(page.locator('.feedback-card, .self-assess')).toBeVisible();
    const grade2 = page.getByRole('button', { name: /2 · 独立想起/ });
    if (await grade2.isVisible()) {
      await grade2.click();
    }
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();
    expect(mockCtrl.calls.length).toBeGreaterThanOrEqual(1);

    guards.assertNoRuntimeErrors();
  });

  test('T3-03: Source soft-delete pauses dependent active cards while preserving Today & TSV/JSON export history (A12)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    const snapshot = createDueReviewSnapshot({ count: 1, mode: 'self' });
    await seedViaJsonImport(page, snapshot);

    // Complete 1 review first so historical review exists
    await goToTab(page, 'review');
    await page.locator('.answer-panel textarea').fill('登记完成后从蓝色盒移入绿色盒。');
    await page.getByRole('button', { name: /保存并自评/ }).click();
    await page.getByRole('button', { name: /2 · 独立想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*1/);

    // Soft-delete source in Library
    await goToTab(page, 'library');
    await expect(page.locator('.source-row')).toHaveCount(1);
    await page.getByRole('button', { name: /从书架移除/ }).first().click();
    const confirmModal = page.getByRole('dialog');
    await confirmModal.getByRole('button', { name: /移除|确认/ }).click();
    await expect(page.locator('.source-row')).toHaveCount(0);

    // Verify linked card is paused with source-deleted reason
    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /^暂停$/ }).click();
    await expect(page.locator('.card-row')).toHaveCount(1);
    await page.locator('.card-row-main').first().click();
    await expect(page.locator('.decision-box')).toContainText(/来源已删除/);

    // Historical review count preserved in Today
    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*1/);

    // Preserved in TSV & JSON exports
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [tsvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 TSV/ }).click(),
    ]);
    const tsvText = await readDownloadText(tsvDownload);
    expect(tsvText).toContain('#separator:tab');
    const dataRows = tsvText.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
    expect(dataRows.length).toBeGreaterThanOrEqual(1);
    expect(dataRows[0].split('\t').length).toBe(6);

    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const exported = JSON.parse(await readDownloadText(jsonDownload)) as FoldExportSnapshot;
    expect(exported.counts.reviews).toBeGreaterThanOrEqual(1);
    expect(exported.counts.cards).toBeGreaterThanOrEqual(1);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-04: Header theme toggle syncs with Settings Appearance preview cards and persists across reload', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);
    await seedViaJsonImport(page, createBaseSnapshot({ theme: 'paper' }));

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await setTheme(page, 'ink');
    expect(await getTheme(page)).toBe('ink');

    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^外观$/ }).click();
    await expect(page.locator('[data-preview-theme="paper"]')).toBeVisible();
    await expect(page.locator('[data-preview-theme="ink"]')).toBeVisible();
    await expect(page.getByRole('radio', { name: /^墨色$/ })).toBeChecked();

    await page.getByRole('radio', { name: /^纸色$/ }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    await setTheme(page, 'ink');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-05: Settings JSON Export -> DB Reset -> JSON Import restores entities accurately with zero leaked API keys (A23, A27)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    const base = createBaseSnapshot({ theme: 'paper' });
    base.data.sessions.push({
      id: 'ses_export_1',
      parent_id: null,
      fork_message_id: null,
      fork_chunk_id: 'chk_base_a_1',
      fork_exact: '登记完成后从蓝色盒移入绿色盒。',
      concept_id: 'con_base_1',
      kind: 'root',
      intent: 'learn',
      depth: 0,
      parent_anchor: null,
      seed_name: '导入恢复验证线索',
      summary: null,
      created_at: '2026-11-15T03:33:51Z',
      updated_at: '2026-11-15T03:33:51Z',
      archived_at: null,
    });
    base.data.messages.push({
      id: 'msg_export_1',
      session_id: 'ses_export_1',
      ordinal: 0,
      role: 'user',
      content: '为什么从蓝色盒移入绿色盒？',
      cites: '[]',
      meta: '{}',
      status: 'complete',
      error: null,
      created_at: '2026-11-15T03:33:51Z',
    });
    base.counts.sessions = 1;
    base.counts.messages = 1;

    await seedViaJsonImport(page, base);

    const secretKey = 'sk-super-secret-export-check-987654';
    await configureModelSettings(page, {
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: secretKey,
      saveOnly: true,
    });

    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const rawExport = await readDownloadText(jsonDownload);
    expect(rawExport).not.toContain(secretKey);

    const parsed = JSON.parse(rawExport) as FoldExportSnapshot;
    expect(parsed.format).toBe('fold-export/1');
    expect(parsed.scheduler).toBe('fold-sm2e-1');
    expect(parsed.counts.sources).toBe(1);
    expect(parsed.counts.cards).toBe(1);
    expect(parsed.counts.concepts).toBe(1);
    expect(parsed.counts.sessions).toBe(1);

    // Wipe browser state completely
    await resetBrowserState(page);
    await skipToWorkbench(page);
    await goToTab(page, 'library');
    await expect(page.locator('.source-row')).toHaveCount(0);

    // Restore from exported JSON
    await seedViaJsonImport(page, parsed);

    await goToTab(page, 'library');
    await expect(page.locator('.source-row')).toContainText('青石镇档案室');
    await expect(page.locator('.recent-list')).toContainText('导入恢复验证线索');

    await goToTab(page, 'cards');
    await expect(page.locator('.card-row')).toContainText('条目何时从蓝色盒移入绿色盒？');

    // Malformed JSON must fail cleanly without corrupting restored DB
    await seedViaJsonImport(page, MALFORMED_JSON_FIXTURES.wrongFormat, { expectSuccess: false });
    await expect(page.getByText(/格式|无效|失败|不支持|JSON/i).first()).toBeVisible();
    await goToTab(page, 'library');
    await expect(page.locator('.source-row')).toContainText('青石镇档案室');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-06: Semantic edit on active card pauses card for keep/reset while open Review attempt keeps frozen CardRevision (A09)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

    // Open Review to create in-flight attempt bound to R1
    await goToTab(page, 'review');
    const r1Question = '到期复习题 1：条目何时从蓝色盒移入绿色盒？';
    await expect(page.locator('.question-text')).toContainText(r1Question);
    await page.getByRole('button', { name: /暂时离开/ }).click();

    // Edit active card semantically in CardDetail
    await goToTab(page, 'cards');
    await page.locator('.card-row-main').first().click();
    await page.getByRole('button', { name: /编辑题目与证据/ }).click();
    const editFields = page.locator('.card-detail-scroll textarea');
    await editFields.nth(0).fill('修订后题目（R2）：绿色盒在青石镇档案室用于存放什么条目？');
    await editFields.nth(1).fill('已登记条目。');
    await page.getByRole('button', { name: /保存修订/ }).click();

    await expect(page.locator('.decision-box')).toBeVisible();
    await expect(page.getByRole('button', { name: /保留原排期/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /重置这个概念/ })).toBeVisible();

    // Return to in-flight Review attempt: frozen CardRevision R1 must still be displayed
    await goToTab(page, 'review');
    await expect(page.locator('.question-text')).toContainText(r1Question);
    await page.locator('.answer-panel textarea').fill('登记完成后。');
    await page.getByRole('button', { name: /保存并自评/ }).click();
    await page.getByRole('button', { name: /2 · 独立想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    // Resolve card schedule decision after completing in-flight attempt
    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /^暂停$/ }).click();
    await page.locator('.card-row-main').first().click();
    await page.getByRole('button', { name: /保留原排期/ }).click();
    await expect(page.locator('.card-detail-screen')).toContainText(/启用/);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-07: Review grade 0 transitions review concept to relearning (reps=0, lapses+1) and stays in review queue, never new (R3-03)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    // 1. Grade 0 on a 'review' concept -> becomes 'relearning' (reps=0, lapses=1, due_on=tomorrow)
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));
    await goToTab(page, 'review');
    await page.getByRole('button', { name: /想不起来/ }).click();
    await page.getByRole('button', { name: /0 · 没想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    await goToTab(page, 'cards');
    await page.locator('.card-row-main').first().click();
    await expect(page.locator('.card-detail-screen')).toContainText(/重学/);
    await expect(page.locator('.card-detail-screen')).toContainText(/0\s*次/);
    await expect(page.locator('.card-detail-screen')).toContainText(/遗忘\s*1\s*次/);

    // Verify relearning snapshot with reps=0, lapses=1, due_on<=today is served as '到期复习' (never '新卡')
    await resetBrowserState(page);
    await seedViaJsonImport(page, createRelearningSnapshot('2020-01-01'));
    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);
    await expect(page.locator('.stat-strip')).toContainText(/今日新卡\s*0/);

    await goToTab(page, 'review');
    await expect(page.locator('.review-top-meta')).toContainText('到期复习');
    await expect(page.locator('.review-top-meta')).not.toContainText('新卡');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-08: Settings Study timezone change immediately updates Today localDate & due counts (A21)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    // Fix wall clock at 2026-11-20T02:00:00Z -> Shanghai is 2026-11-20, New York is 2026-11-19
    await page.clock.install({ time: new Date('2026-11-20T02:00:00Z') });
    await resetBrowserState(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, dueOn: '2026-11-20', mode: 'self' }));

    await goToTab(page, 'today');
    await expect(page.locator('.today-footnote')).toContainText('Asia/Shanghai');
    await expect(page.locator('.date-line')).toContainText(/20日|20/);
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);

    // Switch timezone to America/New_York (where localDate is 2026-11-19 -> not due yet!)
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^学习$/ }).click();
    await page.getByLabel(/本地时区/).selectOption('America/New_York');
    await page.getByRole('button', { name: /保存学习设置/ }).click();

    await goToTab(page, 'today');
    await expect(page.locator('.today-footnote')).toContainText('America/New_York');
    await expect(page.locator('.date-line')).toContainText(/19日|19/);
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*0/);

    // Switch back to Asia/Shanghai & reload -> persists
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^学习$/ }).click();
    await page.getByLabel(/本地时区/).selectOption('Asia/Shanghai');
    await page.getByRole('button', { name: /保存学习设置/ }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });

    await goToTab(page, 'today');
    await expect(page.locator('.today-footnote')).toContainText('Asia/Shanghai');
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-09: Reader R1 pinned card Locate Evidence after R2/R3 import highlights exact R1 text (A02, A03)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);
    await seedViaJsonImport(page, createMultiRevisionSnapshot());

    // Reader opens latest R3 by default for Material A
    await goToTab(page, 'library');
    await page.locator('.source-main', { hasText: '青石镇档案室' }).click();
    await expect(page.locator('.reader-toolbar-meta')).toContainText('R3');
    await expect(page.locator('.reader-sheet')).toContainText('双人复核');

    // Locate Evidence from R1-pinned card jumps directly to R1 and marks R1 text
    await goToTab(page, 'cards');
    await page.locator('.card-row-main', { hasText: '版本 1' }).click();
    await page.getByRole('button', { name: /定位原文/ }).click();

    await expect(page.locator('.reader-screen')).toBeVisible();
    await expect(page.locator('.reader-toolbar-meta')).toContainText('R1');
    await expect(page.locator('[data-marked="true"]')).toContainText('登记完成后从蓝色盒移入绿色盒。');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-10: Review objection blocks confirmation across reload until explicit switch to self-eval or re-grade (R3-07)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    await restrictOutbound(page);
    await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      return {
        kind: 'json',
        content: JSON.stringify({
          verdict: 'partial',
          suggested_grade: 1,
          hits: ['提到了绿色盒'],
          observed_errors: ['表述略简略'],
          missing_points: ['登记完成条件'],
          evidence_excerpts: ['登记完成后从蓝色盒移入绿色盒。'],
          note: '部分正确。',
        }),
      };
    });

    await resetBrowserState(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'ai' }));
    await configureModelSettings(page, {
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-objection-test',
      saveOnly: true,
    });

    await goToTab(page, 'review');
    await page.locator('.answer-panel textarea').fill('登记完成后移入绿色盒。');
    await page.getByRole('button', { name: /提交作答/ }).click();
    await maybeConfirmCloudConsent(page);

    await expect(page.locator('.feedback-card')).toBeVisible();
    await page.getByRole('button', { name: /对反馈有异议|提出异议/ }).click();
    const objDialog = page.getByRole('dialog');
    await objDialog.locator('textarea').fill('我已经完整写出了登记完成条件。');
    await objDialog.getByRole('button', { name: /记录异议/ }).click();

    await expect(page.getByText(/提出异议|已对这次反馈提出异议/)).toBeVisible();
    await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

    // Reload browser and confirm objection lock persists
    await page.reload({ waitUntil: 'domcontentloaded' });
    await goToTab(page, 'review');
    await expect(page.getByText(/提出异议|你已提出异议/)).toBeVisible();
    await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

    // Explicit switch to self-eval unlocks confirmation
    await page.getByRole('button', { name: /改为自评重评|改为自评/ }).click();
    await page.getByRole('button', { name: /2 · 独立想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    guards.assertNoRuntimeErrors();
  });

  test('T3-11: Per-send CloudConsent updates on endpoint/model change and AbortController cancels in-flight stream cleanly (R3-04, R3-06)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    await restrictOutbound(page);

    const mockCtrl = await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'custom-model-x', object: 'model' }] } };
      }
      return {
        kind: 'sse',
        delayMs: 3500,
        chunks: ['第一段流式回复', '第二段流式回复'],
      };
    });

    await resetBrowserState(page);
    await seedViaJsonImport(page, createBaseSnapshot({ theme: 'paper' }));

    // Configure Endpoint A
    await configureModelSettings(page, {
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-endpoint-a',
      saveOnly: true,
    });

    // Open Reader -> Fork Session
    await goToTab(page, 'library');
    await page.locator('.source-main').first().click();
    await selectExactTextInReader(page, '登记完成后从蓝色盒移入绿色盒。');
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

    const box = getComposerBox(page);
    await box.fill('先测试取消发送。');
    await box.press('Enter');

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|端点|模型|范围/ }).first();
    await expect(consentDialog).toBeVisible();
    await expect(consentDialog).toContainText(/api\.deepseek\.com/);
    await expect(consentDialog).toContainText(/deepseek-chat/);
    await cancelCloudConsent(page);
    expect(mockCtrl.calls.filter((c) => c.isChatRequest)).toHaveLength(0);

    // Change endpoint to Custom URL B -> key must be cleared and require new key
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^模型$/ }).click();
    const advBtn = page.getByRole('button', { name: /高级设置|收起高级设置/ }).first();
    if ((await advBtn.getAttribute('aria-expanded')) !== 'true') await advBtn.click();

    await page.getByLabel(/Base URL/i).fill('https://custom.example.test/v1');
    await page.getByLabel(/模型名|Model/i).fill('custom-model-x');
    await expect(page.locator('#model-api-key')).toHaveValue('');
    await expect(page.getByRole('button', { name: /只保存/ })).toBeDisabled();

    await page.locator('#model-api-key').fill('sk-endpoint-b');
    await page.getByRole('button', { name: /只保存/ }).click();

    // Return to Session -> send -> verify new endpoint/model in CloudConsent -> abort mid-stream
    await goToTab(page, 'library');
    await page.locator('.recent-row').first().click();
    const box2 = getComposerBox(page);
    await box2.fill('测试新端点与中止流。');
    await box2.press('Enter');

    await maybeConfirmCloudConsent(page, {
      endpoint: /custom\.example\.test/,
      model: /custom-model-x/,
    });

    const abortBtn = page.getByRole('button', { name: /停止|中止|取消生成|停止生成/i }).first();
    await expect(abortBtn).toBeVisible({ timeout: 3000 });
    await abortBtn.click();
    await expect(page.locator('.session-thread')).toContainText(/失败|已中止|已取消|failed/i);

    guards.assertNoRuntimeErrors();
  });

  test('T3-12: Reading sources and running Session chat never mutate SM-2e due_on or completedToday (A36)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, dueOn: '2020-01-01', mode: 'ai' }));

    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*0/);

    // Read material in Reader & open a Session fork
    await goToTab(page, 'library');
    await page.locator('.source-main').first().click();
    await selectExactTextInReader(page, '登记完成后从蓝色盒移入绿色盒。');
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();
    await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();

    // Return to Today & CardDetail: zero formal learning mutations
    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*0/);
    await expect(page.locator('.seal-foot')).toContainText(/已复习 0/);

    await goToTab(page, 'cards');
    await page.locator('.card-row-main').first().click();
    await expect(page.locator('.card-detail-scroll')).toContainText('2020-01-01');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('T3-13: Review insufficient_evidence blocks scheduling, while hint + practice preserve immutable firstAnswer (A14, A16, A35)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    await restrictOutbound(page);

    let gradeAttempt = 0;
    await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      const bodyStr = JSON.stringify(req.jsonBody ?? {});
      gradeAttempt += 1;
      if (gradeAttempt === 1) {
        return {
          kind: 'json',
          content: JSON.stringify({
            verdict: 'insufficient_evidence',
            suggested_grade: null,
            hits: [],
            observed_errors: [],
            missing_points: ['证据不足以核对'],
            evidence_excerpts: [],
            note: '当前片段不足以判断。',
          }),
        };
      }
      return {
        kind: 'json',
        content: JSON.stringify({
          verdict: 'partial',
          suggested_grade: 2,
          hits: ['说明了颜色盒子转移'],
          observed_errors: [],
          missing_points: ['强调登记完成条件'],
          evidence_excerpts: ['登记完成后从蓝色盒移入绿色盒。'],
          hint: '想想蓝色盒和绿色盒之间的切换动作。',
          note: '请核对条件。',
        }),
      };
    });

    await resetBrowserState(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'ai' }));
    await configureModelSettings(page, {
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-t3-13-key',
      saveOnly: true,
    });

    await goToTab(page, 'review');
    const firstAns = '首次作答内容不可被覆盖。';
    await page.locator('.answer-panel textarea').fill(firstAns);
    await page.getByRole('button', { name: /提交作答/ }).click();
    await maybeConfirmCloudConsent(page);

    // Insufficient evidence blocks scheduling
    await expect(page.locator('.verdict-stamp')).toContainText(/证据不足/);
    await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

    // Raise objection and re-request AI grading -> partial feedback enables hint + practice while keeping firstAnswer immutable
    await page.getByRole('button', { name: /提出异议|对反馈有异议/ }).click();
    const objDlg = page.getByRole('dialog');
    await objDlg.locator('textarea').fill('重新核对证据');
    await objDlg.getByRole('button', { name: /记录异议/ }).click();
    await page.getByRole('button', { name: /重新请求批改/ }).click();
    await maybeConfirmCloudConsent(page);

    await expect(page.locator('.verdict-stamp')).toContainText(/部分正确/);
    await page.getByRole('button', { name: /看提示/ }).click();
    const practiceBox = page.locator('.practice-box textarea');
    await expect(practiceBox).toBeVisible();
    await practiceBox.fill('重写练习：登记完成后从蓝色盒移入绿色盒。');
    await page.getByRole('button', { name: /记录练习/ }).click();
    await expect(page.locator('.practice-list')).toContainText('重写练习');

    // First answer remains strictly immutable
    await expect(page.locator('.answer-saved-text')).toContainText(firstAns);

    await page.getByRole('button', { name: /2 · 独立想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    guards.assertNoRuntimeErrors();
  });
});
