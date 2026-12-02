import fs from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  attachRuntimeGuards,
  mockOpenAICompatible,
  resetBrowserState,
  restrictOutbound,
  seedViaJsonImport,
} from './helpers/env';
import {
  MALFORMED_JSON_FIXTURES,
  createBaseSnapshot,
  createDueReviewSnapshot,
  createRelearningSnapshot,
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

async function configureMockModelInSettings(page: Page, apiKey = 'sk-e2e-review-key-999'): Promise<void> {
  await goToTab(page, 'settings');
  await page.getByRole('tab', { name: /^模型$/ }).first().click();

  const keyInput = page.locator('#model-api-key').or(page.getByLabel(/API Key/i)).first();
  await expect(keyInput).toBeVisible();
  if (await keyInput.isEnabled()) {
    await keyInput.fill(apiKey);
    const saveOnlyBtn = page.getByRole('button', { name: /只保存/ }).first();
    await expect(saveOnlyBtn).toBeEnabled();
    await saveOnlyBtn.click();
  }
}

async function submitReviewAnswerHandlingConsent(page: Page, answerText: string): Promise<void> {
  const textarea = page.locator('.answer-panel textarea').first();
  await expect(textarea).toBeVisible();
  await textarea.fill(answerText);

  const submitBtn = page.getByRole('button', { name: /提交作答|保存并自评/ }).first();
  await expect(submitBtn).toBeEnabled();
  await submitBtn.click();

  const consentDialog = page
    .getByRole('dialog')
    .filter({ hasText: /发送|端点|模型|范围/ })
    .first();
  try {
    await consentDialog.waitFor({ state: 'visible', timeout: 2000 });
    await confirmCloudConsent(page);
  } catch {
    // Cloud consent already acknowledged or running in self/demo mode
  }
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
  expect(ok, `Expected to select "${targetText}" inside Reader`).toBe(true);
}

test.describe('Tier 2 — F8 Cards Boundaries', () => {
  test('F8-B1 draft card (未入队) is excluded from Today and Review until 收下并加入队列 (A08)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const snapshot = createBaseSnapshot();
      snapshot.data.cards[0].status = 'draft';
      await seedViaJsonImport(page, snapshot);

      // Today shows 0 new available & 0 due while card is draft
      await goToTab(page, 'today');
      await expect(page.locator('.seal-number')).toHaveText('00');
      await expect(page.locator('.stat-strip')).toContainText('0 张');

      // Review shows no tasks
      await goToTab(page, 'review');
      await expect(page.locator('.review-empty')).toBeVisible();
      await page.getByRole('button', { name: /回到今日/ }).first().click();

      // Cards list shows 未入队, accept it in CardDetail
      await goToTab(page, 'cards');
      await expect(page.locator('.card-row')).toContainText('未入队');
      await page.locator('.card-row-main').first().click();
      await expect(page.locator('.card-detail-screen')).toContainText('未入队');

      await page.getByRole('button', { name: /收下并加入队列/ }).click();
      await expect(page.locator('.card-detail-screen')).toContainText('启用');

      // Now Today shows 1 new card available and Review surfaces it
      await goToTab(page, 'today');
      await expect(page.locator('.review-hero')).toContainText('1');
      await goToTab(page, 'review');
      await expect(page.locator('.question-text')).toContainText('条目何时从蓝色盒移入绿色盒？');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F8-B2 question > 500, answer > 4000, or empty fields are rejected on card creation/edit', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'cards');

      // Empty fields in manual authoring modal
      await page.getByRole('button', { name: /手写卡片/ }).click();
      const dialog = page.getByRole('dialog', { name: /手写一张自评卡/ }).first();
      await expect(dialog).toBeVisible();

      await dialog.getByLabel(/概念名/).fill('测试概念');
      await dialog.getByLabel(/题目/).fill('   ');
      await dialog.getByLabel(/参考答案/).fill('答案内容');
      await dialog.getByRole('button', { name: /保存草稿/ }).click();
      await expect(dialog).toBeVisible();

      // Question > 500 chars rejected
      await dialog.getByLabel(/题目/).fill('问'.repeat(501));
      await dialog.getByRole('button', { name: /保存草稿/ }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/过长/).first()).toBeVisible();

      // Answer > 4000 chars rejected
      await dialog.getByLabel(/题目/).fill('正常长度的问题？');
      await dialog.getByLabel(/参考答案/).fill('答'.repeat(4001));
      await dialog.getByRole('button', { name: /保存草稿/ }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(/过长/).first()).toBeVisible();

      // Valid manual card saves cleanly
      await dialog.getByLabel(/参考答案/).fill('正常长度的答案。');
      await dialog.getByRole('button', { name: /保存草稿/ }).click();
      await expect(page.locator('.card-detail-screen')).toBeVisible();

      // Empty edit rejected in CardDetail
      await page.getByRole('button', { name: /编辑题目与证据/ }).click();
      await page.locator('.card-detail-screen textarea').nth(0).fill('');
      await page.getByRole('button', { name: /保存修订/ }).click();
      await expect(page.getByRole('button', { name: /保存修订/ })).toBeVisible();
      await expect(page.locator('.form-error').filter({ hasText: /不能为空/ })).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F8-B3 source_exact origin rejects non-verbatim question (origin_not_exact, A34)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'cards');
      await page.locator('.card-row-main').first().click();
      await page.getByRole('button', { name: /编辑题目与证据/ }).click();

      // Question is NOT a substring of quote_exact ('登记完成后从蓝色盒移入绿色盒。')
      await page.locator('.card-detail-screen select').first().selectOption('source_exact');
      await page.getByRole('button', { name: /保存修订/ }).click();

      // Must reject with origin_not_exact message and remain in editing mode
      await expect(page.getByText(/题干并不在所选原文中|不能标为「原题」/).first()).toBeVisible();
      await expect(page.getByRole('button', { name: /保存修订/ })).toBeVisible();

      // Exact verbatim substring from quote_exact succeeds
      await page.locator('.card-detail-screen textarea').nth(0).fill('登记完成后从蓝色盒移入绿色盒。');
      await page.getByRole('button', { name: /保存修订/ }).click();
      await expect(page.locator('.card-detail-screen')).toContainText('原题');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F8-B4 non-semantic edit saves without schedule reset while semantic edit requires keep/reset (A09)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'cards');
      await page.locator('.card-row-main').first().click();
      await expect(page.locator('.card-detail-screen')).toContainText('启用');

      // 1. Non-semantic edit (only originNote changed) -> stays active, no decision-box
      await page.getByRole('button', { name: /编辑题目与证据/ }).click();
      await page.locator('.card-detail-screen input').first().fill('补充来源备注，不改题意');
      await page.getByRole('button', { name: /保存修订/ }).click();

      await expect(page.locator('.decision-box')).toHaveCount(0);
      await expect(page.locator('.card-detail-screen')).toContainText('启用');
      await expect(page.locator('.card-detail-screen')).toContainText('补充来源备注，不改题意');

      // 2. Semantic edit (question changed on active card) -> pauses & requires keep/reset
      await page.getByRole('button', { name: /编辑题目与证据/ }).click();
      await page.locator('.card-detail-screen textarea').nth(0).fill('修改后的新回忆问题：何时移入绿色盒？');
      await page.getByRole('button', { name: /保存修订/ }).click();

      await expect(page.locator('.decision-box')).toBeVisible();
      await expect(page.getByRole('button', { name: /保留原排期/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /重置这个概念/ })).toBeVisible();

      // Resolving via keep restores active status
      await page.getByRole('button', { name: /保留原排期/ }).click();
      await expect(page.locator('.decision-box')).toHaveCount(0);
      await expect(page.locator('.card-detail-screen')).toContainText('启用');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F8-B5 archived card disallows edits and stays excluded from Review queue', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const snapshot = createDueReviewSnapshot({ count: 1, mode: 'self' });
      snapshot.data.cards[0].status = 'archived';
      snapshot.data.cards[0].archived_at = '2026-11-16T00:00:00Z';
      await seedViaJsonImport(page, snapshot);

      // Excluded from Review
      await goToTab(page, 'review');
      await expect(page.locator('.review-empty')).toBeVisible();
      await page.getByRole('button', { name: /回到今日/ }).first().click();

      // Open archived card in Cards -> archived filter -> edit button absent
      await goToTab(page, 'cards');
      await page.getByRole('button', { name: /^归档$/ }).click();
      await expect(page.locator('.card-row')).toHaveCount(1);
      await page.locator('.card-row-main').first().click();

      await expect(page.locator('.card-detail-screen')).toContainText('归档');
      await expect(page.getByRole('button', { name: /编辑题目与证据/ })).toHaveCount(0);
      await expect(page.getByRole('button', { name: /暂停/ })).toHaveCount(0);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F8-B6 manual card authoring enforces self mode and unspecified origin (A11)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'cards');

      await page.getByRole('button', { name: /手写卡片/ }).click();
      const dialog = page.getByRole('dialog', { name: /手写一张自评卡/ }).first();
      await dialog.getByLabel(/概念名/).fill('手写概念');
      await dialog.getByLabel(/题目/).fill('如何验证手写卡的来源标记？');
      await dialog.getByLabel(/参考答案/).fill('它必须标记为自评卡与待核。');
      await dialog.getByRole('button', { name: /保存草稿/ }).click();

      const detail = page.locator('.card-detail-screen');
      await expect(detail).toBeVisible();
      await expect(detail).toContainText('自评卡');
      await expect(detail).toContainText('待核');
      await expect(detail).toContainText('无来源证据');
      await expect(detail).not.toContainText('AI 参考');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F9 Review Boundaries', () => {
  test('F9-B1 awaiting pre-submit DOM and storage hide referenceAnswer completely (A13)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const secretReferenceAnswer = 'SECRET_REFERENCE_ANSWER_88421_DO_NOT_LEAK';
      const snapshot = createDueReviewSnapshot({ count: 1, mode: 'self' });
      snapshot.data.cardRevisions[0].answer = secretReferenceAnswer;
      await seedViaJsonImport(page, snapshot);

      await goToTab(page, 'review');
      await expect(page.locator('.question-text')).toBeVisible();

      // Pre-submit: referenceAnswer MUST NOT exist in visible DOM or web storage
      const leakedPreSubmit = await page.evaluate((secret) => {
        const bodyText = document.body.innerText;
        const lsDump = JSON.stringify(window.localStorage);
        const ssDump = JSON.stringify(window.sessionStorage);
        return {
          inDom: bodyText.includes(secret),
          inLocalStorage: lsDump.includes(secret),
          inSessionStorage: ssDump.includes(secret),
        };
      }, secretReferenceAnswer);
      expect(leakedPreSubmit).toEqual({
        inDom: false,
        inLocalStorage: false,
        inSessionStorage: false,
      });

      // Submit answer -> referenceAnswer now becomes inspectable
      await submitReviewAnswerHandlingConsent(page, '登记完成后。');
      const expandSummary = page.getByText('展开参考答案');
      if (await expandSummary.isVisible().catch(() => false)) {
        await expandSummary.click();
      }
      await expect(page.locator('.self-answer')).toContainText(secretReferenceAnswer);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F9-B2 empty and whitespace answer blocks submit in Review', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

      await goToTab(page, 'review');
      const textarea = page.locator('.answer-panel textarea').first();
      const submitBtn = page.getByRole('button', { name: /提交作答|保存并自评/ }).first();
      await expect(submitBtn).toBeDisabled();

      await textarea.fill('   \n\t   ');
      await expect(submitBtn).toBeDisabled();

      // Ctrl/Cmd+Enter on whitespace must show error or stay on awaiting without advancing
      await textarea.press('Control+Enter');
      await expect(page.locator('.answer-panel')).toBeVisible();
      await expect(page.locator('.answer-saved')).toHaveCount(0);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F9-B3 ai_failed preserves firstAnswer and blocks confirm until retry or explicit 改为自评 (A17)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const llm = await mockOpenAICompatible(page, {
      kind: 'error',
      status: 500,
      message: 'Internal Server Error during grading',
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'ai' }));
      await configureMockModelInSettings(page);

      await goToTab(page, 'review');
      const myAnswer = '我的原始回忆答案：登记完成后移入绿色盒。';
      await submitReviewAnswerHandlingConsent(page, myAnswer);

      await expect(page.locator('.ai-error-box')).toBeVisible();
      await expect(page.locator('.answer-saved-text')).toContainText(myAnswer);
      await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

      // Explicitly switch to self-eval -> firstAnswer preserved and rating dock unlocked
      await page.getByRole('button', { name: /改为自评/ }).first().click();
      await expect(page.locator('.self-assess')).toBeVisible();
      await expect(page.locator('.answer-saved-text')).toContainText(myAnswer);
      await expect(page.getByRole('button', { name: /确认评级并排期/ })).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors({
        ignorePatterns: [/Failed to load resource|status of 500/i],
      });
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F9-B4 insufficient_evidence and objected (empty reason rejected) both block confirm (A16, R3-07)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    let mode: 'insufficient' | 'correct' = 'insufficient';
    const llm = await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return {
          kind: 'json',
          status: 200,
          body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] },
        };
      }
      if (mode === 'insufficient') {
        return {
          kind: 'json',
          status: 200,
          content: JSON.stringify({
            verdict: 'insufficient_evidence',
            hits: [],
            observed_errors: [],
            missing_points: ['所给证据不足以核对。'],
            hint: null,
            evidence: [],
            note: '证据不足',
          }),
        };
      }
      return {
        kind: 'json',
        status: 200,
        content: JSON.stringify({
          verdict: 'correct',
          hits: ['命中登记完成后条件'],
          observed_errors: [],
          missing_points: [],
          hint: null,
          evidence: [{ chunk_id: 'chk_due_1', excerpt: '登记完成后从蓝色盒移入绿色盒。' }],
          note: null,
        }),
      };
    });

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createDueReviewSnapshot({ count: 2, mode: 'ai' }));
      await configureMockModelInSettings(page);

      // Part 1: insufficient_evidence blocks confirm
      await goToTab(page, 'review');
      await submitReviewAnswerHandlingConsent(page, '登记完成后。');
      await expect(page.locator('.verdict-stamp')).toContainText('证据不足');
      await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);
      await page.getByRole('button', { name: /结束本次，不改排期/ }).click();
      await page.getByRole('button', { name: /跳过，不改排期/ }).click();

      // Part 2: valid feedback -> raise objection (empty reason blocked, non-empty reason blocks confirm)
      mode = 'correct';
      await expect(page.locator('.question-text')).toBeVisible();
      await submitReviewAnswerHandlingConsent(page, '登记完成后。');
      await expect(page.locator('.verdict-stamp')).toContainText('正确');

      await page.getByRole('button', { name: /对反馈有异议|提出异议/ }).click();
      const objDialog = page.getByRole('dialog', { name: /提出异议/ }).first();
      await expect(objDialog).toBeVisible();

      const recordObjBtn = objDialog.getByRole('button', { name: /记录异议/ });
      await expect(recordObjBtn).toBeDisabled();

      await objDialog.locator('textarea').fill('   ');
      await expect(recordObjBtn).toBeDisabled();

      await objDialog.locator('textarea').fill('证据引用遗漏关键前提');
      await expect(recordObjBtn).toBeEnabled();
      await recordObjBtn.click();

      await expect(page.locator('.ai-error-box')).toContainText('提出异议');
      await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F9-B5 double-click confirm obeys idempotency and enforces 1-review/concept/day lock (A28-A30)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      // Seed 2 due cards belonging to the SAME concept (`con_shared_1`)
      const snapshot = createDueReviewSnapshot({ count: 2, mode: 'self' });
      snapshot.data.cards[1].concept_id = snapshot.data.concepts[0].id;
      snapshot.data.concepts.pop();
      snapshot.counts.concepts = 1;
      await seedViaJsonImport(page, snapshot);

      await goToTab(page, 'review');
      await submitReviewAnswerHandlingConsent(page, '登记完成后。');
      await page.locator('.grade-option', { hasText: /2 ·/ }).click();

      // Rapid double-click on confirm
      const confirmBtn = page.getByRole('button', { name: /确认评级并排期/ });
      await confirmBtn.dblclick();

      await expect(page.locator('.result-screen')).toBeVisible();

      // Next task should NOT serve the 2nd card of the same concept on the same day
      await page.getByRole('button', { name: /下一张/ }).click();
      await expect(page.locator('.review-empty')).toBeVisible();

      // Today must show exactly 1 confirmed review
      await goToTab(page, 'today');
      await expect(page.locator('.stat-strip')).toContainText('1 次确认');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F9-B6 relearning concept is classified as review (never new) and 想不起来 defaults to self grade 0', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createRelearningSnapshot('2020-01-01'));

      // Today must count it as due review (1 due, 0 new)
      await goToTab(page, 'today');
      await expect(page.locator('.seal-number')).toHaveText('01');
      await expect(page.locator('.stat-strip')).toContainText('0 张');

      await goToTab(page, 'review');
      await expect(page.locator('.review-top-meta')).toContainText('到期复习');
      await expect(page.locator('.review-top-meta')).not.toContainText('新卡');

      // Clicking 想不起来 submits without LLM call and moves to self-assess with grade 0 preselected
      await page.getByRole('button', { name: /想不起来/ }).click();
      await expect(page.locator('.self-assess')).toBeVisible();
      await expect(page.locator('.grade-option.active')).toContainText('0 ·');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F10 Settings Boundaries', () => {
  test('F10-B1 changing Base URL clears unsaved key and enforces needsNewKey (SETTINGS-DESIGN:10)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await configureMockModelInSettings(page, 'sk-deepseek-original-key-1234');

      // Expand advanced settings and change Base URL away from DeepSeek
      const advBtn = page.getByRole('button', { name: /高级设置|收起高级设置/ }).first();
      if ((await advBtn.getAttribute('aria-expanded')) !== 'true') {
        await advBtn.click();
      }

      const urlInput = page.getByLabel(/Base URL/i).first();
      await urlInput.fill('https://custom-endpoint.example.com/v1');

      const keyInput = page.locator('#model-api-key').or(page.getByLabel(/API Key/i)).first();
      await expect(keyInput).toHaveValue('');
      await expect(page.locator('#model-api-key-hint')).toContainText('服务地址已变更');

      // Save buttons must be disabled until a new key is provided for the changed endpoint
      await expect(page.getByRole('button', { name: /只保存/ })).toBeDisabled();
      await expect(page.getByRole('button', { name: /保存并测试/ })).toBeDisabled();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F10-B2 Ollama preset permits saving without API key', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'settings');
      await page.getByRole('tab', { name: /^模型$/ }).first().click();

      await page.getByRole('button', { name: /Ollama/i }).click();
      const keyInput = page.locator('#model-api-key').or(page.getByLabel(/API Key/i)).first();
      await expect(keyInput).toHaveValue('');

      const saveOnlyBtn = page.getByRole('button', { name: /只保存/ }).first();
      await expect(saveOnlyBtn).toBeEnabled();
      await saveOnlyBtn.click();

      await expect(page.getByText(/已保存/)).toBeVisible();
      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F10-B3 Study quotas clamp [1..200] / [1..500] and dirty badge persists across Theme toggle', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      // Seed boundary values daily_new = 1, daily_review = 500
      const snapshot = createBaseSnapshot();
      const sNew = snapshot.data.settings.find((s) => s.key === 'study.daily_new');
      const sRev = snapshot.data.settings.find((s) => s.key === 'study.daily_review');
      if (sNew) sNew.value = '1';
      if (sRev) sRev.value = '500';
      await seedViaJsonImport(page, snapshot);

      await goToTab(page, 'settings');
      await page.getByRole('tab', { name: /^学习$/ }).first().click();

      const newGroup = page.getByRole('group', { name: '每日新卡上限' });
      const revGroup = page.getByRole('group', { name: '每日复习上限' });

      // At min=1, decrement is disabled; at max=500, increment is disabled
      await expect(newGroup.getByRole('button', { name: '减少' })).toBeDisabled();
      await expect(revGroup.getByRole('button', { name: '增加' })).toBeDisabled();

      // Increment dailyNew -> dirty badge appears
      await newGroup.getByRole('button', { name: '增加' }).click();
      await expect(newGroup).toContainText('2');
      await expect(page.locator('#settings-study')).toContainText('未保存更改');
      await expect(page.getByRole('tab', { name: /学习/ })).toContainText('未保存');

      // Switch to 外观 and toggle theme -> must NOT overwrite unsaved Study changes
      const initialTheme = await getTheme(page);
      const nextTheme = initialTheme === 'paper' ? 'ink' : 'paper';
      await page.getByRole('tab', { name: /^外观$/ }).first().click();
      await setTheme(page, nextTheme);

      await page.getByRole('tab', { name: /学习/ }).first().click();
      await expect(newGroup).toContainText('2');
      await expect(page.locator('#settings-study')).toContainText('未保存更改');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F10-B4 malformed JSON fixtures are rejected on Import without corrupting existing DB', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      for (const [label, payload] of Object.entries(MALFORMED_JSON_FIXTURES)) {
        await seedViaJsonImport(page, payload, {
          fileName: `${label}.json`,
          expectSuccess: false,
        });
        await expect(
          page.getByText(/导入失败|格式无效|不是合法的 JSON|不支持|缺少/),
        ).toBeVisible();
      }

      // Existing DB source & card must remain completely intact
      await goToTab(page, 'library');
      await expect(page.locator('.source-row')).toHaveCount(1);
      await expect(page.locator('.source-title')).toContainText('青石镇档案室');

      await goToTab(page, 'cards');
      await expect(page.locator('.card-row')).toHaveCount(1);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F10-B5 exported JSON and TSV contain zero sk-/secret strings and preserve 6-column TSV format (A22/A23)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      const snapshot: FoldExportSnapshot = createBaseSnapshot();
      snapshot.data.cardRevisions[0].question = '含换行\n和\t制表符的问题？';
      await seedViaJsonImport(page, snapshot);

      const secret = 'sk-export-secret-must-never-leak-777';
      await configureMockModelInSettings(page, secret);

      await page.getByRole('tab', { name: /^数据$/ }).first().click();

      // Export JSON and verify zero secret strings & accurate counts
      const [jsonDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: /导出 JSON/ }).click(),
      ]);
      const jsonPath = await jsonDownload.path();
      expect(jsonPath).toBeTruthy();
      const jsonRaw = await fs.readFile(jsonPath!, 'utf8');
      expect(jsonRaw).not.toContain(secret);
      expect(jsonRaw).not.toContain('sk-export-secret');
      const parsed = JSON.parse(jsonRaw) as FoldExportSnapshot;
      expect(parsed.format).toBe('fold-export/1');
      expect(parsed.scheduler).toBe('fold-sm2e-1');
      expect(parsed.counts.cards).toBe(1);

      // Export TSV and verify 6-column escaping & zero secret strings
      const [tsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: /导出 TSV/ }).click(),
      ]);
      const tsvPath = await tsvDownload.path();
      expect(tsvPath).toBeTruthy();
      const tsvRaw = await fs.readFile(tsvPath!, 'utf8');
      expect(tsvRaw).not.toContain(secret);
      const lines = tsvRaw.trim().split('\n');
      expect(lines[0]).toBe('#separator:tab');
      expect(lines[1]).toBe('#html:true');
      const dataCols = lines[2].split('\t');
      expect(dataCols).toHaveLength(6);
      expect(dataCols[0]).toContain('<br>');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F10-B6 Settings opens on Model tab by default (PROJECT.md §1)', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);

      await goToTab(page, 'settings');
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

