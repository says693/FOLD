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
  createDueReviewSnapshot,
  createMultiRevisionSnapshot,
  type FoldExportSnapshot,
} from './helpers/fixtures';
import {
  confirmCloudConsent,
  goToTab,
  skipToWorkbench,
} from './helpers/nav';

function createPausedBannerSnapshot(): FoldExportSnapshot {
  const snap = createBaseSnapshot();
  snap.data.cards[0] = {
    ...snap.data.cards[0],
    status: 'paused',
    paused_reason: '来源已删除，等待重新定位',
  };
  return snap;
}

function createTodayNavSnapshot(): FoldExportSnapshot {
  const snap = createBaseSnapshot();
  snap.data.sessions = [
    {
      id: 'ses_recent_1',
      parent_id: null,
      fork_message_id: null,
      fork_chunk_id: 'chk_base_a_1',
      fork_exact: '登记完成后从蓝色盒移入绿色盒。',
      concept_id: 'con_base_1',
      kind: 'root',
      intent: 'learn',
      depth: 0,
      parent_anchor: null,
      seed_name: '青石镇登记顺序讨论',
      summary: null,
      created_at: '2026-11-15T03:34:00Z',
      updated_at: '2026-11-15T03:35:00Z',
      archived_at: null,
    },
  ];
  snap.data.messages = [
    {
      id: 'msg_recent_1',
      session_id: 'ses_recent_1',
      ordinal: 0,
      role: 'user',
      content: '为什么先核对编号再移入绿色盒？',
      cites: '[]',
      meta: '{}',
      status: 'complete',
      error: null,
      created_at: '2026-11-15T03:34:10Z',
    },
    {
      id: 'msg_recent_2',
      session_id: 'ses_recent_1',
      ordinal: 1,
      role: 'assistant',
      content: '因为蓝色盒存放待登记条目，只有完成核对与登记后才能放入绿色盒。',
      cites: '[]',
      meta: '{}',
      status: 'complete',
      error: null,
      created_at: '2026-11-15T03:34:20Z',
    },
  ];
  snap.counts.sessions = 1;
  snap.counts.messages = 2;
  return snap;
}

function createUnicodeReaderSnapshot(): FoldExportSnapshot {
  const snap = createBaseSnapshot();
  const content = `# 光学实验笔记\n\n${CUSTOM_MATERIALS.unicodeEmojiUtf16}`;
  const quote = '反射角等于入射角🧪';
  const start = content.indexOf(quote);
  snap.data.sources[0].title = '光学实验 UTF-16 记录';
  snap.data.sourceRevisions[0].content = content;
  snap.data.sourceRevisions[0].content_hash = 'hash_unicode_1';
  snap.data.chunks[0] = {
    ...snap.data.chunks[0],
    heading: '光学实验笔记',
    locator: '§光学实验笔记 · 第 1 段',
    start_utf16: start,
    end_utf16: start + quote.length,
    prefix: content.slice(0, start),
    quote_exact: quote,
    suffix: content.slice(start + quote.length),
  };
  return snap;
}

async function configureMockModelInSettings(page: Page, apiKey = 'sk-tier1-workbench-001'): Promise<void> {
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

async function selectReaderText(page: Page, targetSubstring: string): Promise<void> {
  const ok = await page.evaluate((needle) => {
    const blocks = Array.from(document.querySelectorAll('.reader-block, .reader-heading, .reader-body p'));
    for (const block of blocks) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let node: Text | null = walker.nextNode() as Text | null;
      while (node) {
        const text = node.textContent ?? '';
        const idx = text.indexOf(needle);
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + needle.length);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          block.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
          return true;
        }
        node = walker.nextNode() as Text | null;
      }
    }
    return false;
  }, targetSubstring);

  expect(ok, `Expected to select "${targetSubstring}" inside Reader body`).toBe(true);
}

