import { expect, test, type Page } from '@playwright/test';
import {
  attachRuntimeGuards,
  mockOpenAICompatible,
  resetBrowserState,
  restrictOutbound,
} from './helpers/env';
import { CUSTOM_MATERIALS, TOPICS } from './helpers/fixtures';
import { enterDemoMode, goToTab, skipToWorkbench } from './helpers/nav';

const OPTICS_VALID_LESSON = {
  title: '光的反射基础',
  overview: '理解法线、入射角与反射角之间的关系。',
  items: [
    {
      explanation: '光照射到反射面后，会在入射点形成垂直于反射面的法线。',
      example: '把镜子平放桌面，竖直立起的铅笔就类似法线的方向。',
      question: '法线与反射面之间是什么位置关系？',
      answer: '法线在入射点与反射面垂直。',
      correction: '不要把法线误认为是反射光线本身，它是辅助参考线。',
      sourceId: 'optics-reflection',
      quote: TOPICS[0].notes[1],
    },
    {
      explanation: '入射角和反射角都是光线与法线之间的夹角，二者始终相等。',
      example: '当入射光线与法线成 30 度角时，反射光线与法线也成 30 度角。',
      question: '如果入射角增大到 45 度，反射角是多少度？',
      answer: '反射角也等于 45 度。',
      correction: '注意夹角是与法线的夹角，不是与镜面的夹角。',
      sourceId: 'optics-reflection',
      quote: TOPICS[0].notes[3],
    },
    {
      explanation: '当光线垂直射向反射面时，它与法线重合，夹角为零度。',
      example: '手电筒正对平面镜垂直照射，光斑会原路返回到灯口。',
      question: '光线垂直照射反射面时，反射光会沿什么方向传播？',
      answer: '沿原路返回，入射角和反射角都是零。',
      correction: '垂直入射时入射角是 0 度，而不是 90 度。',
      sourceId: 'optics-reflection',
      quote: TOPICS[0].notes[5],
    },
  ],
};

function getKeyInput(page: Page) {
  return page
    .locator('#guided-api-key')
    .or(page.getByLabel(/API Key/i))
    .or(page.getByPlaceholder(/粘贴.*API Key|粘贴.*Key/i))
    .first();
}

function getConnectSubmitButton(page: Page) {
  return page.getByRole('button', { name: /连接并测试/ }).first();
}

async function moveToTopicStep(page: Page): Promise<void> {
  const topicHeading = page.getByRole('heading', { name: /你想学什么/ });
  if (await topicHeading.isVisible().catch(() => false)) return;

  const bypassBtn = page
    .getByRole('button', { name: /先选科目与资料/ })
    .first();
  if (await bypassBtn.isVisible().catch(() => false)) {
    await bypassBtn.click();
    await expect(topicHeading).toBeVisible();
    return;
  }

  await enterDemoMode(page);
  await expect(topicHeading).toBeVisible();
}

async function startGuidedStudyLesson(page: Page): Promise<void> {
  await enterDemoMode(page);

  const studyReadHeading = page.getByRole('heading', { name: /^讲解$/ });
  const readyButton = page.getByRole('button', { name: /^(开始学习|继续学习)$/ }).first();
  if (await studyReadHeading.isVisible().catch(() => false)) return;
  if (await readyButton.isVisible().catch(() => false)) {
    await readyButton.click();
    await expect(studyReadHeading).toBeVisible();
    return;
  }

  const topicHeading = page.getByRole('heading', { name: /你想学什么/ });
  await expect(topicHeading).toBeVisible();

  await page.getByRole('button', { name: /物理 · 光的反射/ }).click();
  await page.getByRole('button', { name: /查找资料/ }).click();

  await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
  const generateBtn = page
    .getByRole('button', { name: /同意并生成首节|生成首节|开始生成/ })
    .first();
  await generateBtn.click();

  const consentDialog = page
    .getByRole('dialog')
    .filter({ hasText: /发送|端点|模型|范围/ })
    .first();
  if (await consentDialog.isVisible().catch(() => false)) {
    await consentDialog
      .getByRole('button', { name: /同意并继续|我已知晓，继续|确认发送/ })
      .first()
      .click();
  }

  await expect(readyButton).toBeVisible({ timeout: 15_000 });
  await readyButton.click();
  await expect(studyReadHeading).toBeVisible();
}

