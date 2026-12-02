# 折页 FOLD：Web-First 统一架构

当前包名 `fold-study`，版本 `0.1.0`。本文描述已落地的 Web-First 架构及 Phase B 主流学习与新手功能。

## 运行模型与分层

折页是单进程 React 19 + TypeScript + Vite 8 Web 应用，使用 Zustand 管理界面状态。开发和生产运行同一套 TypeScript 规则与浏览器仓储；引导学习、阅读制卡与正式复习共享学习数据。

| 层 | 当前文件 | 职责 |
| --- | --- | --- |
| 界面 | `src/App.tsx`、`src/screens/`、`src/components/`、`src/styles/` | 导航、阅读、卡片、回忆、设置及响应式主题 |
| 界面状态 | `src/store.ts` | Zustand 状态、导航历史、刷新与外发确认交互 |
| 应用服务 | `src/services/app-service.ts` | `appService` 统一入口、请求取消、模型配置代次与仓储编排 |
| 浏览器仓储 | `src/services/storage.ts` | `FoldRepository`、串行写入、存储降级、独立 `CredentialStore` |
| 外部适配 | `src/services/llm.ts`、`src/services/files.ts`、`src/services/seed.ts` | 模型请求与演示模拟、文件读写、显式演示数据加载 |
| 领域规则 | `src/domain/` | 数据类型、原文定位、调度、结构校验、批量解析、洞察和导出 |

领域模块包括 `types.ts`、`source.ts`、`scheduler.ts`、`cards.ts`、`batch-cards.ts`、`insights.ts`、`export.ts`、`study-catalog.ts`。内置资料统一由 `src/data/study-sources.v1.json` 提供。

## 统一存储与凭据边界

`FoldRepository` 将 `FoldDatabaseState` 保存到 IndexedDB `fold-db` 的 `snapshots` 对象仓库，记录键为 `main`。IndexedDB 不可用时依次降级到 `localStorage` 和内存；内存降级不提供跨刷新持久性。

学习状态包含来源、来源修订、原文片段、概念、卡片修订、会话、作答、每日分配、复习记录和引导课程。写入经过串行队列，读取投影与变更操作分开。

BYOK API Key 由独立 `CredentialStore` 管理，可选择 `sessionStorage` 或 `localStorage`，不进入 `FoldDatabaseState`。密钥绑定 `baseUrl`；更换端点且未提供新密钥时清除旧密钥。浏览器凭据可被同源脚本读取，不宣称系统级隔离或加密保险库。

`src/domain/export.ts` 提供 `fold-export/1` JSON 快照和 6 列 Anki TSV；导出过滤密钥，导入先验证格式、版本与引用完整性，再写入仓储。文件通过 `src/services/files.ts` 的浏览器文件 API 读取和下载。

## 引导学习与工作台共享实体

`FoldRepository.createGuidedLesson` 将引导课保存为真实工作台实体：

1. 资料写入 `SourceRecord`、`SourceRevisionRecord` 与 `ChunkRecord`；来源为 `guided_catalog` 或 `guided_custom`。
2. 三个知识点创建 `ConceptRecord` 和启用的 `CardRecord`，卡片 `kind: 'guided'`，讲解等内容保存在 `guidedMeta`。
3. 引文通过 `locateQuote` 绑定来源修订和原文片段；`ChunkRecord` 保存 `quoteExact`、`startUtf16`、`endUtf16`。
4. `GuidedLessonRecord` 记录轮次与作答 ID，`getGuidedRun()` 投影 `read → question → compare → done`。`question` 阶段不暴露参考答案与纠错内容。
5. 自评确认写入统一 `ReviewRecord`，通过 `fold-sm2e-1` 更新概念 `dueOn`，到期后进入工作台复习队列。

## Phase B：主流学习与新手功能

### 免密钥引导

`OnboardingScreen` 位于 `src/screens/Onboarding.tsx`，提供 10 秒快速上手入口：三步价值说明、**「使用演示模式体验（免 API Key）」**、连接模型，以及跳过进入工作台。快速上手指进入体验，完整课程仍由用户逐步完成。

用户可选择 5 个内置专题，或粘贴、上传 `.txt` / `.md` 自定义资料。界面提供「英语高频词组」「计算机网络考点」「经济学基础概念」3 个入门模板。

`src/services/llm.ts` 的 `simulateGuidedLesson` 在演示模式下离线提取原文中的定义、条件和结论，生成三个回忆点；证据引文保留原文逐字内容，保存时使用准确 UTF-16 偏移锚定。演示不发送模型请求，生成内容标注为模拟。

### 多格式批量导入与草稿处理

`BatchCardImportModal` 位于 `src/components/BatchCardImportModal.tsx`。它先规范化术语分隔文本、竖线分隔文本及 Markdown 问答列表，再调用 `src/domain/batch-cards.ts` 的 `parseBatchCards`。

支持 `Q:` / `A:` 和 `问:` / `答:` 问答块、`术语：定义`、`问题 | 答案`、Anki TSV `问题\t答案`（实际制表符）、`##` / `###` 标题配正文与 `- 问题：答案` 列表。输入实时检测格式、显示卡片预览和跳过原因；可选直接启用加入队列，或保存为草稿。

`appService.batchCreateCards` 委派给仓储批量写入，默认使用自评卡，导入本身无需模型。无原文绑定的批量卡片不附加虚构证据。`src/screens/Cards.tsx` 支持概念、题目、答案搜索；**「一键收下草稿」** 经 `batchAcceptDrafts` 批量启用草稿。

