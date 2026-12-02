import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  attachRuntimeGuards,
  mockOpenAICompatible,
  resetBrowserState,
  restrictOutbound,
  seedViaJsonImport,
} from './helpers/env';
import {
  createBaseSnapshot,
  createDueReviewSnapshot,
  type FoldExportSnapshot,
} from './helpers/fixtures';
import {
  assertNoHorizontalOverflow,
  assertNoOverlapOrClip,
  assertReducedMotionCompliance,
} from './helpers/layout';
import {
  confirmCloudConsent,
  getTheme,
  goToTab,
  setTheme,
  skipToWorkbench,
} from './helpers/nav';

function createFourStatusCardsSnapshot(): FoldExportSnapshot {
  const base = createBaseSnapshot();
  const statuses: ('draft' | 'active' | 'paused' | 'archived')[] = [
    'draft',
    'active',
    'paused',
    'archived',
  ];
  const ts = '2026-11-15T03:33:51Z';

  base.data.concepts = [];
  base.data.cards = [];
  base.data.cardRevisions = [];

  for (let i = 0; i < statuses.length; i++) {
    const st = statuses[i];
    const cid = `con_status_${st}`;
    const cardId = `crd_status_${st}`;
    const revId = `crv_status_${st}`;
    base.data.concepts.push({
      id: cid,
      name: `状态概念-${st}`,
      origin: 'user_selected',
      source_id: 'src_base_a',
      chunk_id: 'chk_base_a_1',
      scheduler: 'fold-sm2e-1',
      state: 'new',
      ease: 2.5,
      interval_days: 0,
      reps: 0,
      lapses: 0,
      due_on: null,
      last_reviewed_at: null,
      created_at: ts,
      archived_at: st === 'archived' ? ts : null,
    });
    base.data.cards.push({
      id: cardId,
      concept_id: cid,
      session_id: null,
      kind: 'recall',
      mode: 'self',
      status: st,
      paused_reason: st === 'paused' ? '手动暂停' : null,
      current_revision_id: revId,
      created_at: ts,
      updated_at: ts,
      archived_at: st === 'archived' ? ts : null,
    });
    base.data.cardRevisions.push({
      id: revId,
      card_id: cardId,
      revision_no: 1,
      question: `状态测试题-${st}`,
      answer: `状态答案-${st}`,
      evidence_chunk_id: 'chk_base_a_1',
      evidence_excerpt: '登记完成后从蓝色盒移入绿色盒。',
      exercise_origin: 'adapted',
      origin_note: `状态-${st}`,
      created_at: ts,
    });
  }
  base.counts.concepts = 4;
  base.counts.cards = 4;
  base.counts.cardRevisions = 4;
  return base;
}

function createDraftCardSnapshot(): FoldExportSnapshot {
  const snap = createBaseSnapshot();
  snap.data.cards[0] = {
    ...snap.data.cards[0],
    status: 'draft',
  };
  return snap;
}

async function configureMockModelInSettings(
  page: Page,
  apiKey = 'sk-tier1-review-key-001',
): Promise<void> {
  await goToTab(page, 'settings');
  const modelTab = page.getByRole('tab', { name: /^模型$/ }).first();
  if ((await modelTab.count()) > 0) {
    await modelTab.click();
  }
  const keyInput = page.locator('#model-api-key, input[type="password"]').first();
  await expect(keyInput).toBeVisible();
  await keyInput.fill(apiKey);
  const saveBtn = page.getByRole('button', { name: /只保存|保存配置|保存并测试/ }).first();
  await expect(saveBtn).toBeEnabled();
  await saveBtn.click();
  await expect(page.getByText(/已保存|连接成功/).first()).toBeVisible();
}

