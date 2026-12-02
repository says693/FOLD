import { expect, test, type Download, type Page } from '@playwright/test';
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
  createDueReviewSnapshot,
  createMaliciousSnapshot,
  createRelearningSnapshot,
  type FoldExportSnapshot,
} from './helpers/fixtures';
import {
  assertNoHorizontalOverflow,
  assertNoOverlapOrClip,
  captureAuditScreenshot,
} from './helpers/layout';
import {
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

async function completeSelfReviewCard(page: Page, answerText: string, grade: 0 | 1 | 2 | 3): Promise<void> {
  await expect(page.locator('.review-screen .question-text')).toBeVisible();
  await expect(page.locator('.review-screen')).not.toContainText('参考答案');
  await page.locator('.answer-panel textarea').fill(answerText);

  const selfSubmit = page.getByRole('button', { name: /保存并自评/ });
  if (await selfSubmit.isVisible().catch(() => false)) {
    await selfSubmit.click();
  } else {
    await page.getByRole('button', { name: /改为自评/ }).click();
    await page.getByRole('button', { name: /保存并自评/ }).click();
  }

  const gradePatterns: Record<number, RegExp> = {
    0: /0 · 没想起/,
    1: /1 · 有提示才想起/,
    2: /2 · 独立想起/,
    3: /3 · 毫不费力/,
  };
  await page.getByRole('button', { name: gradePatterns[grade] }).click();
  await page.getByRole('button', { name: /确认评级并排期/ }).click();
  await expect(page.getByText(/这一页折好了/)).toBeVisible();
}

function buildMultiSubjectQuotaSnapshot(): FoldExportSnapshot {
  const relearningSnap = createRelearningSnapshot('2020-01-01');
  const dueSnap = createDueReviewSnapshot({ count: 3, dueOn: '2020-01-01', mode: 'self' });
  const nowTs = '2026-11-15T03:33:51Z';

  // Ensure unique IDs when merging relearning (1) + due review (3) + new (3)
  relearningSnap.data.sources[0].id = 'src_relearn_0';
  relearningSnap.data.sourceRevisions[0].id = 'rev_relearn_0';
  relearningSnap.data.sourceRevisions[0].source_id = 'src_relearn_0';
  relearningSnap.data.chunks[0].id = 'chk_relearn_0';
  relearningSnap.data.chunks[0].source_id = 'src_relearn_0';
  relearningSnap.data.chunks[0].revision_id = 'rev_relearn_0';
  relearningSnap.data.concepts[0].source_id = 'src_relearn_0';
  relearningSnap.data.concepts[0].chunk_id = 'chk_relearn_0';
  relearningSnap.data.cards[0].mode = 'self';
  relearningSnap.data.cardRevisions[0].evidence_chunk_id = 'chk_relearn_0';

  const newConcepts = [1, 2, 3].map((idx) => ({
    id: `con_new_${idx}`,
    name: `新学概念 ${idx}`,
    origin: 'user_selected',
    source_id: 'src_due_1',
    chunk_id: 'chk_due_1',
    scheduler: 'fold-sm2e-1' as const,
    state: 'new' as const,
    ease: 2.5,
    interval_days: 0,
    reps: 0,
    lapses: 0,
    due_on: null,
    last_reviewed_at: null,
    created_at: nowTs,
    archived_at: null,
  }));

  const newCards = [1, 2, 3].map((idx) => ({
    id: `crd_new_${idx}`,
    concept_id: `con_new_${idx}`,
    session_id: null,
    kind: 'recall',
    mode: 'self' as const,
    status: 'active' as const,
    paused_reason: null,
    current_revision_id: `crv_new_${idx}`,
    created_at: nowTs,
    updated_at: nowTs,
    archived_at: null,
  }));

  const newCardRevs = [1, 2, 3].map((idx) => ({
    id: `crv_new_${idx}`,
    card_id: `crd_new_${idx}`,
    revision_no: 1,
    question: `新学题目 ${idx}：管理员在核对编号后将条目放入哪个盒？`,
    answer: '绿色盒。',
    evidence_chunk_id: 'chk_due_1',
    evidence_excerpt: '登记完成后从蓝色盒移入绿色盒。',
    exercise_origin: 'generated' as const,
    origin_note: '多学科新卡夹具',
    created_at: nowTs,
  }));

  const mergedData: FoldExportSnapshot['data'] = {
    attempts: [],
    dailyAssignments: [],
    objections: [],
    reviews: [],
    sessions: [],
    messages: [],
    settings: dueSnap.data.settings,
    sources: [...relearningSnap.data.sources, ...dueSnap.data.sources],
    sourceRevisions: [...relearningSnap.data.sourceRevisions, ...dueSnap.data.sourceRevisions],
    chunks: [...relearningSnap.data.chunks, ...dueSnap.data.chunks],
    concepts: [...relearningSnap.data.concepts, ...dueSnap.data.concepts, ...newConcepts],
    cards: [...relearningSnap.data.cards, ...dueSnap.data.cards, ...newCards],
    cardRevisions: [...relearningSnap.data.cardRevisions, ...dueSnap.data.cardRevisions, ...newCardRevs],
  };

  return {
    ...dueSnap,
    counts: {
      attempts: 0,
      cardRevisions: mergedData.cardRevisions.length,
      cards: mergedData.cards.length,
      chunks: mergedData.chunks.length,
      concepts: mergedData.concepts.length,
      dailyAssignments: 0,
      messages: 0,
      reviews: 0,
      sessions: 0,
      sourceRevisions: mergedData.sourceRevisions.length,
      sources: mergedData.sources.length,
    },
    data: mergedData,
  };
}

test.describe('Tier 4 — Real-World Application Journeys', () => {
  test('Journey 1 — Physics Guided Learner to Full Workbench Mastery', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    // 1. Fresh boot -> Demo mode -> Physics (光的反射)
    await enterDemoMode(page);
    await page.getByRole('button', { name: /物理 · 光的反射/ }).click();
    await page.getByRole('button', { name: /查找资料/ }).click();
    await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
    await page.getByRole('button', { name: /同意并生成首节/ }).click();
    await expect(page.getByRole('heading', { name: /首节已准备好|继续学习/ })).toBeVisible();
    await page.getByRole('button', { name: /开始学习/ }).click();

    // 2. Study 4 stages across 3 cards with draft autosave, reload recovery, 答对了 & 想不起来
    // Card 1: draft autosave + reload recovery
    await expect(page.getByRole('heading', { name: /讲解/ })).toBeVisible();
    await page.getByRole('button', { name: /答一题/ }).click();
    const draftBox = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
    const savedDraft = '入射光线、反射光线与法线在同一平面内，反射角等于入射角。';
    await draftBox.fill(savedDraft);
    await expect(page.getByText('草稿已保存')).toBeVisible({ timeout: 3000 });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first()).toHaveValue(savedDraft);
    await page.getByRole('button', { name: /看答案/ }).click();
    await page.getByRole('button', { name: /我答对了/ }).click();

    // Card 2: 想不起来 -> 下次再练
    await expect(page.getByRole('heading', { name: /讲解/ })).toBeVisible();
    await page.getByRole('button', { name: /答一题/ }).click();
    await page.getByRole('button', { name: /想不起来/ }).click();
    await expect(page.getByRole('button', { name: /我答对了/ })).toHaveCount(0);
    await page.getByRole('button', { name: /下次再练/ }).click();

    // Card 3: answer & 我答对了
    await expect(page.getByRole('heading', { name: /讲解/ })).toBeVisible();
    await page.getByRole('button', { name: /答一题/ }).click();
    await page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first().fill('垂直入射时入射角和反射角都为零度。');
    await page.getByRole('button', { name: /看答案/ }).click();
    await page.getByRole('button', { name: /我答对了/ }).click();

    // 3. Graduate to Workbench
    await expect(page.getByText(/本节完成/)).toBeVisible();
    await page.getByRole('button', { name: /进入完整工作台/ }).click();
    await expect(page.locator('.today-screen')).toBeVisible();

    // 4. Import personal Physics notes -> Reader UTF-16 selection -> 开分叉 -> 收成卡片 -> accept -> Review
    await goToTab(page, 'library');
    await page.getByRole('button', { name: /^导入$/ }).click();
    const importDlg = page.getByRole('dialog');
    await importDlg.getByPlaceholder('输入材料标题').fill('个人物理光学补充笔记');
    await importDlg
      .getByPlaceholder(/把原文粘贴在这里/)
      .fill('# 镜面反射笔记\n\n🔬实验记录：当光线斜射到平滑镜面时，反射角等于入射角，且光路可逆。');
    await importDlg.getByRole('button', { name: /放上书架/ }).click();

    await expect(page.locator('.reader-screen')).toBeVisible();
    await selectExactTextInReader(page, '反射角等于入射角');
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

    await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();
    const starterPrompt = page.getByRole('button', { name: /这段原文在说什么/ });
    if ((await starterPrompt.count()) > 0 && (await starterPrompt.first().isVisible())) {
      await starterPrompt.first().click();
      await expect(page.locator('.session-thread')).toContainText(/反射/);
    }

    const extractBtn = page.getByRole('button', { name: /收成卡片|生成草稿/ }).first();
    if (await extractBtn.isEnabled()) {
      await extractBtn.click();
      await expect(page.locator('.card-detail-screen')).toBeVisible();
      await page.getByRole('button', { name: /收下并加入队列/ }).click();
      await expect(page.locator('.card-detail-screen')).toContainText(/启用/);
    } else {
      // Fallback: author adapted card directly from Reader selection if Demo session draft disabled
      await goToTab(page, 'library');
      await page.locator('.source-main', { hasText: '个人物理光学补充笔记' }).click();
      await selectExactTextInReader(page, '反射角等于入射角');
      await page.locator('[data-selection-toolbar]').getByRole('button', { name: /从选区建卡/ }).click();
      const cardModal = page.getByRole('dialog');
      await cardModal.getByPlaceholder(/回忆题/).fill('平滑镜面反射时两个角的关系是什么？');
      await cardModal.getByPlaceholder(/标准答案/).fill('反射角等于入射角。');
      await cardModal.getByRole('button', { name: /保存草稿/ }).click();
      await page.getByRole('button', { name: /收下并加入队列/ }).click();
    }

    // Complete Review on the newly accepted card
    await goToTab(page, 'review');
    await completeSelfReviewCard(page, '反射角等于入射角。', 2);

    // 5. Verify Today 7-day chart & due counts
    await goToTab(page, 'today');
    await expect(page.locator('.week-panel')).toBeVisible();
    await expect(page.locator('.week-total')).not.toHaveText('0次');

    // 6. Export Anki TSV (6 columns) & JSON snapshot (counts + 0 secrets)
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [tsvDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 TSV/ }).click(),
    ]);
    const tsvText = await readDownloadText(tsvDl);
    expect(tsvText).toContain('#separator:tab');
    expect(tsvText).toContain('#html:true');
    const tsvRows = tsvText.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
    expect(tsvRows.length).toBeGreaterThanOrEqual(4);
    for (const row of tsvRows) {
      expect(row.split('\t')).toHaveLength(6);
    }

    const [jsonDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const jsonRaw = await readDownloadText(jsonDl);
    expect(jsonRaw).not.toMatch(/sk-[A-Za-z0-9]{10,}/);
    const snapshot = JSON.parse(jsonRaw) as FoldExportSnapshot;
    expect(snapshot.format).toBe('fold-export/1');
    expect(snapshot.counts.cards).toBe(snapshot.data.cards.length);
    expect(snapshot.counts.sources).toBe(snapshot.data.sources.length);
    expect(snapshot.counts.reviews).toBeGreaterThanOrEqual(1);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('Journey 2 — Multi-Revision Textbook Workflow & Safe Archival', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);
    await skipToWorkbench(page);

    // 1. Import Lecture R1
    await goToTab(page, 'library');
    await page.getByRole('button', { name: /^导入$/ }).click();
    const modal1 = page.getByRole('dialog');
    await modal1.getByPlaceholder('输入材料标题').fill('青石镇档案室讲义');
    await modal1.getByPlaceholder(/初稿/).fill('R1 初版');
    await modal1
      .getByPlaceholder(/把原文粘贴在这里/)
      .fill('# 青石镇档案室\n\n管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。');
    await modal1.getByRole('button', { name: /放上书架/ }).click();

    await expect(page.locator('.reader-screen')).toBeVisible();

    // 2. Create source_exact / adapted card & session fork on R1
    const r1Sentence = '登记完成后从蓝色盒移入绿色盒。';
    await selectExactTextInReader(page, r1Sentence);
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /从选区建卡/ }).click();
    const cardModal = page.getByRole('dialog');
    await cardModal.getByPlaceholder(/回忆题/).fill(r1Sentence);
    await cardModal.getByPlaceholder(/标准答案/).fill('登记完成后移入绿色盒。');
    await cardModal.getByRole('button', { name: /保存草稿/ }).click();
    await page.getByRole('button', { name: /收下并加入队列/ }).click();

    // Also create a session fork on R1
    await goToTab(page, 'library');
    await page.locator('.source-main', { hasText: '青石镇档案室讲义' }).click();
    await selectExactTextInReader(page, r1Sentence);
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();
    await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();

    // 3. Import R2 & R3 revisions
    await goToTab(page, 'library');
    await page.getByRole('button', { name: /导入新修订/ }).first().click();
    const modal2 = page.getByRole('dialog');
    await modal2.getByPlaceholder(/修订/).fill('R2 修订');
    await modal2.getByPlaceholder(/把原文粘贴在这里/).fill('# 青石镇档案室（R2）\n\n改为双人核对后再登记。');
    await modal2.getByRole('button', { name: /保存新修订/ }).click();

    await goToTab(page, 'library');
    await page.getByRole('button', { name: /导入新修订/ }).first().click();
    const modal3 = page.getByRole('dialog');
    await modal3.getByPlaceholder(/修订/).fill('R3 最新');
    await modal3.getByPlaceholder(/把原文粘贴在这里/).fill('# 青石镇档案室（R3）\n\n第三版取消蓝色盒，直接电子归档。');
    await modal3.getByRole('button', { name: /保存新修订/ }).click();

    // Reader opens R3 by default
    await expect(page.locator('.reader-toolbar-meta')).toContainText('R3');
    await expect(page.locator('.reader-sheet')).toContainText('电子归档');

    // 4. Locate Evidence from R1 card -> Reader switches back to R1 and highlights R1 text
    await goToTab(page, 'cards');
    await page.locator('.card-row-main').first().click();
    await page.getByRole('button', { name: /定位原文/ }).click();
    await expect(page.locator('.reader-toolbar-meta')).toContainText('R1');
    await expect(page.locator('[data-marked="true"]')).toContainText(r1Sentence);

    // Complete 1 review so historical review exists before archival
    await goToTab(page, 'review');
    await completeSelfReviewCard(page, '登记完成后移入绿色盒。', 2);

    // 5. Soft-delete source -> confirm active card paused & history preserved
    await goToTab(page, 'library');
    await page.getByRole('button', { name: /从书架移除/ }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: /移除|确认/ }).click();
    await expect(page.locator('.source-row')).toHaveCount(0);

    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /^暂停$/ }).click();
    await expect(page.locator('.card-row')).toHaveCount(1);

    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*1/);

    // 6. JSON backup -> reset -> JSON restore
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const backup = JSON.parse(await readDownloadText(dl)) as FoldExportSnapshot;
    expect(backup.counts.sourceRevisions).toBe(3);
    expect(backup.counts.reviews).toBe(1);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, backup);

    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /^暂停$/ }).click();
    await expect(page.locator('.card-row')).toHaveCount(1);
    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*1/);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('Journey 3 — BYOK OpenAI-Compatible Real-Flow Simulation (Mock SSE + Consent + Error Recovery)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    await restrictOutbound(page);

    let chatCalls = 0;
    let gradeCalls = 0;
    await mockOpenAICompatible(page, (req: OpenAIMockRequest) => {
      if (req.isModelsRequest) {
        return {
          kind: 'json',
          body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] },
        };
      }
      const bodyStr = JSON.stringify(req.jsonBody ?? {});
      if (bodyStr.includes('连接测试')) {
        return { kind: 'json', content: 'OK' };
      }
      if (bodyStr.includes('verdict') || bodyStr.includes('批改') || bodyStr.includes('评分') || bodyStr.includes('first_answer')) {
        gradeCalls += 1;
        if (gradeCalls === 1) {
          return { kind: 'error', status: 500, message: 'Upstream 500 Internal Error' };
        }
        return {
          kind: 'json',
          content: JSON.stringify({
            verdict: 'partial',
            suggested_grade: 2,
            hits: ['说明了蓝色盒与绿色盒'],
            observed_errors: [],
            missing_points: ['可补充每日上限'],
            evidence_excerpts: ['登记完成后从蓝色盒移入绿色盒。'],
            note: '核对无误。',
          }),
        };
      }

      chatCalls += 1;
      if (chatCalls === 1) {
        return {
          kind: 'sse',
          chunks: ['流式解析：', '条目必须先核对编号并完成登记，', '然后才能移入绿色盒。'],
        };
      }
      return {
        kind: 'sse',
        delayMs: 3500,
        chunks: ['这段会被 AbortController 中止。'],
      };
    });

    await resetBrowserState(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'ai' }));

    // 1. Configure DeepSeek endpoint & verify DeepSeekGuide
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^模型$/ }).click();
    await page.getByRole('button', { name: /获取 DeepSeek API Key/ }).click();
    const guideDialog = page.getByRole('dialog');
    await expect(guideDialog).toBeVisible();
    await guideDialog.getByRole('button', { name: /下一步/ }).click();
    await guideDialog.getByRole('button', { name: /下一步/ }).click();
    await guideDialog.getByRole('button', { name: /前往模型设置|查看设置预览|返回/ }).click();

    await page.locator('#model-api-key').fill('sk-journey3-byok-key');
    await page.getByRole('button', { name: /保存并测试/ }).click();
    await expect(
      page.getByRole('tabpanel', { name: '模型' }).getByText('连接成功：OK', { exact: true }),
    ).toBeVisible();
    const toastCloseButtons = page.locator('.toast-stack .toast-close');
    while (await toastCloseButtons.count()) {
      await toastCloseButtons.first().click();
    }

    // 2. Reader -> Fork -> Session prompt #1 (CloudConsent + SSE)
    await goToTab(page, 'library');
    await page.locator('.source-main').first().click();
    await selectExactTextInReader(page, '登记完成后从蓝色盒移入绿色盒。');
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();

    const composer = page.locator('.composer textarea, .session-composer textarea').first();
    await composer.fill('请逐句拆解这段规则。');
    await composer.press('Enter');
    await maybeConfirmCloudConsent(page, { endpoint: /api\.deepseek\.com/ });
    await expect(page.locator('.session-thread')).toContainText('流式解析：');

    // 3. Second send aborted via AbortController -> status failed
    await composer.fill('再给一个反例。');
    await composer.press('Enter');
    await maybeConfirmCloudConsent(page);
    const stopBtn = page.getByRole('button', { name: /停止|中止|取消生成|停止生成/i }).first();
    await expect(stopBtn).toBeVisible({ timeout: 3000 });
    await stopBtn.click();
    await expect(page.locator('.session-thread')).toContainText(/失败|已中止|已取消|failed/i);

    // 4. Review AI 500 error (ai_failed keeps firstAnswer) -> retry -> objection blocked -> 改为自评 -> grade 2
    await goToTab(page, 'review');
    const recalled = '登记完成后从蓝色盒移入绿色盒。';
    await page.locator('.answer-panel textarea').fill(recalled);
    await page.getByRole('button', { name: /提交作答/ }).click();
    await maybeConfirmCloudConsent(page);

    await expect(page.locator('.ai-error-box')).toBeVisible();
    await expect(page.locator('.answer-saved-text')).toContainText(recalled);

    await page.getByRole('button', { name: /重试批改/ }).click();
    await maybeConfirmCloudConsent(page);
    await expect(page.locator('.feedback-card')).toBeVisible();

    await page.getByRole('button', { name: /对反馈有异议|提出异议/ }).click();
    const objDialog = page.getByRole('dialog');
    await objDialog.locator('textarea').fill('我需要自己复核一次。');
    await objDialog.getByRole('button', { name: /记录异议/ }).click();
    await expect(page.getByRole('button', { name: /确认评级并排期/ })).toHaveCount(0);

    await page.getByRole('button', { name: /改为自评重评|改为自评/ }).click();
    await page.getByRole('button', { name: /2 · 独立想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    // 5. Verify Today completion & streak
    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/今日完成\s*1/);
    await expect(page.locator('.streak-number')).toContainText('01');

    guards.assertNoRuntimeErrors({
      ignorePatterns: [/Failed to load resource|status of 500/i],
    });
  });

  test('Journey 4 — Mobile (360x640) Dark ink Study, Drawer & Review Journey', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await page.setViewportSize({ width: 360, height: 640 });
    await resetBrowserState(page);

    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 1, mode: 'self', theme: 'ink' }));
    await setTheme(page, 'ink');
    expect(await getTheme(page)).toBe('ink');

    // Navigate unified TopNav & check overflow/overlap
    for (const tab of ['today', 'library', 'cards', 'settings'] as const) {
      await goToTab(page, tab);
      await assertNoHorizontalOverflow(page);
      await assertNoOverlapOrClip(page);
    }

    // Reader Marginalia drawer (<=900px) & Panorama drawer
    await goToTab(page, 'library');
    await page.locator('.source-main').first().click();
    await assertNoHorizontalOverflow(page);

    const marginDrawerBtn = page
      .getByRole('button', { name: /折痕|Marginalia|批注|边栏/i })
      .first();
    await expect(marginDrawerBtn).toBeVisible();
    await marginDrawerBtn.click();
    await expect(page.locator('.reader-margin')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    const closeBtn = page
      .locator('.reader-margin')
      .getByRole('button', { name: /关闭|收起/i })
      .first();
    if (await closeBtn.isVisible().catch(() => false)) {
      await closeBtn.click();
    }

    // Open Panorama from Reader selection -> open drawer -> capture audit screenshot
    await selectExactTextInReader(page, '登记完成后从蓝色盒移入绿色盒。');
    await page.locator('[data-selection-toolbar]').getByRole('button', { name: /开分叉/ }).click();
    const panoDrawerBtn = page
      .getByRole('button', { name: /上游|原文证据|证据|面板/i })
      .first();
    await expect(panoDrawerBtn).toBeVisible();
    await panoDrawerBtn.click();
    await assertNoHorizontalOverflow(page);
    await captureAuditScreenshot(page, 'tier4-mobile-ink-panorama');

    // Blind-recall Review at 360x640 in ink theme with bottom-pinned 0-3 rating dock
    await goToTab(page, 'review');
    await assertNoHorizontalOverflow(page);
    await page.locator('.answer-panel textarea').fill('登记完成后移入绿色盒。');
    await page.getByRole('button', { name: /保存并自评/ }).click();

    await expect(page.locator('.review-action-dock')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await assertNoOverlapOrClip(page);
    await captureAuditScreenshot(page, 'tier4-mobile-ink-review');

    await page.getByRole('button', { name: /2 · 独立想起/ }).click();
    await page.getByRole('button', { name: /确认评级并排期/ }).click();
    await expect(page.getByText(/这一页折好了/)).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('Journey 5 — Multi-Subject Quota Priority & Multi-Day (relearning + review + new) Schedule', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);

    const snapshot = buildMultiSubjectQuotaSnapshot();
    await seedViaJsonImport(page, snapshot);

    // Set custom daily quota: 2 new / 3 review
    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^学习$/ }).click();
    const newLimitGroup = page.getByRole('group', { name: '每日新卡上限' });
    await newLimitGroup.locator('input').fill('2');
    const reviewLimitGroup = page.getByRole('group', { name: '每日复习上限' });
    await reviewLimitGroup.locator('input').fill('3');
    await page.getByRole('button', { name: /保存学习设置/ }).click();

    await goToTab(page, 'today');
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*4/);
    await expect(page.locator('.seal-foot')).toContainText('已复习 0 / 3');
    await expect(page.locator('.seal-foot')).toContainText('新卡 0 / 2');

    // Serve 3 review/relearning tasks first (must NOT serve 'new' while due reviews remain within review quota)
    const servedQuestions: string[] = [];
    for (let i = 0; i < 3; i++) {
      await goToTab(page, 'review');
      await expect(page.locator('.review-top-meta')).toContainText('到期复习');
      const q = await page.locator('.question-text').innerText();
      expect(servedQuestions).not.toContain(q);
      servedQuestions.push(q);
      await completeSelfReviewCard(page, '登记完成后从蓝色盒移入绿色盒。', 2);
    }

    // After 3 due reviews, 1 due review remains (preserves due_on), and 2 new cards are served
    await goToTab(page, 'today');
    await expect(page.locator('.seal-foot')).toContainText('已复习 3 / 3');
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);

    for (let j = 0; j < 2; j++) {
      await goToTab(page, 'review');
      await expect(page.locator('.review-top-meta')).toContainText('新卡');
      const q = await page.locator('.question-text').innerText();
      expect(servedQuestions).not.toContain(q);
      servedQuestions.push(q);
      await completeSelfReviewCard(page, '绿色盒。', 2);
    }

    // Quota exhausted: 1 due concept + 1 new concept remain untouched with real due_on
    await goToTab(page, 'today');
    await expect(page.getByText(/今天的额度已经用完/)).toBeVisible();
    await expect(page.locator('.stat-strip')).toContainText(/到期复习\s*1/);

    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const exported = JSON.parse(await readDownloadText(dl)) as FoldExportSnapshot;
    expect(exported.data.reviews).toHaveLength(5);
    const untouchedDue = exported.data.concepts.filter(
      (c) => ((c as Record<string, unknown>).dueOn ?? c.due_on) === '2020-01-01',
    );
    expect(untouchedDue).toHaveLength(1);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('Journey 6 — External Fragment, XSS Red-Team & Semantic Card Evolution', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    await resetBrowserState(page);
    await skipToWorkbench(page);

    // 1. Paste unattributed External Fragment containing XSS payload
    await goToTab(page, 'library');
    await page.getByRole('button', { name: /外部片段/ }).click();
    const extDialog = page.getByRole('dialog');
    await extDialog.locator('textarea').fill(`无来源笔记片段：${CUSTOM_MATERIALS.xssPayload}`);
    await extDialog.getByRole('button', { name: /保存片段/ }).click();

    await expect(page.locator('.reader-screen')).toBeVisible();
    await expect(page.locator('.reader-screen')).toContainText(/外部片段/);
    expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();

    // 2. Also verify malicious snapshot Markdown/LLM XSS sanitization (A25)
    await seedViaJsonImport(page, createMaliciousSnapshot());
    await goToTab(page, 'library');
    await page.locator('.recent-row').first().click();
    await expect(page.locator('.session-screen, .panorama-screen')).toBeVisible();
    await expect(page.locator('.session-thread script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();

    // 3. Author manual 自评 card (未入队), verify Today unchanged, then accept
    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /手写卡片/ }).click();
    const manualModal = page.getByRole('dialog');
    await manualModal.getByPlaceholder(/登记顺序/).fill('手工验证概念');
    await manualModal.getByLabel(/题目/).or(manualModal.locator('textarea').nth(0)).fill('手工自评题：为什么不能把脚本直接注入 DOM？');
    await manualModal.getByLabel(/参考答案/).or(manualModal.locator('textarea').nth(1)).fill('因为会造成 XSS 跨站脚本执行风险。');
    await manualModal.getByRole('button', { name: /保存草稿/ }).click();

    await expect(page.locator('.card-detail-screen')).toContainText(/草稿/);
    await expect(page.locator('.card-detail-screen')).toContainText(/自评卡/);
    await expect(page.locator('.card-detail-screen')).toContainText(/未入队/);
    await page.getByRole('button', { name: /收下并加入队列/ }).click();
    await expect(page.locator('.card-detail-screen')).toContainText(/启用/);

    // 4. Perform semantic edit -> reset concept schedule
    await page.getByRole('button', { name: /编辑题目与证据/ }).click();
    const editFields = page.locator('.card-detail-scroll textarea');
    await editFields.nth(0).fill('语义改写后题目：DOMPurify 如何防止恶意 HTML 脚本注入？');
    await editFields.nth(1).fill('剥离 script 标签、内联事件处理器及 javascript: 协议链接。');
    await page.getByRole('button', { name: /保存修订/ }).click();

    await expect(page.locator('.decision-box')).toBeVisible();
    await page.getByRole('button', { name: /重置这个概念/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: /重置并恢复/ }).click();
    await expect(page.locator('.card-detail-screen')).toContainText(/启用/);

    // 5. Complete Review & export clean TSV + JSON
    await goToTab(page, 'review');
    await expect(page.locator('.review-screen')).toBeVisible();
    // Complete available review task (self or switching to self)
    await completeSelfReviewCard(page, '剥离危险标签与事件处理器。', 3);

    await goToTab(page, 'settings');
    await page.getByRole('tab', { name: /^数据$/ }).click();
    const [tsvDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 TSV/ }).click(),
    ]);
    const tsv = await readDownloadText(tsvDl);
    expect(tsv).toContain('#separator:tab');
    const rows = tsv.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const row of rows) {
      expect(row.split('\t')).toHaveLength(6);
    }

    const [jsonDl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /导出 JSON/ }).click(),
    ]);
    const exported = JSON.parse(await readDownloadText(jsonDl)) as FoldExportSnapshot;
    expect(exported.format).toBe('fold-export/1');
    expect(exported.counts.cards).toBe(exported.data.cards.length);
    expect(exported.counts.reviews).toBeGreaterThanOrEqual(1);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});