### 阅读页离线提取

`src/screens/Reader.tsx` 的 **「一键拆为草稿卡」** 调用 `appService.extractDraftCardsFromSource`，再由 `FoldRepository.extractDraftCardsFromSource` 处理指定来源修订。

`src/domain/batch-cards.ts` 的 `extractCardsFromMarkdownSource` 优先提取定义句，缺少定义时使用段落句子；每次最多提取 12 张，跳过已存在的重复问题。新卡为自评草稿，题目属于 `adapted`；答案和证据来自原文，`quoteExact` 等于原文 UTF-16 范围切片，并保留修订、上下文与位置。收下草稿后才进入正式复习。

### 自由刷题 / Cram 的只读隔离

`PracticeScreen` 位于 `src/screens/Practice.tsx`，通过 `appService.listPracticeCards` 获取启用卡。仓储使用只读投影，可按全部、薄弱题或来源筛选，并支持乱序。

- **A13 盲测**：参考答案在用户主动显示前不渲染到页面；用户可先填写本轮回忆要点。
- **A36 隔离**：「已掌握」「再练一遍」、本轮计数与重排队列仅保存在组件状态中，不创建正式作答或复习记录，不调用复习确认。
- 自由刷题不修改 `dueOn`、`completedToday`、复习历史或每日额度。正式 `fold-sm2e-1` 调度只由复习确认推进。

### 学习洞察与新手指引

`src/domain/insights.ts` 的 `computeLearningInsights` 计算纯数据投影，`appService.learningInsights` 经仓储读取；`src/components/InsightsCard.tsx` 展示四档分布、逾期徽标、七日到期预测及自由刷题入口。

掌握度按有启用或暂停卡片的概念统计，四档依次判定：

| 档位 | 规则 |
| --- | --- |
| 薄弱 | `state === 'relearning'` 或 `lapses >= 2` |
| 新卡 | 其余 `state === 'new'` 概念 |
| 已掌握 | 其余 `state === 'review' && intervalDays >= 21` 概念 |
| 巩固中 | 其余概念 |

到期预测只统计启用卡对应的概念，覆盖今天及随后六天；今天包含已逾期项。`overdueCount` 仅统计 `dueOn` 早于今天的项。

`src/components/BeginnerGuideCard.tsx` 展示导入、启用卡片、开始回忆三步指引；用户可收起，状态保存为 `localStorage` 的 `fold.beginnerGuideDismissed`，达到入门进度后也会自动隐藏。

## 模型请求与学习不变量

`src/services/llm.ts` 使用浏览器 `fetch` 接入 DeepSeek、OpenAI、OpenRouter、Ollama 和自定义 OpenAI 兼容端点，统一处理 SSE、JSON 响应、结构与逐字引文校验、取消和过期响应。目标端点必须允许当前源的 CORS。

`CloudRequestPreview` 描述目标端点、模型与载荷摘要，外发调用需确认回调或显式 `ack`；`appService` 管理 `AbortController` 与配置代次。演示模拟显式开启，无真实模型请求。

正式复习在答前隐藏参考答案并冻结本次卡片修订；异议、失败与自评切换受状态门禁约束。`confirmReview` 幂等写入复习记录，`fold-sm2e-1` 保留 `0–3` 评级、默认每日 10 新 / 50 复习及 IANA 时区；`relearning` 继续遵守到期校验。

## 离线 PWA 外壳

- `public/manifest.webmanifest`：名称「折页 FOLD · 自学助手」、短名称「折页」、`start_url: '/'`、`display: 'standalone'`。
- `public/icon.svg`：Manifest 引用的应用图标。
- `src/main.tsx`：仅在 `import.meta.env.PROD`、支持 Service Worker 且 `!navigator.webdriver` 时，于页面加载后注册 `/sw.js`。
- `public/sw.js`：预缓存根页面、`index.html`、Manifest 和图标；导航联网失败时回退到缓存页面，静态资源按访问缓存并更新。

Service Worker 严格只处理同源 `GET` 请求，跳过所有 `POST` 和跨源 LLM 端点。离线使用依赖此前成功缓存的外壳与静态资源；本地数据仍由浏览器仓储提供，真实模型请求需要网络。

## 构建与测试基线

脚本以 `package.json` 为准，构建产物为 `dist/`。

| 检查 | 命令 | 当前范围 |
| --- | --- | --- |
| 单元测试 | `npm test` → `vitest run` | 11 个文件、98 项测试 |
| 类型检查 | `npm run typecheck` → `tsc --noEmit --pretty false` | `strict`、`noUnusedLocals`、`noUnusedParameters` |
| 生产构建 | `npm run build` → `tsc --noEmit && vite build` | 生成 `dist/` |
| E2E | `npm run test:e2e` → `playwright test` | Tier 1–5 共 146 项：140 项 Tier 1–4 + 6 项 Tier 5 |

E2E 运行前先构建。`playwright.config.ts` 使用 `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` 服务生产 `dist/`，默认使用 Chrome，可通过 `PW_CHANNEL` 指定通道。

Tier 1–4 覆盖核心流程、边界、跨功能与完整旅程；`e2e/tier5-mainstream-beginner.spec.ts` 的六项覆盖免密钥课程、批量导入与搜索、阅读拆卡与草稿启用、洞察与指引收起、自由刷题只读隔离，以及 Manifest 和手机/桌面布局。自动化环境不注册 Service Worker，Manifest 检查不代表离线缓存生命周期验收。