test.describe('Tier 2 — F1 Onboarding Boundaries', () => {
  test('F1-B1 empty and whitespace-only API key disables connect and sends zero outbound requests', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await expect(page.getByRole('heading', { name: /连接 AI/ })).toBeVisible();

      const keyInput = getKeyInput(page);
      await expect(keyInput).toBeVisible();
      await expect(keyInput).toHaveAttribute('type', 'password');

      const connectBtn = getConnectSubmitButton(page);
      await expect(connectBtn).toBeDisabled();

      await keyInput.fill('    ');
      await expect(connectBtn).toBeDisabled();

      await keyInput.fill('\t   \n');
      await expect(connectBtn).toBeDisabled();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F1-B2 connection error masks pasted sk- secret as [密钥已隐藏]', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const secretKey = 'sk-test-secret-key-987654321';
    const llm = await mockOpenAICompatible(page, {
      kind: 'error',
      status: 401,
      code: 'invalid_api_key',
      message: `Incorrect API key provided: ${secretKey}`,
    });

    try {
      await resetBrowserState(page);
      const keyInput = getKeyInput(page);
      await keyInput.fill(secretKey);
      await expect(keyInput).toHaveAttribute('type', 'password');

      const connectBtn = getConnectSubmitButton(page);
      await expect(connectBtn).toBeEnabled();
      await connectBtn.click();

      const alert = page.getByRole('alert').first();
      await expect(alert).toBeVisible();
      const alertText = (await alert.innerText()).trim();
      expect(alertText).not.toContain(secretKey);
      expect(alertText).toContain('[密钥已隐藏]');
      await expect(keyInput).toHaveAttribute('type', 'password');

      expect(llm.calls.length).toBeGreaterThanOrEqual(1);
      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors({
        ignorePatterns: [/Failed to load resource|status of 401/i],
      });
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F1-B3 402 balance error shows DeepSeek top-up guidance without leaking key', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);
    const secretKey = 'sk-balance-secret-402';
    const llm = await mockOpenAICompatible(page, {
      kind: 'error',
      status: 402,
      code: 'insufficient_balance',
      message: `Insufficient Balance for key ${secretKey}`,
    });

    try {
      await resetBrowserState(page);
      const keyInput = getKeyInput(page);
      await keyInput.fill(secretKey);
      await getConnectSubmitButton(page).click();

      const alert = page.getByRole('alert').first();
      await expect(alert).toBeVisible();
      await expect(alert).not.toContainText(secretKey);

      const topupBtn = page
        .getByRole('button', { name: /前往 DeepSeek 开放平台充值/ })
        .or(page.getByRole('link', { name: /前往 DeepSeek 开放平台充值/ }))
        .first();
      await expect(topupBtn).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors({
        ignorePatterns: [/Failed to load resource|status of 402/i],
      });
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F1-B4 Escape closes DeepSeekGuide modal and returns focus to connect flow', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      const guideTrigger = page.getByRole('button', { name: /获取 DeepSeek API Key/ }).first();
      await expect(guideTrigger).toBeVisible();
      await guideTrigger.click();

      const dialog = page.getByRole('dialog', { name: /获取 DeepSeek API Key/ }).first();
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('aria-modal', 'true');

      // Advance to step 2 inside guide before pressing Escape
      await dialog.getByRole('button', { name: /下一步/ }).click();
      await expect(dialog).toContainText('第 2 步，共 3 步');

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();

      // Focus should return cleanly inside the connect form (not lost to document.body)
      const focusInsideForm = await page.evaluate(() => {
        const active = document.activeElement;
        return Boolean(active && active !== document.body && active.closest('form, main'));
      });
      expect(focusInsideForm).toBe(true);

      // Reopening guide resets cleanly to step 1
      await guideTrigger.click();
      await expect(dialog).toContainText('第 1 步，共 3 步');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F1-B5 Demo mode onboarding makes zero outbound network requests', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      await expect(page.getByRole('heading', { name: /^讲解$/ })).toBeVisible();
      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F1-B6 API key input enforces 256-char cap and skipToWorkbench makes zero outbound requests', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      const keyInput = getKeyInput(page);
      const overLongKey = `sk-${'x'.repeat(280)}`;
      await keyInput.fill(overLongKey);

      const currentVal = await keyInput.inputValue();
      expect(currentVal.length).toBeLessThanOrEqual(256);

      await skipToWorkbench(page);
      await expect(page.locator('.today-screen')).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F2 Topic & Custom Material Boundaries', () => {
  test('F2-B1 unsupported topic shows 暂未找到能核对的资料 with zero outbound requests', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await moveToTopicStep(page);

      const topicInput = page.locator('#guided-topic').or(page.getByLabel(/想学的内容/)).first();
      await topicInput.fill('挪威语古诗格律');
      await page.getByRole('button', { name: /查找资料/ }).click();

      const alert = page.getByRole('alert').first();
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('暂未找到能核对的资料');

      // Must stay on topic step
      await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F2-B2 topic over 80 chars or with newlines is guarded and whitespace topic disables search', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await moveToTopicStep(page);

      const topicInput = page.locator('#guided-topic').or(page.getByLabel(/想学的内容/)).first();
      const lookupBtn = page.getByRole('button', { name: /查找资料/ }).first();

      // Empty / whitespace disables lookup
      await topicInput.fill('   ');
      await expect(lookupBtn).toBeDisabled();

      // Input maxLength=80 bounds >80 char paste or validates rejection
      const longTopic = '物理光学超长专题名称'.repeat(10); // 90 chars
      await topicInput.fill(longTopic);
      const actualLen = (await topicInput.inputValue()).length;
      if (actualLen > 80) {
        await lookupBtn.click();
        await expect(page.getByRole('alert').first()).toBeVisible();
      } else {
        expect(actualLen).toBeLessThanOrEqual(80);
      }

      // Newlines in topic input cannot bypass validation to reach LLM
      await topicInput.fill('物理\n换行测试');
      if (await lookupBtn.isEnabled()) {
        await lookupBtn.click();
        const stillOnTopic = await page.getByRole('heading', { name: /你想学什么/ }).isVisible();
        const alertVisible = await page.getByRole('alert').first().isVisible().catch(() => false);
        expect(stillOnTopic || alertVisible).toBe(true);
      }

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F2-B3 custom material rejects 39 chars (请至少粘贴 40 个字) and accepts exact 40 chars', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await moveToTopicStep(page);

      await page.getByRole('button', { name: /自定义资料/ }).click();
      const customArea = page
        .locator('#guided-custom-material')
        .or(page.getByLabel(/粘贴你想学的笔记/))
        .first();
      await expect(customArea).toBeVisible();

      // 39 chars boundary -> rejected
      expect([...CUSTOM_MATERIALS.tooShort39Chars].length).toBe(39);
      await customArea.fill(CUSTOM_MATERIALS.tooShort39Chars);
      await expect(page.getByText('39 / 4000 字')).toBeVisible();
      await page.getByRole('button', { name: /预览自定义资料/ }).click();

      const alert = page.getByRole('alert').first();
      await expect(alert).toBeVisible();
      await expect(alert).toContainText('请至少粘贴 40 个字');

      // Exact 40 chars boundary -> succeeds to Step 3
      expect([...CUSTOM_MATERIALS.valid40Chars].length).toBe(40);
      await customArea.fill(CUSTOM_MATERIALS.valid40Chars);
      await expect(page.getByText('40 / 4000 字')).toBeVisible();
      await page.getByRole('button', { name: /预览自定义资料/ }).click();

      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
      await page.getByText('预览资料').click();
      await expect(page.locator('pre')).toContainText(CUSTOM_MATERIALS.valid40Chars);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F2-B4 custom material enforces 4000-char cap on 4000 vs 4001 chars', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await moveToTopicStep(page);

      await page.getByRole('button', { name: /自定义资料/ }).click();
      const customArea = page
        .locator('#guided-custom-material')
        .or(page.getByLabel(/粘贴你想学的笔记/))
        .first();

      // 4001 chars is either clamped to 4000 by maxLength or rejected on submit
      await customArea.fill(CUSTOM_MATERIALS.tooLong4001Chars);
      const valAfter4001 = await customArea.inputValue();
      expect([...valAfter4001].length).toBeLessThanOrEqual(4000);

      // Exact 4000 chars succeeds
      await customArea.fill(CUSTOM_MATERIALS.valid4000Chars);
      await expect(page.getByText('4000 / 4000 字')).toBeVisible();
      await page.getByRole('button', { name: /预览自定义资料/ }).click();

      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F2-B5 unchecking all sources in Step 3 disables generate button', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await moveToTopicStep(page);

      await page.getByRole('button', { name: /物理 · 光的反射/ }).click();
      await page.getByRole('button', { name: /查找资料/ }).click();
      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();

      const checkboxes = page.locator('input[type="checkbox"]');
      const count = await checkboxes.count();
      expect(count).toBeGreaterThanOrEqual(1);

      const generateBtn = page
        .getByRole('button', { name: /同意并生成首节|去连接 AI 并生成|生成首节/ })
        .first();
      await expect(generateBtn).toBeEnabled();

      for (let i = 0; i < count; i++) {
        await checkboxes.nth(i).uncheck();
      }
      await expect(generateBtn).toBeDisabled();

      // Re-checking restores enabled state
      await checkboxes.first().check();
      await expect(generateBtn).toBeEnabled();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F2-B6 invalid or invented-quote LLM JSON leaves zero half-lesson in DB', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    let callNum = 0;
    const llm = await mockOpenAICompatible(page, (req) => {
      if (req.isModelsRequest) {
        return {
          kind: 'json',
          status: 200,
          body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] },
        };
      }
      callNum += 1;
      if (callNum === 1) {
        // Invalid JSON response
        return { kind: 'json', status: 200, content: '{not-valid-json' };
      }
      // Valid JSON structure but invented quote absent from source material
      const invented = structuredClone(OPTICS_VALID_LESSON);
      invented.items[0].quote = '这是一句原资料里根本不存在的伪造引文。';
      return { kind: 'json', status: 200, content: JSON.stringify(invented) };
    });

    try {
      await resetBrowserState(page);
      const keyInput = getKeyInput(page);
      await keyInput.fill('sk-mock-valid-key-1234');
      await getConnectSubmitButton(page).click();

      await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
      await page.getByRole('button', { name: /物理 · 光的反射/ }).click();
      await page.getByRole('button', { name: /查找资料/ }).click();
      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();

      // Attempt 1: malformed JSON -> returns to sources with retry button & error
      await page.getByRole('button', { name: /同意并生成首节/ }).click();
      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
      await expect(page.getByRole('alert').first()).toBeVisible();
      await expect(page.getByRole('button', { name: /同意并重新生成/ })).toBeVisible();

      // Attempt 2: invented quote -> rejected cleanly without writing half-lesson
      await page.getByRole('button', { name: /同意并重新生成/ }).click();
      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
      await expect(page.getByRole('alert').first()).toBeVisible();

      // Verify zero half-lesson leaked into unified Workbench DB
      await skipToWorkbench(page);
      await goToTab(page, 'library');
      await expect(page.getByText(/书架还是空的/)).toBeVisible();

      await goToTab(page, 'cards');
      await expect(page.getByText(/还没有卡片/)).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await llm.dispose();
      await tracker.dispose();
      guards.detach();
    }
  });
});