test.describe('Tier 2 — F11 Responsive & Motion Boundaries', () => {
  test('F11-B1 360x480 ultra-short and 360x640 mobile Settings switch to horizontal tabs without overflow', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'settings');

      for (const vp of [
        { width: 360, height: 640 },
        { width: 360, height: 480 },
      ]) {
        await page.setViewportSize(vp);
        const tablist = page.getByRole('tablist', { name: '设置分类' });
        await expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');
        await assertNoHorizontalOverflow(page);
        await assertNoOverlapOrClip(page);
      }

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F11-B2 keyboard ArrowRight/ArrowLeft/Home/End navigates Settings role=tab items', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await goToTab(page, 'settings');

      const modelTab = page.getByRole('tab', { name: /^模型$/ }).first();
      const studyTab = page.getByRole('tab', { name: /^学习$/ }).first();
      const privacyTab = page.getByRole('tab', { name: /^隐私$/ }).first();

      await modelTab.focus();
      await expect(modelTab).toHaveAttribute('aria-selected', 'true');

      await page.keyboard.press('ArrowRight');
      await expect(studyTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#settings-study')).toBeVisible();

      await page.keyboard.press('End');
      await expect(privacyTab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#settings-privacy')).toBeVisible();

      await page.keyboard.press('Home');
      await expect(modelTab).toHaveAttribute('aria-selected', 'true');

      await page.keyboard.press('ArrowLeft');
      await expect(privacyTab).toHaveAttribute('aria-selected', 'true');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F11-B3 <=900px (720x700) Reader exposes interactive Marginalia drawer without horizontal overflow', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await page.setViewportSize({ width: 720, height: 700 });
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await expect(page.locator('.reader-sheet')).toBeVisible();

      await assertNoHorizontalOverflow(page);

      const margin = page.locator('.reader-margin');
      if (!(await margin.isVisible().catch(() => false))) {
        const drawerToggle = page
          .getByRole('button', { name: /折痕|批注|边注|Marginalia/i })
          .first();
        await expect(drawerToggle).toBeVisible();
        await drawerToggle.click();
      }
      await expect(margin.locator('.annotation-item').first()).toBeVisible();
      await assertNoHorizontalOverflow(page);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F11-B4 <=900px (720x700) Panorama exposes interactive drawers for hidden panes', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await page.setViewportSize({ width: 720, height: 700 });
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createBaseSnapshot());

      await goToTab(page, 'library');
      await page.locator('.source-main').first().click();
      await selectSubstringInReader(page, '管理员先核对编号');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

      // Switch to Panorama if in compact Session mode
      const panoramaBtn = page.getByRole('button', { name: /全景视图/ }).first();
      if (await panoramaBtn.isVisible().catch(() => false)) {
        await panoramaBtn.click();
      }

      await expect(page.locator('.panorama-screen')).toBeVisible();
      await assertNoHorizontalOverflow(page);

      const sourcePane = page.locator('.source-pane');
      if (!(await sourcePane.isVisible().catch(() => false))) {
        const evidenceToggle = page
          .getByRole('button', { name: /原文证据|证据|引用/ })
          .first();
        await expect(evidenceToggle).toBeVisible();
        await evidenceToggle.click();
      }
      await expect(sourcePane).toContainText('管理员先核对编号');
      await assertNoHorizontalOverflow(page);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F11-B5 360x640 mobile Review bottom-pinned rating dock stays visible without clipping controls', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await page.setViewportSize({ width: 360, height: 640 });
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

      await goToTab(page, 'review');
      await submitReviewAnswerHandlingConsent(page, '登记完成后。');
      await expect(page.locator('.self-assess')).toBeVisible();

      const dock = page.locator('.review-action-dock').first();
      await expect(dock).toBeVisible();
      const confirmBtn = dock.getByRole('button', { name: /确认评级并排期/ }).first();
      await expect(confirmBtn).toBeVisible();

      await assertNoHorizontalOverflow(page);
      await assertNoOverlapOrClip(page, '.review-action-dock button');

      const box = await confirmBtn.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThanOrEqual(641);
      expect(box!.x + box!.width).toBeLessThanOrEqual(361);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F11-B6 reducedMotion: reduce collapses animations and transitions to <= 1ms', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await resetBrowserState(page);
      await skipToWorkbench(page);
      await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self' }));

      await goToTab(page, 'today');
      await assertReducedMotionCompliance(page);

      await goToTab(page, 'settings');
      await assertReducedMotionCompliance(page);

      await goToTab(page, 'review');
      await assertReducedMotionCompliance(page);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});
