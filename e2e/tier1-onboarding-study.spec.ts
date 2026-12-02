import { expect, test, type Page } from '@playwright/test';
import {
  attachRuntimeGuards,
  mockOpenAICompatible,
  resetBrowserState,
  restrictOutbound,
} from './helpers/env';
import {
  CUSTOM_MATERIALS,
  TOPIC_BY_ID,
  TOPICS,
  type TopicFixture,
} from './helpers/fixtures';
import { assertDialogAccessible } from './helpers/layout';
import {
  enterDemoMode,
  getTheme,
  goToTab,
  setTheme,
  skipToWorkbench,
} from './helpers/nav';

function buildValidLessonJson(topic: TopicFixture): string {
  const [n0, n1, n2] = topic.notes;
  return JSON.stringify({
    title: `${topic.scope}入门`,
    overview: `围绕${topic.scope}梳理三条可核对的核心概念与例题。`,
    items: [
      {
        explanation: `第一条核心规则说明了${topic.scope}的基本定义与判断依据。`,
        example: `结合基础情境应用「${n0.slice(0, 12)}」进行快速判断。`,
        question: `关于${topic.scope}，第一条基础结论是什么？`,
        answer: n0,
        correction: '回答时需紧扣原文中的关键条件。',
        sourceId: topic.id,
        quote: n0,
      },
      {
        explanation: `第二条规则进一步解释了${topic.scope}中的常见关系与边界条件。`,
        example: `对照第二条笔记可以验证具体变化过程。`,
        question: `在${topic.scope}中，第二条核心结论是如何表述的？`,
        answer: n1,
        correction: '注意区分不同概念之间的限定范围。',
        sourceId: topic.id,
        quote: n1,
      },
      {
        explanation: `第三条规则总结了${topic.scope}在典型情形下的直接推论。`,
        example: `代入边界情况检查是否符合第三条笔记的描述。`,
        question: `依据资料，关于${topic.scope}的第三条结论是什么？`,
        answer: n2,
        correction: '请对照资料出处逐字确认核心结论。',
        sourceId: topic.id,
        quote: n2,
      },
    ],
  });
}

async function enterTopicStepOffline(page: Page): Promise<void> {
  await resetBrowserState(page);
  await enterDemoMode(page);
  const topicHeading = page.getByRole('heading', { name: /你想学什么/ });
  if (!(await topicHeading.isVisible().catch(() => false))) {
    // Some implementations may require a second click on "先选科目与资料" if demo stayed on connect
    const bypassBtn = page.getByRole('button', { name: /先选科目与资料/ }).first();
    if ((await bypassBtn.count()) > 0 && (await bypassBtn.isVisible())) {
      await bypassBtn.click();
    }
  }
  await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
}