test.describe('Tier 1 — F8: Cards Lifecycle & Semantic Revision Decision', () => {
  test('F8.1 Cards filter tabs filter across 全部, 草稿, 启用, 暂停, 归档', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createFourStatusCardsSnapshot());
    await goToTab(page, 'cards');

    await expect(page.getByText('状态测试题-draft')).toBeVisible();
    await expect(page.getByText('状态测试题-active')).toBeVisible();
    await expect(page.getByText('状态测试题-paused')).toBeVisible();
    await expect(page.getByText('状态测试题-archived')).toBeVisible();

    const cases: [string, string][] = [
      ['草稿', '状态测试题-draft'],
      ['启用', '状态测试题-active'],
      ['暂停', '状态测试题-paused'],
      ['归档', '状态测试题-archived'],
    ];

    for (const [tabLabel, expectedQuestion] of cases) {
      await page.getByRole('button', { name: new RegExp(`^${tabLabel}`) }).first().click();
      await expect(page.locator('.card-row')).toHaveCount(1);
      await expect(page.getByText(expectedQuestion)).toBeVisible();
    }

    await page.getByRole('button', { name: /^全部$/ }).click();
    await expect(page.locator('.card-row')).toHaveCount(4);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F8.2 手写卡片 creates draft card with 自评, 待核, and 未入队 status', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await goToTab(page, 'cards');

    await page.getByRole('button', { name: /手写卡片/ }).click();
    const modal = page.getByRole('dialog', { name: /手写一张自评卡/ });
    await expect(modal).toBeVisible();

    await modal.getByLabel('概念名').fill('手写概念');
    await modal.getByLabel('题目').fill('手写回忆题：水的沸点在标准大气压下是多少？');
    await modal.getByLabel('参考答案').fill('100 摄氏度。');
    await modal.getByRole('button', { name: /保存草稿/ }).click();

    await expect(page.getByRole('heading', { name: /手写回忆题/ })).toBeVisible();
    await expect(page.getByText('草稿').first()).toBeVisible();
    await expect(page.locator('.card-detail-head').getByText('自评卡', { exact: true })).toBeVisible();
    await expect(page.locator('.card-detail-head').getByText('待核', { exact: true })).toBeVisible();

    await goToTab(page, 'cards');
    await expect(page.getByText('未入队')).toBeVisible();

    await goToTab(page, 'today');
    await expect(page.getByText(/新卡 0 \/ 10/)).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F8.3 收下并加入队列 transitions draft to active and makes card available in queue', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDraftCardSnapshot());
    await goToTab(page, 'cards');

    await page.getByText('条目何时从蓝色盒移入绿色盒？').click();
    await expect(page.getByText('草稿').first()).toBeVisible();

    await page.getByRole('button', { name: /收下并加入队列/ }).click();
    await expect(page.getByText('启用').first()).toBeVisible();

    await goToTab(page, 'today');
    await expect(page.getByRole('button', { name: /开始今日新卡/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F8.4 Pause, resume, and archive transitions update card status and preserve history', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'cards');

    await page.getByRole('button', { name: /^暂停$/ }).last().click();
    await page.getByRole('button', { name: /^暂停$/ }).first().click();
    await expect(page.getByText('条目何时从蓝色盒移入绿色盒？')).toBeVisible();

    await page.getByRole('button', { name: /^恢复$/ }).first().click();
    await page.getByRole('button', { name: /^启用$/ }).first().click();
    await expect(page.getByText('条目何时从蓝色盒移入绿色盒？')).toBeVisible();

    await page.getByRole('button', { name: /^归档$/ }).last().click();
    await page.getByRole('dialog', { name: /归档这张卡/ }).getByRole('button', { name: /归档卡片/ }).click();

    await page.getByRole('button', { name: /^归档$/ }).first().click();
    await expect(page.getByText('条目何时从蓝色盒移入绿色盒？')).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F8.5 Semantic edit on active card triggers 保留原排期 vs 重置该概念排期 decision', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'cards');

    await page.getByText('条目何时从蓝色盒移入绿色盒？').click();
    await page.getByRole('button', { name: /编辑题目与证据/ }).click();

    await page
      .getByLabel(/^题目/)
      .and(page.locator('.card-detail-screen textarea'))
      .fill('变更语义后：条目何时可以移入绿色盒？');
    await page.getByLabel(/^答案/).fill('完成核对并登记后才可移入绿色盒。');
    await page.getByRole('button', { name: /保存修订/ }).click();

    await expect(page.getByText('这张卡已暂停')).toBeVisible();
    await expect(page.getByRole('button', { name: /保留原排期，恢复/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /重置这个概念/ })).toBeVisible();
    await expect(page.getByText('R2')).toBeVisible();
    await expect(page.getByText('R1')).toBeVisible();

    await page.getByRole('button', { name: /保留原排期，恢复/ }).click();
    await expect(page.getByText('启用').first()).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F9: Review Blind Recall, Grading, Objection & Idempotent Confirm', () => {
  test('F9.1 Focus Mode blind recall hides reference answer pre-submit, runs timer, and submits answer', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      return {
        kind: 'json',
        content: JSON.stringify({
          verdict: 'correct',
          hits: ['明确指出登记完成后移盒'],
          observed_errors: [],
          missing_points: [],
          hint: null,
          evidence: [
            { chunk_id: 'chk_due_1', excerpt: '登记完成后从蓝色盒移入绿色盒。' },
          ],
          note: '回答准确。',
        }),
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1 }));
    await configureMockModelInSettings(page);

    await goToTab(page, 'review');
    await expect(page.getByText(/到期复习题 1/)).toBeVisible();

    // A13 blind recall invariant: reference answer MUST NOT be visible in DOM before submit
    await expect(page.getByText('参考答案')).toHaveCount(0);
    await expect(page.locator('.self-answer')).toHaveCount(0);
    await expect(page.locator('.answer-meta')).toContainText(/\d{2}:\d{2}/);

    await page.locator('.answer-panel textarea').fill('登记完成后移入绿色盒。');
    await page.getByRole('button', { name: /提交作答/ }).click();

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|模型|范围/ }).first();
    if (await consentDialog.isVisible().catch(() => false)) {
      await confirmCloudConsent(page);
    }

    await expect(page.locator('.answer-saved').getByText('你的首次答案', { exact: true })).toBeVisible();
    await expect(page.getByText('参考答案')).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F9.2 AI grading feedback displays verdict, errors, missing points, and verbatim evidence', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      return {
        kind: 'json',
        content: JSON.stringify({
          verdict: 'partial',
          hits: ['提到了盒子颜色变化'],
          observed_errors: ['误把顺序说成先移盒再登记'],
          missing_points: ['缺少「登记完成后」的前置条件'],
          hint: '注意登记和移动的先后顺序。',
          evidence: [
            { chunk_id: 'chk_due_1', excerpt: '登记完成后从蓝色盒移入绿色盒。' },
          ],
          note: '部分正确，需强调登记完成前置条件。',
        }),
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1 }));
    await configureMockModelInSettings(page);

    await goToTab(page, 'review');
    await page.locator('.answer-panel textarea').fill('先移入绿色盒再登记。');
    await page.getByRole('button', { name: /提交作答/ }).click();

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|模型|范围/ }).first();
    if (await consentDialog.isVisible().catch(() => false)) {
      await confirmCloudConsent(page);
    }

    await expect(page.getByText('部分正确')).toBeVisible();
    await expect(page.getByText('误把顺序说成先移盒再登记')).toBeVisible();
    await expect(page.getByText('缺少「登记完成后」的前置条件')).toBeVisible();
    await expect(page.getByText('逐字定位成功')).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F9.3 需要提示 and 再练一遍 preserve immutable firstAnswer', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      return {
        kind: 'json',
        content: JSON.stringify({
          verdict: 'partial',
          hits: ['提到编号核对'],
          observed_errors: [],
          missing_points: ['未说明移入绿色盒的时机'],
          hint: '提示：登记完成后才移入绿色盒。',
          evidence: [
            { chunk_id: 'chk_due_1', excerpt: '登记完成后从蓝色盒移入绿色盒。' },
          ],
          note: null,
        }),
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1 }));
    await configureMockModelInSettings(page);

    await goToTab(page, 'review');
    const firstAns = '只记得需要先核对编号';
    await page.locator('.answer-panel textarea').fill(firstAns);
    await page.getByRole('button', { name: /提交作答/ }).click();

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|模型|范围/ }).first();
    if (await consentDialog.isVisible().catch(() => false)) {
      await confirmCloudConsent(page);
    }

    await expect(page.locator('.answer-saved-text')).toHaveText(firstAns);

    const hintBtn = page.getByRole('button', { name: /看提示/ });
    if ((await hintBtn.count()) > 0 && (await hintBtn.isVisible())) {
      await hintBtn.click();
    }
    await expect(page.locator('.hint-box')).toContainText('登记完成后才移入绿色盒');

    await page.locator('.practice-box textarea').fill('登记完成后从蓝色盒移入绿色盒。');
    await page.getByRole('button', { name: /记录练习/ }).click();

    await expect(page.getByText('1 次练习')).toBeVisible();
    await expect(page.locator('.answer-saved-text')).toHaveText(firstAns);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F9.4 改为自评 switches to self-assessment and 0-3 rating dock schedules cleanly', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1 }));
    await goToTab(page, 'review');

    await page.getByRole('button', { name: /改为自评/ }).click();
    await expect(page.getByText(/自评 · 不调用模型/)).toBeVisible();

    await page.locator('.answer-panel textarea').fill('登记完成后。');
    await page.getByRole('button', { name: /保存并自评/ }).click();

    await expect(page.getByText(/对照参考答案，自己评级/)).toBeVisible();
    await page.locator('details summary', { hasText: /展开参考答案/ }).click();
    await expect(page.locator('.self-answer')).toContainText('登记完成后。');

    for (const prefix of ['0 ·', '1 ·', '2 ·', '3 ·']) {
      await expect(page.locator('.grade-option', { hasText: prefix })).toBeVisible();
    }

    await page.locator('.grade-option', { hasText: '2 ·' }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();

    await expect(page.getByRole('heading', { name: /这一页折好了/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F9.5 提出异议 blocks confirm until resolved, and 确认评级并排期 updates Today counts', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      return {
        kind: 'json',
        content: JSON.stringify({
          verdict: 'wrong',
          hits: [],
          observed_errors: ['回答不完整'],
          missing_points: ['登记完成后'],
          hint: null,
          evidence: [
            { chunk_id: 'chk_due_1', excerpt: '登记完成后从蓝色盒移入绿色盒。' },
          ],
          note: null,
        }),
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 2 }));
    await configureMockModelInSettings(page);

    await goToTab(page, 'review');
    await page.locator('.answer-panel textarea').fill('登记完成后即可移盒。');
    await page.getByRole('button', { name: /提交作答/ }).click();

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|模型|范围/ }).first();
    if (await consentDialog.isVisible().catch(() => false)) {
      await confirmCloudConsent(page);
    }

    await page.getByRole('button', { name: /对反馈有异议/ }).click();
    const objDialog = page.getByRole('dialog', { name: /对这次反馈提出异议/ });
    await objDialog.locator('textarea').fill('我已经写了登记完成后，判定有误。');
    await objDialog.getByRole('button', { name: /记录异议/ }).click();

    await expect(page.getByText(/已对这次反馈提出异议/)).toBeVisible();
    await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

    // Resolve objection via explicit self switch and confirm
    await page.getByRole('button', { name: /改为自评重评/ }).click();
    await page.locator('.grade-option', { hasText: '2 ·' }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();

    await expect(page.getByRole('heading', { name: /这一页折好了/ })).toBeVisible();
    await page.getByRole('button', { name: /回到今日/ }).click();

    await expect(page.locator('.seal-number')).toHaveText('01');
    await expect(page.getByText(/已复习 1 \/ 50/)).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F10: Settings (Model, Study, Theme, JSON Export/Import, TSV Export)', () => {
  test('F10.1 Settings defaults to model tab and switches provider presets cleanly', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await goToTab(page, 'settings');

    const modelTab = page.getByRole('tab', { name: /^模型$/ });
    await expect(modelTab).toHaveAttribute('aria-selected', 'true');

    const providerGrid = page.locator('.settings-provider-grid');
    for (const providerName of ['DeepSeek', 'OpenAI', 'OpenRouter', 'Ollama']) {
      await expect(providerGrid.getByRole('button', { name: new RegExp(providerName) })).toBeVisible();
    }

    await providerGrid.getByRole('button', { name: /OpenAI/ }).click();
    const advBtn = page.getByRole('button', { name: /高级设置|收起高级设置/ });
    if ((await advBtn.getAttribute('aria-expanded')) !== 'true') {
      await advBtn.click();
    }
    await expect(page.getByLabel('Base URL')).toHaveValue('https://api.openai.com/v1');

    await providerGrid.getByRole('button', { name: /Ollama/ }).click();
    await expect(page.getByLabel('Base URL')).toHaveValue('http://127.0.0.1:11434/v1');

    await providerGrid.getByRole('button', { name: /DeepSeek/ }).click();
    await expect(page.getByLabel('Base URL')).toHaveValue('https://api.deepseek.com');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F10.2 Study quotas (10/50) and timezone select save and persist across reload', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await goToTab(page, 'settings');

    await page.getByRole('tab', { name: /^学习$/ }).click();
    const tzSelect = page.locator('select[aria-label="本地时区"]');
    await expect(tzSelect).toHaveValue('Asia/Shanghai');

    const newCardGroup = page.getByRole('group', { name: '每日新卡上限' });
    const newInput = newCardGroup.locator('input').first();
    await expect(newInput).toHaveValue('10');
    await newInput.fill('15');

    const reviewGroup = page.getByRole('group', { name: '每日复习上限' });
    await expect(reviewGroup.locator('input').first()).toHaveValue('50');

    await tzSelect.selectOption('America/New_York');
    await expect(page.getByText('未保存更改')).toBeVisible();

    await page.getByRole('button', { name: /保存学习设置/ }).click();
    await expect(page.getByText(/学习设置已保存/)).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^学习$/ }).click();
    await expect(page.locator('select[aria-label="本地时区"]')).toHaveValue('America/New_York');
    await expect(page.getByRole('group', { name: '每日新卡上限' }).locator('input').first()).toHaveValue('15');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F10.3 Appearance Paper/Ink theme cards toggle data-theme and persist across reload', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot({ theme: 'paper' }));
    await goToTab(page, 'settings');

    await page.getByRole('tab', { name: /^外观$/ }).click();
    await expect(page.getByRole('radio', { name: '纸色' })).toBeChecked();

    await setTheme(page, 'ink');
    expect(await getTheme(page)).toBe('ink');

    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await getTheme(page)).toBe('ink');

    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^外观$/ }).click();
    await setTheme(page, 'paper');
    expect(await getTheme(page)).toBe('paper');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F10.4 JSON Export downloads secret-free fold-export/1 and JSON Import restores workspace', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 2 }));
    await configureMockModelInSettings(page, 'sk-secret-must-never-export-999');

    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const rawJson = fs.readFileSync(filePath!, 'utf8');
    expect(rawJson).not.toContain('sk-secret-must-never-export-999');

    const parsed = JSON.parse(rawJson) as FoldExportSnapshot;
    expect(parsed.format).toBe('fold-export/1');
    expect(parsed.scheduler).toBe('fold-sm2e-1');
    expect(parsed.counts.cards).toBe(2);

    // Reset browser state completely and restore via JSON Import
    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, parsed);

    await goToTab(page, 'cards');
    await expect(page.locator('.card-row')).toHaveCount(2);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F10.5 Anki 6-column TSV Export downloads properly formatted #separator:tab file', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());

    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^数据$/ }).click();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 TSV/ }).click(),
    ]);
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const tsvText = fs.readFileSync(filePath!, 'utf8').trim();
    const lines = tsvText.split(/\r?\n/);

    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:true');
    expect(lines.length).toBeGreaterThanOrEqual(3);

    const columns = lines[2].split('\t');
    expect(columns).toHaveLength(6);
    expect(columns[0]).toContain('条目何时从蓝色盒移入绿色盒？');
    expect(columns[1]).toContain('登记完成后。');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F11: Responsive Layout & Reduced Motion', () => {
  test('F11.1 Desktop 1280x800 passes overflow and overlap checks across main tabs', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await page.setViewportSize({ width: 1280, height: 800 });
    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

    for (const tab of ['today', 'library', 'cards', 'review', 'settings'] as const) {
      await goToTab(page, tab);
      await assertNoHorizontalOverflow(page);
      await assertNoOverlapOrClip(page);
    }

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F11.2 Compact 720x700 layout keeps Reader and Panorama <=900px drawers accessible', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await page.setViewportSize({ width: 720, height: 700 });
    await resetBrowserState(page);
    await skipToWorkbench(page);

    const snap = createBaseSnapshot();
    snap.data.sessions = [
      {
        id: 'ses_drawer_1',
        parent_id: null,
        fork_message_id: null,
        fork_chunk_id: 'chk_base_a_1',
        fork_exact: '登记完成后从蓝色盒移入绿色盒。',
        concept_id: 'con_base_1',
        kind: 'root',
        intent: 'learn',
        depth: 0,
        parent_anchor: null,
        seed_name: '抽屉布局测试线索',
        summary: null,
        created_at: '2026-11-15T03:34:00Z',
        updated_at: '2026-11-15T03:35:00Z',
        archived_at: null,
      },
    ];
    snap.counts.sessions = 1;
    await seedViaJsonImport(page, snap);

    // Reader at 720x700
    await goToTab(page, 'library');
    await page.locator('.source-main', { hasText: '青石镇档案室' }).click();
    await expect(page.locator('.reader-title')).toHaveText('青石镇档案室');
    await assertNoHorizontalOverflow(page);

    const marginToggle = page
      .getByRole('button', { name: /折痕|边注|Marginalia|批注/i })
      .first();
    if ((await marginToggle.count()) > 0 && (await marginToggle.isVisible())) {
      await marginToggle.click();
    }
    const readerMargin = page.locator('.reader-margin');
    await expect(readerMargin.getByText(/处折痕|当前证据锁定/).first()).toBeVisible();
    await readerMargin.locator('.drawer-close-btn').click();

    // Panorama at 720x700
    await goToTab(page, 'today');
    await page.locator('.recent-row', { hasText: '抽屉布局测试线索' }).click();
    await page.getByRole('button', { name: /全景视图/ }).click();
    await assertNoHorizontalOverflow(page);

    const paneToggle = page
      .getByRole('button', { name: /原文证据|上游|面板|抽屉|证据/i })
      .first();
    if ((await paneToggle.count()) > 0 && (await paneToggle.isVisible())) {
      await paneToggle.click();
    }

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F11.3 Mobile 360x640 Onboarding and Settings top-tabs collapse without overflow', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await page.setViewportSize({ width: 360, height: 640 });
    await resetBrowserState(page);

    await expect(page.getByRole('heading', { name: /连接 AI|打开学习/ })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertNoOverlapOrClip(page);

    await skipToWorkbench(page);
    await goToTab(page, 'settings');
    await assertNoHorizontalOverflow(page);

    const tablist = page.getByRole('tablist', { name: /设置分类/ });
    await expect(tablist).toBeVisible();
    await expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');
    await assertNoOverlapOrClip(page);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F11.4 Mobile 360x640 bottom-pinned Review rating dock remains visible and unclipped', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await page.setViewportSize({ width: 360, height: 640 });
    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

    await goToTab(page, 'review');
    await page.locator('.answer-panel textarea').fill('登记完成后。');
    await page.getByRole('button', { name: /保存并自评/ }).click();

    const dock = page.locator('.review-action-dock');
    await expect(dock).toBeVisible();
    const confirmBtn = page.getByRole('button', { name: /确认评级并排期/ });
    await expect(confirmBtn).toBeVisible();

    const box = await dock.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(360);
    expect(box!.x).toBeGreaterThanOrEqual(0);

    await assertNoHorizontalOverflow(page);
    await assertNoOverlapOrClip(page);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F11.5 prefers-reduced-motion: reduce collapses transitions and animations to <= 1ms', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

    for (const tab of ['today', 'cards', 'review', 'settings'] as const) {
      await goToTab(page, tab);
      await assertReducedMotionCompliance(page);
    }

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});