test.describe('Tier 1 — F4: Today Dashboard', () => {
  test('F4.1 Today renders greeting, CN date, streak, and scheduler footnote', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'today');

    await expect(page.locator('.date-line')).toContainText(/\d+月\d+日/);
    await expect(page.getByRole('heading', { name: /今天读哪一页/ })).toBeVisible();
    await expect(page.locator('.greeting-title')).toContainText(/早上好|中午好|下午好|晚上好|夜深了/);
    await expect(page.getByText('连续天数')).toBeVisible();
    await expect(page.getByText(/FOLD-SM2E-1/i)).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F4.2 Today displays Seal due/new gauge and daily quota bars (10/50)', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createDueReviewSnapshot({ count: 2 }));
    await goToTab(page, 'today');

    await expect(page.locator('.seal-number')).toHaveText('02');
    await expect(page.locator('.seal-label')).toHaveText(/今日到期|DUE TODAY/);
    await expect(page.getByText(/已复习 0 \/ 50/)).toBeVisible();
    await expect(page.getByText(/新卡 0 \/ 10/)).toBeVisible();

    await expect(page.locator('.stat-strip').getByText('到期复习', { exact: true })).toBeVisible();
    await expect(page.locator('.stat-strip').getByText('今日完成', { exact: true })).toBeVisible();
    await expect(page.locator('.stat-strip').getByText('今日新卡', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /开始复习/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F4.3 Today renders 7-day confirmed review chart (last7)', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'today');

    await expect(page.getByText('过去七天')).toBeVisible();
    await expect(page.getByText(/只统计已确认的复习/)).toBeVisible();
    await expect(page.locator('.week-col')).toHaveCount(7);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F4.4 Today surfaces paused-concept and model banners with actionable links', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createPausedBannerSnapshot());
    await goToTab(page, 'today');

    await expect(page.getByText(/个概念被暂停/)).toBeVisible();
    await page.getByRole('button', { name: /去处理/ }).click();

    await expect(page.getByRole('heading', { name: /^卡片$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /^暂停$/ })).toHaveClass(/active/);

    await goToTab(page, 'today');
    const modelBanner = page.locator('.model-banner');
    if ((await modelBanner.count()) > 0 && (await modelBanner.isVisible())) {
      await expect(modelBanner).toContainText(/模型尚未配置|配置/);
    }

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F4.5 Today recent sessions and recent sources navigate to Session and Reader', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createTodayNavSnapshot());
    await goToTab(page, 'today');

    await expect(page.getByText('最近的线索')).toBeVisible();
    await expect(page.getByText('正在读')).toBeVisible();

    await page.locator('.source-mini-row', { hasText: '青石镇档案室' }).click();
    await expect(page.locator('.reader-title')).toHaveText('青石镇档案室');

    await goToTab(page, 'today');
    await page.locator('.recent-row', { hasText: '青石镇登记顺序讨论' }).click();
    await expect(page.locator('.session-title')).toHaveText('青石镇登记顺序讨论');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F5: Library Import, Revisions, External Fragment & Soft-Delete', () => {
  test('F5.1 Library search filter narrows sources by title, note, or format', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createMultiRevisionSnapshot());
    await goToTab(page, 'library');

    await expect(page.getByText('青石镇档案室')).toBeVisible();
    await expect(page.getByText('白塔镇档案室')).toBeVisible();

    const searchInput = page.getByRole('textbox', { name: /搜索书架/ });
    await searchInput.fill('白塔');
    await expect(page.getByText('白塔镇档案室')).toBeVisible();
    await expect(page.locator('.source-row', { hasText: '青石镇档案室' })).toHaveCount(0);

    await searchInput.fill('');
    await expect(page.locator('.source-row', { hasText: '青石镇档案室' })).toBeVisible();
    await expect(page.locator('.source-row', { hasText: '白塔镇档案室' })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F5.2 Import modal text paste creates Source and R1 with zero LLM calls', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await goToTab(page, 'library');

    await page.getByRole('button', { name: /^导入$|^导入第一份材料$/ }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByLabel(/^标题$/).fill('热力学第一定律笔记');
    await dialog.getByLabel(/版本标签/).fill('初稿 v1');
    await dialog
      .getByLabel(/^正文/)
      .fill('# 热力学笔记\n\n系统内能的变化等于传入系统的热量与外界对系统所做功之和。\n\n第二段：孤立系统的总能量保持守恒。');
    await dialog.getByRole('button', { name: /放上书架/ }).click();

    await expect(page.locator('.reader-title')).toHaveText('热力学第一定律笔记');
    await expect(page.locator('.reader-toolbar').getByText('R1', { exact: true })).toBeVisible();
    await expect(page.getByText('2 个片段')).toBeVisible();

    await goToTab(page, 'library');
    await expect(page.locator('.source-row', { hasText: '热力学第一定律笔记' })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F5.3 File upload via dropzone/file input imports .md file into Library & Reader', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await goToTab(page, 'library');

    await page.getByRole('button', { name: /^导入$|^导入第一份材料$/ }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const mdPayload = {
      name: '电学基础讲义.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# 欧姆定律\n\n导体中的电流与导体两端的电压成正比，与导体的电阻成反比。\n\n单位为安培、伏特与欧姆。', 'utf8'),
    };

    const fileInput = dialog.locator('input[type="file"]').first();
    if ((await fileInput.count()) > 0) {
      await fileInput.setInputFiles(mdPayload);
    } else {
      const dropzone = dialog.locator('.dropzone').first();
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        dropzone.click(),
      ]);
      await chooser.setFiles(mdPayload);
    }

    await expect(dialog.getByLabel(/^标题$/)).toHaveValue('电学基础讲义');
    await dialog.getByRole('button', { name: /放上书架/ }).click();

    await expect(page.locator('.reader-title')).toHaveText('电学基础讲义');
    await expect(page.locator('.reader-toolbar').getByText('R1', { exact: true })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F5.4 Appending R2 and R3 revisions on existing source preserves earlier versions', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'library');

    await page.getByRole('button', { name: /导入新修订/ }).first().click();
    let dialog = page.getByRole('dialog');
    await dialog.getByLabel(/版本标签/).fill('版本 2 · 增补');
    await dialog.getByLabel(/^正文/).fill('# 青石镇档案室 R2\n\n第二版更新了归档顺序与复核人规则。');
    await dialog.getByRole('button', { name: /保存新修订/ }).click();

    await expect(page.getByRole('button', { name: /第 2 版/ })).toBeVisible();

    await goToTab(page, 'library');
    await page.getByRole('button', { name: /导入新修订/ }).first().click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel(/版本标签/).fill('版本 3 · 终版');
    await dialog.getByLabel(/^正文/).fill('# 青石镇档案室 R3\n\n第三版改为双人复核制。');
    await dialog.getByRole('button', { name: /保存新修订/ }).click();

    await page.getByRole('button', { name: /第 3 版/ }).click();
    const revDialog = page.getByRole('dialog', { name: /来源版本/ });
    await expect(revDialog.getByText('R1')).toBeVisible();
    await expect(revDialog.getByText('R2')).toBeVisible();
    await expect(revDialog.getByText('R3')).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F5.5 External fragment creation (origin external) and soft-delete pauses linked cards', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'library');

    // Create External Fragment
    await page.getByRole('button', { name: /外部片段/ }).click();
    const extDialog = page.getByRole('dialog', { name: /粘贴一个外部片段/ });
    await extDialog.locator('textarea').fill('这是一段来自课堂黑板的临时摘录，没有提供正式出版来源。');
    await extDialog.getByRole('button', { name: /保存片段/ }).click();

    await expect(page.getByText(/外部片段/).first()).toBeVisible();

    // Soft-delete 青石镇档案室
    await goToTab(page, 'library');
    const targetRow = page.locator('.source-row', { hasText: '青石镇档案室' });
    await targetRow.getByRole('button', { name: /从书架移除/ }).click();
    const deleteDialog = page.getByRole('dialog', { name: /从书架移除这份材料/ });
    await deleteDialog.getByRole('button', { name: /移除并暂停相关卡片/ }).click();

    await expect(page.locator('.source-row', { hasText: '青石镇档案室' })).toHaveCount(0);

    // Linked card should be paused with 来源已删除 reason
    await goToTab(page, 'cards');
    await page.getByRole('button', { name: /^暂停$/ }).click();
    await expect(page.getByText('条目何时从蓝色盒移入绿色盒？')).toBeVisible();
    await page.getByText('条目何时从蓝色盒移入绿色盒？').click();
    await expect(page.getByText(/来源已删除/)).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F6: Reader UTF-16 Selection, Locate & Deduplicated Marginalia', () => {
  test('F6.1 Reader opens Source and switches between R1..Rn revisions', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createMultiRevisionSnapshot());
    await goToTab(page, 'library');

    await page.locator('.source-main', { hasText: '青石镇档案室' }).click();
    await expect(page.locator('.reader-title')).toHaveText('青石镇档案室');
    await expect(page.getByText(/双人复核/)).toBeVisible();

    await page.getByRole('button', { name: /第 3 版/ }).click();
    await page.getByRole('dialog', { name: /来源版本/ }).getByText('R1').click();
    await expect(page.locator('.reader-body').getByText(/登记完成后从蓝色盒移入绿色盒/)).toBeVisible();
    await expect(page.getByText('R1').first()).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F6.2 Selecting UTF-16 emoji/CJK text in Reader displays [data-selection-toolbar]', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createUnicodeReaderSnapshot());
    await goToTab(page, 'library');

    await page.locator('.source-main', { hasText: '光学实验 UTF-16 记录' }).click();
    await expect(page.locator('.reader-body')).toBeVisible();

    await selectReaderText(page, '反射角等于入射角🧪');

    const toolbar = page.locator('[data-selection-toolbar]');
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole('button', { name: /开分叉/ })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: /从选区建卡/ })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: /复制引用/ })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: /标出/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F6.3 Creating card from selection (从选区建卡) creates self-mode adapted draft', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'library');

    await page.locator('.source-main', { hasText: '青石镇档案室' }).click();
    await selectReaderText(page, '蓝色盒存放待登记条目');

    const toolbar = page.locator('[data-selection-toolbar]');
    await toolbar.getByRole('button', { name: /从选区建卡/ }).click();

    const modal = page.getByRole('dialog', { name: /从选区直接建卡/ });
    await expect(modal).toBeVisible();
    await modal.getByLabel('概念名').fill('蓝色盒用途');
    await modal.getByLabel('题目').fill('蓝色盒里存放哪类条目？');
    await modal.getByLabel('参考答案').fill('待登记条目。');
    await modal.getByRole('button', { name: /保存草稿/ }).click();

    await expect(page.getByRole('heading', { name: /蓝色盒里存放哪类条目/ })).toBeVisible();
    await expect(page.getByText('草稿').first()).toBeVisible();
    await expect(page.getByText('自评卡')).toBeVisible();
    await expect(page.locator('.card-detail-meta').getByText('改编', { exact: true })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F6.4 Opening fork from selection (开分叉) navigates to Session/Panorama with quoted excerpt', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createBaseSnapshot());
    await goToTab(page, 'library');

    await page.locator('.source-main', { hasText: '青石镇档案室' }).click();
    await selectReaderText(page, '管理员先核对编号');

    const toolbar = page.locator('[data-selection-toolbar]');
    await toolbar.getByRole('button', { name: /开分叉/ }).click();

    await expect(page.getByText(/管理员先核对编号/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /收成卡片/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F6.5 定位原文 from CardDetail lands on pinned R1 and Marginalia list has zero duplicate rows', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createMultiRevisionSnapshot());

    await goToTab(page, 'cards');
    await page.getByText('在材料 A 的版本 1 中，条目何时从蓝色盒移入绿色盒？').click();
    await page.getByRole('button', { name: /定位原文/ }).click();

    await expect(page.locator('.reader-title')).toHaveText('青石镇档案室');
    await expect(page.getByText('R1').first()).toBeVisible();
    await expect(page.getByText('登记完成后从蓝色盒移入绿色盒。').first()).toBeVisible();

    // Verify Marginalia list is deduplicated (1 row for chk_a_r1 card annotation, not 6x)
    const annotations = page.locator('.reader-margin .annotation-item');
    await expect(annotations).toHaveCount(1);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F7: Session/Panorama Fork, SSE Streaming & Card Draft', () => {
  test('F7.1 Session intent pills switch between 初学, 复习, and 未指定', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createTodayNavSnapshot());
    await goToTab(page, 'today');

    await page.locator('.recent-row', { hasText: '青石镇登记顺序讨论' }).click();
    const pills = page.locator('.intent-pills');
    await expect(pills.getByRole('button', { name: '初学' })).toHaveClass(/active/);

    await pills.getByRole('button', { name: '复习' }).click();
    await expect(pills.getByRole('button', { name: '复习' })).toHaveClass(/active/);

    await pills.getByRole('button', { name: '未指定' }).click();
    await expect(pills.getByRole('button', { name: '未指定' })).toHaveClass(/active/);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F7.2 SSE streaming response via mock OpenAI after CloudConsent confirmation', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const mock = await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return { kind: 'json', body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] } };
      }
      return {
        kind: 'sse',
        chunks: ['登记前必须先核对编号，', '完成后再移入绿色盒。'],
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createTodayNavSnapshot());
    await configureMockModelInSettings(page);

    await goToTab(page, 'today');
    await page.locator('.recent-row', { hasText: '青石镇登记顺序讨论' }).click();

    const composerInput = page.locator('textarea').last();
    await composerInput.fill('请用一句话概括移盒条件。');
    await composerInput.press('Enter');

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|模型|范围/ }).first();
    if (await consentDialog.isVisible().catch(() => false)) {
      await confirmCloudConsent(page);
    }

    await expect(page.getByText('登记前必须先核对编号，完成后再移入绿色盒。')).toBeVisible();
    expect(mock.calls.some((c) => c.isChatRequest)).toBe(true);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F7.3 从这条回复分叉 creates nested child thread preserving parent context', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createTodayNavSnapshot());
    await goToTab(page, 'today');

    await page.locator('.recent-row', { hasText: '青石镇登记顺序讨论' }).click();

    const forkBtn = page.getByRole('button', { name: /从这条回复分叉|分叉/ }).first();
    await expect(forkBtn).toBeVisible();
    await forkBtn.click();

    await expect(page.getByText('第 2 层')).toBeVisible();
    await expect(page.getByRole('button', { name: /上游/ })).toBeVisible();

    await page.getByRole('button', { name: /上游/ }).click();
    await expect(page.locator('.session-title')).toHaveText('青石镇登记顺序讨论');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F7.4 收成卡片 extracts draft card via mock OpenAI without adding to active queue', async ({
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
          question: '登记完成后条目应该如何处理？',
          answer: '从蓝色盒移入绿色盒。',
          evidence_quote: '登记完成后从蓝色盒移入绿色盒。',
        }),
      };
    });

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createTodayNavSnapshot());
    await configureMockModelInSettings(page);

    await goToTab(page, 'today');
    await page.locator('.recent-row', { hasText: '青石镇登记顺序讨论' }).click();

    await page.getByRole('button', { name: /收成卡片/ }).first().click();

    const consentDialog = page.getByRole('dialog').filter({ hasText: /发送|模型|范围/ }).first();
    if (await consentDialog.isVisible().catch(() => false)) {
      await confirmCloudConsent(page);
    }

    await expect(page.getByRole('heading', { name: /登记完成后条目应该如何处理/ })).toBeVisible();
    await expect(page.getByText('草稿').first()).toBeVisible();
    await expect(page.locator('.card-detail-meta').getByText('新编', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /收下并加入队列/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F7.5 Panorama 3-column view handles empty parent-pane and 归档线索 archives cleanly', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);
    await seedViaJsonImport(page, createTodayNavSnapshot());
    await goToTab(page, 'today');

    await page.locator('.recent-row', { hasText: '青石镇登记顺序讨论' }).click();

    await page.getByRole('button', { name: /全景视图/ }).click();
    await expect(page.locator('.panorama-screen')).toBeVisible();
    await expect(page.locator('.source-pane')).toContainText('登记完成后从蓝色盒移入绿色盒。');

    // Empty parent-pane on root session either collapses (width <= 1px / hidden) or renders explicit root empty state
    const parentPane = page.locator('.parent-pane');
    const isCollapsedOrRootEmpty = await parentPane.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return (
        style.display === 'none' ||
        rect.width <= 4 ||
        (el.textContent ?? '').includes('起始线索')
      );
    });
    expect(isCollapsedOrRootEmpty).toBe(true);

    // Collapse back to single-pane Session and archive
    await page.getByRole('button', { name: /折叠/ }).click();
    await page.getByRole('button', { name: /归档线索/ }).click();
    await page.getByRole('dialog', { name: /归档这条线索/ }).getByRole('button', { name: /归档线索/ }).click();

    await expect(page.getByRole('heading', { name: /今天读哪一页/ })).toBeVisible();
    await goToTab(page, 'library');
    await expect(page.locator('.source-row', { hasText: '青石镇档案室' })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});