async function generateAndStartLesson(page: Page, topic: TopicFixture = TOPIC_BY_ID['optics-reflection']): Promise<void> {
  const lessonPayload = buildValidLessonJson(topic);
  await mockOpenAICompatible(page, (req) => {
    if (req.isModelsRequest) {
      return {
        kind: 'json',
        body: { object: 'list', data: [{ id: 'deepseek-chat', object: 'model' }] },
      };
    }
    return { kind: 'json', content: lessonPayload };
  });

  await resetBrowserState(page);

  // Use BYOK input on Onboarding Step 1 if present; otherwise enter Demo mode
  const keyInput = page.locator('#guided-api-key, input[type="password"]').first();
  if ((await keyInput.count()) > 0 && (await keyInput.isVisible())) {
    await keyInput.fill('sk-tier1-lesson-key-001');
    const connectBtn = page.getByRole('button', { name: /连接并测试|测试连接|连接/ }).first();
    await connectBtn.click();
    await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
  } else {
    await enterTopicStepOffline(page);
  }

  const chip = page.getByRole('button', { name: new RegExp(topic.scope.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();
  if ((await chip.count()) > 0 && (await chip.isVisible())) {
    await chip.click();
  } else {
    const topicInput = page.locator('#guided-topic, input[type="text"]').first();
    await topicInput.fill(topic.scope);
  }

  await page.getByRole('button', { name: /查找资料/ }).click();
  await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();

  await page.getByRole('button', { name: /同意并生成首节|同意并生成|开始生成/ }).click();
  await expect(page.getByRole('heading', { name: /首节已准备好/ })).toBeVisible();

  await page.getByRole('button', { name: /开始学习/ }).click();
  await expect(page.getByRole('heading', { name: /^讲解$/ })).toBeVisible();
}

test.describe('Tier 1 — F1: Guided Onboarding & Demo/BYOK Setup', () => {
  test('F1.1 fresh boot starts in Guided Onboarding with step track, theme toggle, and skip action', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);

    await expect(page.getByText('折页')).toBeVisible();
    await expect(page.getByRole('heading', { name: /连接 AI|打开学习/ })).toBeVisible();

    const stepList = page.getByRole('list', { name: /课程准备进度/ });
    await expect(stepList).toBeVisible();
    for (const stepLabel of ['连接', '主题', '资料', '生成']) {
      await expect(stepList.getByText(stepLabel)).toBeVisible();
    }

    await expect(
      page.getByRole('button', { name: /切换为纸色主题|切换为墨色主题|纸色|墨色/ }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /跳过，先进入工作台|进入完整工作台|完整工作台/ }).first(),
    ).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F1.2 explicit Demo/Offline mode enters topic selection with zero outbound requests', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await enterDemoMode(page);

    await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /物理 · 光的反射/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /自定义资料/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F1.3 DeepSeek 3-step API Key Guide modal navigation, links, and image checks', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);

    const guideBtn = page.getByRole('button', { name: /获取 DeepSeek API Key/ });
    await expect(guideBtn).toBeVisible();
    await guideBtn.click();

    await assertDialogAccessible(page, /获取 DeepSeek API Key/);
    const dialog = page.getByRole('dialog', { name: /获取 DeepSeek API Key/ });

    // Step 1
    await expect(dialog.getByText(/第 1 步，共 3 步/)).toBeVisible();
    await expect(dialog.getByRole('heading', { name: /打开 DeepSeek 官方入口/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /打开官方 API Keys 页面/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /打开官方文档/ })).toBeVisible();

    const step1Images = dialog.locator('img');
    const step1Count = await step1Images.count();
    expect(step1Count).toBeGreaterThan(0);
    for (let i = 0; i < step1Count; i++) {
      const ok = await step1Images.nth(i).evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      );
      expect(ok, `Step 1 guide image #${i} should load with naturalWidth > 0`).toBe(true);
    }

    // Step 2
    await dialog.getByRole('button', { name: /下一步/ }).click();
    await expect(dialog.getByText(/第 2 步，共 3 步/)).toBeVisible();
    await expect(dialog.getByRole('heading', { name: /登录并创建密钥/ })).toBeVisible();

    // Step 3
    await dialog.getByRole('button', { name: /下一步/ }).click();
    await expect(dialog.getByText(/第 3 步，共 3 步/)).toBeVisible();
    await expect(dialog.getByRole('heading', { name: /在折页配置并测试/ })).toBeVisible();

    const step3Images = dialog.locator('img');
    const step3Count = await step3Images.count();
    expect(step3Count).toBeGreaterThan(0);
    for (let i = 0; i < step3Count; i++) {
      const ok = await step3Images.nth(i).evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      );
      expect(ok, `Step 3 guide image #${i} should load with naturalWidth > 0`).toBe(true);
    }

    // Back via dot / button and close
    await dialog.getByRole('button', { name: /上一步/ }).click();
    await expect(dialog.getByText(/第 2 步，共 3 步/)).toBeVisible();
    await dialog.getByRole('tab', { name: /第 3 步/ }).click();
    await expect(dialog.getByText(/第 3 步，共 3 步/)).toBeVisible();

    await dialog.getByRole('button', { name: /返回连接 AI/ }).click();
    await expect(dialog).toBeHidden();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F1.4 BYOK API key connection test succeeds against mock OpenAI endpoint', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const mock = await mockOpenAICompatible(page, {
      kind: 'json',
      content: 'ok',
    });

    await resetBrowserState(page);

    const keyInput = page.locator('#guided-api-key, input[type="password"]').first();
    await expect(keyInput).toBeVisible();
    await expect(keyInput).toHaveAttribute('type', 'password');
    await keyInput.fill('sk-tier1-byok-secret-123');

    const connectBtn = page.getByRole('button', { name: /连接并测试/ });
    await expect(connectBtn).toBeEnabled();
    await connectBtn.click();

    await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
    expect(mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(
      mock.calls.some((c) => (c.headers.authorization ?? '').includes('sk-tier1-byok-secret-123')),
    ).toBe(true);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F1.5 skip to Workbench lands on Today and unified nav returns to Study', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    await skipToWorkbench(page);

    await expect(page.getByRole('heading', { name: /今天读哪一页/ })).toBeVisible();

    await goToTab(page, 'study');
    await expect(
      page.getByRole('heading', { name: /还没有准备好的课程|连接 AI|你想学什么|讲解|本节完成/ }),
    ).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F1.6 theme toggle paper/ink persists across reload in Onboarding', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await resetBrowserState(page);
    const initial = await getTheme(page);
    const next = initial === 'ink' ? 'paper' : 'ink';

    await setTheme(page, next);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', next);

    await setTheme(page, initial);
    await expect(page.locator('html')).toHaveAttribute('data-theme', initial);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F2: Built-in 5 Topics & Custom Material', () => {
  test('F2.1 all 5 curated topics are selectable via preset chips and resolve canonical sources', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await enterTopicStepOffline(page);

    const chipPatterns: Record<TopicFixture['id'], RegExp> = {
      'optics-reflection': /物理 · 光的反射/,
      'algebra-linear-equations': /数学 · 一元一次方程/,
      'python-control-flow': /Python · 控制流/,
      'network-http-basics': /网络 · HTTP 请求与响应/,
      'chemistry-redox': /化学 · 氧化还原/,
    };

    for (const topic of TOPICS) {
      const chip = page.getByRole('button', { name: chipPatterns[topic.id] });
      await expect(chip).toBeVisible();
      await chip.click();

      await page.getByRole('button', { name: /查找资料/ }).click();
      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
      await expect(page.locator('.guided-source-select').getByText(topic.title)).toBeVisible();
      await expect(page.locator('.guided-source-select').getByText(topic.publisher).first()).toBeVisible();

      await page.getByRole('button', { name: /返回修改主题/ }).click();
      await expect(page.getByRole('heading', { name: /你想学什么/ })).toBeVisible();
    }

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F2.2 alias keyword search matches all 5 curated topics offline', async ({ page }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await enterTopicStepOffline(page);

    const aliasQueries: { query: string; expectedId: TopicFixture['id'] }[] = [
      { query: '反射定律', expectedId: 'optics-reflection' },
      { query: '解一元一次方程', expectedId: 'algebra-linear-equations' },
      { query: 'for循环', expectedId: 'python-control-flow' },
      { query: 'http协议', expectedId: 'network-http-basics' },
      { query: '氧化还原', expectedId: 'chemistry-redox' },
    ];

    for (const item of aliasQueries) {
      const expectedTopic = TOPIC_BY_ID[item.expectedId];
      const input = page.locator('#guided-topic, input[type="text"]').first();
      await input.fill(item.query);
      await page.getByRole('button', { name: /查找资料/ }).click();

      await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
      await expect(page.locator('.guided-source-select').getByText(expectedTopic.title)).toBeVisible();

      await page.getByRole('button', { name: /返回修改主题/ }).click();
    }

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F2.3 custom material paste (40-4000 chars) displays live character counter and previews cleanly', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await enterTopicStepOffline(page);

    await page.getByRole('button', { name: /自定义资料/ }).click();
    const textarea = page.locator('#guided-custom-material, textarea').first();
    await expect(textarea).toBeVisible();
    await expect(page.getByText('0 / 4000 字')).toBeVisible();

    await textarea.fill(CUSTOM_MATERIALS.valid40Chars);
    await expect(page.getByText('40 / 4000 字')).toBeVisible();

    await textarea.fill(CUSTOM_MATERIALS.validMedium);
    const expectedLen = [...CUSTOM_MATERIALS.validMedium.trim()].length;
    await expect(page.getByText(`${expectedLen} / 4000 字`)).toBeVisible();

    await page.getByRole('button', { name: /预览自定义资料/ }).click();
    await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();
    await expect(page.locator('.guided-topic-summary').getByText('自定义资料', { exact: true })).toBeVisible();

    const details = page.locator('details').first();
    await details.locator('summary').click();
    await expect(details).toContainText('青石镇档案室管理规范');

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F2.4 Step 3 source preview <details>, per-send scope disclosure, and selection checkbox guard', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await enterTopicStepOffline(page);
    await page.getByRole('button', { name: /物理 · 光的反射/ }).click();
    await page.getByRole('button', { name: /查找资料/ }).click();

    await expect(page.getByRole('heading', { name: /确认资料与发送范围/ })).toBeVisible();

    const topic = TOPIC_BY_ID['optics-reflection'];
    const checkbox = page.getByRole('checkbox', { name: new RegExp(topic.title) }).first();
    await expect(checkbox).toBeChecked();

    // Expand <details> source preview
    const details = page.locator('details').first();
    await details.locator('summary').click();
    await expect(details).toContainText(topic.url);
    await expect(details).toContainText(topic.notes[0]);

    // Per-send scope disclosure
    await expect(
      page.getByText(/仅将上方主题和勾选的资料发送|发送上方主题和勾选的资料|浏览器演示/),
    ).toBeVisible();

    // Unchecking all disables generation
    const generateBtn = page.getByRole('button', { name: /同意并生成首节|去连接 AI 并生成|生成/ }).first();
    await expect(generateBtn).toBeEnabled();
    await checkbox.uncheck();
    await expect(generateBtn).toBeDisabled();
    await checkbox.check();
    await expect(generateBtn).toBeEnabled();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F2.5 generating 3-card lesson cleanly via mock OpenAI reaches Ready and Study', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const topic = TOPIC_BY_ID['optics-reflection'];

    await generateAndStartLesson(page, topic);

    await expect(page.getByText('1 / 3')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^讲解$/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /^例子$/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});

test.describe('Tier 1 — F3: Guided 4-Stage Study & Unification', () => {
  test('F3.1 read stage shows explanation, example, and expandable 资料出处 local notes', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const topic = TOPIC_BY_ID['optics-reflection'];

    await generateAndStartLesson(page, topic);

    await expect(page.getByRole('heading', { name: /^讲解$/ })).toBeVisible();
    await expect(page.getByText(/第一条核心规则说明/)).toBeVisible();
    await expect(page.getByRole('heading', { name: /^例子$/ })).toBeVisible();

    const sourceDetails = page.locator('details.guided-study-source, details').first();
    await expect(sourceDetails).toBeVisible();
    await sourceDetails.locator('summary').click();
    await expect(sourceDetails).toContainText('完整本地笔记');
    await expect(sourceDetails).toContainText(topic.notes[0]);

    await page.getByRole('button', { name: /答一题/ }).click();
    await expect(page.getByRole('heading', { name: /^想一想$/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F3.2 question stage draft input debounced autosave persists across reload', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);

    await generateAndStartLesson(page, TOPIC_BY_ID['optics-reflection']);
    await page.getByRole('button', { name: /答一题/ }).click();
    await expect(page.getByRole('heading', { name: /^想一想$/ })).toBeVisible();

    const draftText = '反射角等于入射角，两者都以法线为基准测量。';
    const answerBox = page.locator('#guided-answer, textarea').first();
    await answerBox.fill(draftText);

    await expect(page.getByText('草稿已保存')).toBeVisible({ timeout: 5000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    const resumeBtn = page.getByRole('button', { name: /继续学习|开始学习/ }).first();
    if ((await resumeBtn.count()) > 0 && (await resumeBtn.isVisible())) {
      await resumeBtn.click();
    }

    await expect(page.getByRole('heading', { name: /^想一想$/ })).toBeVisible();
    await expect(page.locator('#guided-answer, textarea').first()).toHaveValue(draftText);

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F3.3 compare stage supports 我答对了 (1), 我需要再练 (2), and 想不起来', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const topic = TOPIC_BY_ID['optics-reflection'];

    await generateAndStartLesson(page, topic);

    // Card 1: answer + keyboard '1' (我答对了)
    await page.getByRole('button', { name: /答一题/ }).click();
    await page.locator('#guided-answer, textarea').first().fill(topic.notes[0]);
    await page.getByRole('button', { name: /看答案/ }).click();
    await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeVisible();
    await expect(page.getByText('你的答案')).toBeVisible();
    await expect(page.getByText('参考答案')).toBeVisible();
    await expect(page.getByRole('button', { name: /我答对了/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /我需要再练/ })).toBeVisible();
    await page.keyboard.press('1');

    // Card 2: answer + click 我需要再练 (or shortcut '2')
    await expect(page.getByText('2 / 3')).toBeVisible();
    await page.getByRole('button', { name: /答一题/ }).click();
    await page.locator('#guided-answer, textarea').first().fill('需要再巩固');
    await page.getByRole('button', { name: /看答案/ }).click();
    await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeVisible();
    await page.getByRole('button', { name: /我需要再练/ }).click();

    // Card 3: 想不起来 -> hides 我答对了, shows 下次再练
    await expect(page.getByText('3 / 3')).toBeVisible();
    await page.getByRole('button', { name: /答一题/ }).click();
    await page.getByRole('button', { name: /想不起来/ }).click();
    await expect(page.getByRole('heading', { name: /^核对答案$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /我答对了/ })).toHaveCount(0);
    await page.getByRole('button', { name: /下次再练/ }).click();

    await expect(page.getByRole('heading', { name: /^本节完成$/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F3.4 done stage displays summary (本节完成, 已保存 3 题) and transition controls', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const topic = TOPIC_BY_ID['algebra-linear-equations'];

    await generateAndStartLesson(page, topic);

    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: /答一题/ }).click();
      await page.locator('#guided-answer, textarea').first().fill(topic.notes[i]);
      await page.getByRole('button', { name: /看答案/ }).click();
      await page.getByRole('button', { name: /我答对了/ }).click();
    }

    await expect(page.getByRole('heading', { name: /^本节完成$/ })).toBeVisible();
    await expect(page.getByText(/已保存 3 题/)).toBeVisible();
    await expect(page.getByRole('button', { name: /学习新主题/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /进入完整工作台/ })).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });

  test('F3.5 unification check verifies generated Source and 3 Cards exist in Workbench Library and Cards', async ({
    page,
  }) => {
    const guards = attachRuntimeGuards(page);
    const outbound = await restrictOutbound(page);
    const topic = TOPIC_BY_ID['python-control-flow'];

    await generateAndStartLesson(page, topic);

    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: /答一题/ }).click();
      await page.locator('#guided-answer, textarea').first().fill(topic.notes[i]);
      await page.getByRole('button', { name: /看答案/ }).click();
      await page.getByRole('button', { name: /我答对了/ }).click();
    }

    await expect(page.getByRole('heading', { name: /^本节完成$/ })).toBeVisible();
    await page.getByRole('button', { name: /进入完整工作台/ }).click();
    await expect(page.getByRole('heading', { name: /今天读哪一页/ })).toBeVisible();

    // Check unified Library contains the Source from Guided Study
    await goToTab(page, 'library');
    await expect(page.getByRole('heading', { name: /^书架$/ })).toBeVisible();
    await expect(page.getByText(topic.title)).toBeVisible();

    // Check unified Cards contains all 3 generated questions
    await goToTab(page, 'cards');
    await expect(page.getByRole('heading', { name: /^卡片$/ })).toBeVisible();
    await expect(page.getByText(`关于${topic.scope}，第一条基础结论是什么？`)).toBeVisible();
    await expect(page.getByText(`在${topic.scope}中，第二条核心结论是如何表述的？`)).toBeVisible();
    await expect(page.getByText(`依据资料，关于${topic.scope}的第三条结论是什么？`)).toBeVisible();

    outbound.assertZeroExternal();
    guards.assertNoRuntimeErrors();
  });
});