test.describe('Tier 2 — F3 Guided Study Boundaries', () => {
  test('F3-B1 empty and whitespace answer disables 看答案 and Ctrl+Enter does not submit', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      await page.getByRole('button', { name: /答一题/ }).click();
      await expect(page.getByRole('heading', { name: /^想一想$/ })).toBeVisible();

      const answerInput = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
      const checkBtn = page.getByRole('button', { name: /看答案/ }).first();
      await expect(checkBtn).toBeDisabled();

      await answerInput.fill('   \n\t  ');
      await expect(checkBtn).toBeDisabled();

      await answerInput.press('Control+Enter');
      // Still on question stage; reference answer is NOT shown
      await expect(page.getByRole('heading', { name: /^想一想$/ })).toBeVisible();
      await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeHidden();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F3-B2 想不起来 submits null answer and hides 我答对了 in compare stage', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      await page.getByRole('button', { name: /答一题/ }).click();
      await expect(page.getByRole('heading', { name: /^想一想$/ })).toBeVisible();

      await page.getByRole('button', { name: /想不起来/ }).click();
      await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeVisible();

      // Compare shows 想不起来 under 你的答案 and restricts actions to 下次再练
      await expect(page.locator('.guided-compare')).toContainText('想不起来');
      await expect(page.getByRole('button', { name: /我答对了/ })).toHaveCount(0);
      const nextPracticeBtn = page.getByRole('button', { name: /下次再练/ });
      await expect(nextPracticeBtn).toBeVisible();

      // Pressing shortcut '1' must NOT advance when answer === null
      await page.keyboard.press('1');
      await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeVisible();

      // Clicking 下次再练 advances to item 2
      await nextPracticeBtn.click();
      await expect(page.locator('.guided-count')).toContainText('2 / 3');

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F3-B3 ANSWER_LIMIT = 2500 caps long answer in #guided-answer', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      await page.getByRole('button', { name: /答一题/ }).click();
      const answerInput = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
      await expect(answerInput).toHaveAttribute('maxlength', '2500');

      const overLimit = '法线垂直于反射面。'.repeat(300); // 2700 chars
      await answerInput.fill(overLimit);
      const actualValue = await answerInput.inputValue();
      expect([...actualValue].length).toBeLessThanOrEqual(2500);
      expect([...actualValue].length).toBe(2500);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F3-B4 page.reload() mid-draft restores saved draft without leaking reference answer', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      await page.getByRole('button', { name: /答一题/ }).click();
      const answerInput = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
      const draftText = '我的未提交草稿：法线在入射点与反射面成直角';
      await answerInput.fill(draftText);

      // Wait for 400ms debounced autosave to flush
      await expect(page.getByText('草稿已保存')).toBeVisible({ timeout: 5_000 });

      await page.reload({ waitUntil: 'domcontentloaded' });

      // App may land on Study directly or Onboarding resume -> continue to Study
      const continueBtn = page.getByRole('button', { name: /^继续学习$/ });
      if (await continueBtn.isVisible().catch(() => false)) {
        await continueBtn.click();
      }

      const restoredInput = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
      await expect(restoredInput).toBeVisible();
      await expect(restoredInput).toHaveValue(draftText);

      // Reference answer must NOT be revealed pre-submit
      await expect(page.getByRole('heading', { name: /^核对答案$/ })).toHaveCount(0);
      await expect(page.locator('.guided-compare')).toHaveCount(0);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F3-B5 mid-lesson 换个主题 requires confirmation and 继续学习当前课 preserves progress', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      await page.getByRole('button', { name: /答一题/ }).click();
      const answerInput = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
      await answerInput.fill('保留中的回答草稿');
      await expect(page.getByText('草稿已保存')).toBeVisible({ timeout: 5_000 });

      await page.getByRole('button', { name: /换个主题/ }).click();
      await expect(page.getByText('确定放弃当前课节进度并选择新主题吗？')).toBeVisible();

      const confirmSwitchBtn = page.getByRole('button', { name: /确认换个主题/ });
      const keepGoingBtn = page.getByRole('button', { name: /继续学习当前课/ });
      await expect(confirmSwitchBtn).toBeVisible();
      await expect(keepGoingBtn).toBeVisible();

      // Cancel switch -> draft & stage preserved
      await keepGoingBtn.click();
      await expect(confirmSwitchBtn).toBeHidden();
      await expect(answerInput).toHaveValue('保留中的回答草稿');

      // Confirm switch -> resets and returns to onboarding
      await page.getByRole('button', { name: /换个主题/ }).click();
      await confirmSwitchBtn.click();
      await expect(page.getByRole('heading', { name: /连接 AI|你想学什么/ })).toBeVisible();

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });

  test('F3-B6 completing all 3 cards reaches done stage and unifies cards in Workbench', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const tracker = await restrictOutbound(page);

    try {
      await resetBrowserState(page);
      await startGuidedStudyLesson(page);

      for (let i = 1; i <= 3; i++) {
        await expect(page.getByRole('heading', { name: /^讲解$/ })).toBeVisible();
        await page.getByRole('button', { name: /答一题/ }).click();

        const answerInput = page.locator('#guided-answer').or(page.getByLabel(/你的答案/)).first();
        await answerInput.fill(`第 ${i} 题的自主作答`);
        await page.getByRole('button', { name: /看答案/ }).click();

        await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeVisible();
        await page.getByRole('button', { name: /我答对了/ }).click();
      }

      await expect(page.getByRole('heading', { name: /^本节完成$/ })).toBeVisible();
      await expect(page.getByText('已保存 3 题')).toBeVisible();

      // Enter Workbench and verify unified persistence in Cards
      await page.getByRole('button', { name: /进入完整工作台/ }).click();
      await goToTab(page, 'cards');
      await expect(page.locator('.card-row')).toHaveCount(3);

      tracker.assertZeroExternal();
      guards.assertNoRuntimeErrors();
    } finally {
      await tracker.dispose();
      guards.detach();
    }
  });
});
