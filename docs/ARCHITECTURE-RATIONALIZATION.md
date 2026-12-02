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

## Wave 1–9：复习、整理、拆分与质量工具

### Wave 1：挖空、标签与学习包

`src/domain/cloze.ts` 解析 `{{...}}` 通用挖空和 `{{c1::答案::提示}}` 编号挖空，输出文本与挖空片段；`src/components/ClozeText.tsx` 根据揭示状态渲染遮罩或答案。`TagCount` 定义位于 `src/domain/types.ts`；`FoldRepository.listTags`、`updateCardTags` 和 `bulkUpdateCards` 提供标签计数、单卡标签更新及批量卡片操作，并由 `appService` 暴露给界面。

`src/data/starter-packs.ts` 定义 6 组精选学习包。`src/domain/study-pack.ts` 使用 `fold-pack/1` 格式序列化与验证学习包数据；`src/components/StudyPackModal.tsx` 提供精选包导入、`.foldpack.json` 文件或 JSON 文本导入，以及导出入口。导入可保存为草稿或直接启用。

### Wave 2：错题、计划、洞察与专注工具

`src/domain/mistakes.ts` 从作答记录构建错题条目并生成 Markdown；`src/screens/Mistakes.tsx` 提供按原因、标签筛选和下载导出。`src/domain/study-plan.ts` 计算考试日期对应的每日新卡与复习建议，`src/components/ExamGoalCard.tsx` 展示倒计时、建议量并可应用每日配额。

`src/domain/insights.ts` 构建 84 天复习记录热力图，`src/components/InsightsCard.tsx` 渲染热力图及掌握度和到期预测。`src/lib/speech.ts` 使用浏览器 `speechSynthesis` 生成语音，`src/components/SpeakButton.tsx` 提供开始、停止和语速切换；挖空题在答案未揭示时把题目转换为遮罩文本后再朗读。该功能依赖浏览器提供的 Web Speech API 和本地语音，不发起模型请求。`src/components/FocusTimerPill.tsx` 提供 15/25 分钟专注和 5 分钟短休预设，将完成的专注分钟数按本地日期写入 `localStorage`。

### Wave 3：文本整理、阅读器与命令面板

`src/domain/text-cleaner.ts` 将 HTML 转换为 Markdown，并清理页面噪声、引用标记及断行；`src/components/ImportModal.tsx` 和 `src/screens/Onboarding.tsx` 在导入流程调用清理逻辑。`src/domain/reader-toc.ts` 提取阅读目录，并持久化来源阅读进度和 14/16/18 px 字号；`src/screens/Reader.tsx` 提供目录跳转、进度恢复与字号控件。`src/domain/study-digest.ts` 将学习活动整理为 Markdown 周报。

`src/App.tsx` 绑定全局 `Ctrl/⌘ + K`，`src/components/CommandPalette.tsx` 构建命令、来源和卡片搜索项，`src/domain/command-search.ts` 执行查询过滤。复习视图下卡片搜索项为空，以避免通过命令面板提前暴露题目内容。自由刷题在答案揭示后支持触屏滑动切卡；本轮未掌握卡片按 ID 去重后可单独重刷。

### Wave 4：四选一速测与重复卡片归档

`src/domain/quiz.ts` 提供从卡片答案生成选择项及构造四选一题目的纯领域函数，优先从同源或共享标签的卡片选择干扰项。`src/screens/Practice.tsx` 默认以主动回忆模式启动，支持切换「四选一速测」、使用 `1–4` 快捷键作答、统计本轮正确率并将错选卡纳入未掌握重刷队列；当可用词库不同答案不足 4 项时自动回退为主动回忆模式。选定选项前不向 DOM 暴露对错标记、参考答案或答案朗读按钮（A13），且所有模式与计数状态仅存内存（A36）。

`src/domain/dedup.ts` 按规范化题目和相似度构造重复卡片组；`src/components/DedupCardsModal.tsx` 展示分组、推荐保留项并允许手动更换，`src/screens/Cards.tsx` 提供查重入口。确认后通过 `bulkUpdateCards` 将冗余卡片归档；归档保留历史修订、排期和复习记录，仅将卡片移出活动队列。卡片库和自由刷题界面也补充了新手空状态操作指引。

### Wave 5：代码拆分、安全加固与对比/里程碑能力

`src/App.tsx` 将全部 13 个页面与命令面板/快捷键弹窗改为 `React.lazy` 按需加载，并由 `src/components/ChunkErrorBoundary.tsx` 捕获离线未缓存模块加载异常，提供本地数据无损提示与重试/刷新恢复；`Cards.tsx`、`Library.tsx`、`Onboarding.tsx` 与 `Practice.tsx` 按需挂载重型弹窗，配合 `vite.config.ts` 的跨平台 `manualChunks` 将主入口由 `464.15 kB` 压降至 `186.95 kB`（gzip `61.13 kB`）。

针对 Waves 1–4 完成对抗审计并修复全部 9 项确认问题：`cloze.ts` / `ClozeText.tsx` 过滤含答案提示且对未闭合 `{{` 执行安全遮罩；`text-cleaner.ts` 限定 500,000 字符并将标签与引用清洗改为线性扫描；`study-pack.ts` 限定单包 500 张卡片并在 `storage.ts` 改为 Map O(N) 导入；`CommandPalette.tsx` 在 `review`、`practice`、`study` 视图均屏蔽卡片搜索结果；`Practice.tsx`、`Cards.tsx`、`DedupCardsModal.tsx` 增加异步请求序号防过期覆盖；`App.tsx`、`CommandPalette.tsx`、`QuestionPaper.tsx` 与 `Practice.tsx` 补齐 IME 组合态与弹窗热键隔离；`FocusTimerPill.tsx` 改用 `Date.now()` 截止时间消除后台节流漂移；学习包、错题本与周报导出统一接入 `redactSecretText` 密钥脱敏。

`src/domain/milestones.ts` 计算 6 项只读学习里程碑并展示在 `InsightsCard.tsx`；`src/domain/contrast.ts` 筛出高混淆风险卡片对并由懒加载的 `src/components/ContrastModal.tsx` 提供答前盲测并排对比；`Practice.tsx` 在支持 Web Speech API 的主动回忆模式下提供免手「自动跟读」，全程遵守 A13 与 A36 不变量。

### Wave 6：制卡体检、离线打印卷、留存分析与回归修复

`src/domain/card-linter.ts` 实现纯同步制卡规则检查（未闭合挖空、跨挖空提示漏答案、题干直接含答案、过长题干/答案、多问合一与裸是非答）及整库健康摘要，`src/components/CardLintHints.tsx` 在 `Cards.tsx` 手写弹窗与 `CardDetail.tsx` 编辑表单实时展示。

`src/domain/print-sheet.ts` 生成零外链纯离线 HTML5 打印页，支持「复习速查单」与「考前默写卷」双模式；所有用户输入均先经 `redactSecretText` 脱敏再做 HTML 转义，默写卷在题目页遵循 A13 遮蔽挖空与答案并将参考答案置于 `page-break-before: always` 独立附页。懒加载的 `src/components/PrintSheetModal.tsx`（`6.76 kB` chunk）接入卡片库、批量多选与错题本，通过 `Blob` URL 打开预览并在弹窗被拦截时自动回退下载。

`src/domain/retention.ts` 基于既有 `ReviewRecord`（`grade` 与 `reviewedAt`）只读计算总留存率、近 7/30 天留存、四档评分分布与 5 个本地时段效率，由 `computeLearningInsights` 投影至 `InsightsCard.tsx`（同时将概念查找优化为 Map）。本轮亦完成 Wave 5 回归审计全部 5 项修复：跨挖空提示校验整题所有答案、自动跟读遇语音失败立即暂停不误计掌握、关态范围同步、`ChunkErrorBoundary` 重试重建懒加载包装器以及懒加载弹窗期间 `Escape` 关闭与对话框遮罩占位。

### Wave 7：排期预览、专注复习、整库体检与突击预设

`src/domain/scheduler.ts` 新增 `previewScheduleGrades` 与 `formatIntervalLabel`，直接调用纯调度函数 `applyGrade` 为 `0–3` 四个评级生成精确 `IntervalPreviews`，通过 `Task.intervalPreviews` 在 `src/services/storage.ts` 三条任务投影路径输出，并仅在作答揭晓后的 `Review.tsx` / `RatingDock.tsx` 评级栏展示（遵守 A13）。

`ReviewHeader.tsx`、`Review.tsx` 与 `src/styles/base.css` 落地持久化专注模式（`localStorage` 键 `fold.reviewZenMode`），开启后在 `document.documentElement.dataset.reviewZen = '1'` 下隐藏全局顶部导航栏，并在关闭或页面卸载时清理属性；`src/domain/cram-presets.ts`（`fold.cramPresets.v1`，单机最多保留 12 套范围/模式/乱序预设，严格遵守 A36）接入 `Practice.tsx`，切换预设时同步重置并停止当前语音朗读/自动跟读。

懒加载弹窗 `src/components/DeckHealthModal.tsx`（独立 chunk `3.95 kB`，gzip `1.87 kB`）接入 `Cards.tsx`，按每批 10 张读取最近更新的最多 200 张未归档卡片当前修订，使用 `loadSeqRef` 防止过期请求覆盖界面，并支持按高风险/优化建议筛选与一键跳转原卡修改（只读不改排期）。同步修复 Wave 6 回归审计全部 3 项发现：`retention.ts` 过滤非 `0–3` 整数评分并由 `insights.ts` / `storage.ts` 传入 `state.study.timezone` 按配置 IANA 时区统计时段效率，`PrintSheetModal.tsx` 在卸载或重新打开时统一清理定时器与追踪的 `Blob` URL；主入口构建体积为 `190.15 kB`（gzip `62.36 kB`）。

### Wave 8：备份守护、双向反转制卡、顽固卡雷达与回归修复

`src/domain/backup-guard.ts`（独立 chunk `2.58 kB`，gzip `1.22 kB`）将导出与静默状态保存在浏览器本地键 `fold.backupGuard.v1`（严格遵守 A36，对低于 15 张启用卡且复习少于 30 次的新用户保持静默），在 `Today.tsx` 按需渲染「一键备份 JSON / 7 天后再提醒」横幅，并在 `DataSection.tsx` 同步记录 JSON 导出、导入与工作区重置后的最近备份日期。

`src/domain/card-flip.ts` 提供 `buildReversedCardDraft`（对含挖空题干经 `stripClozeToPlainAnswer` 自动展开并附提醒、避免概念名重复拼接 `（反向）`）与 `isDuplicateReversedCard`；`CardDetail.tsx` 接入「生成反向卡」弹窗、`flipSeqRef` 异步查重保护与实时 `CardLintHints`，支持「存为草稿」或「加入复习队列」创建（若卡片摘要未携带 `sessionId` 则安全回退 `null`）。`src/domain/leech.ts` 的 `detectLeeches` 复用 `MistakeEntry` 与 `lintCardDraft` 在 `Mistakes.tsx` 渲染只读「顽固卡雷达」，支持展开/收起、跳转原卡改写与显式「暂停减负」。同步修复 Wave 7 回归审计全部 3 项发现：`RatingDock.tsx` 优先在 `Ctrl/⌘+Enter` 前拦截可编辑控件焦点、`Review.tsx` 在结果页自动清理 `data-review-zen`、`cram-presets.ts` 在加载阶段按 `id` 与大小写不敏感名称去重再截断至 12 条；主入口构建体积为 `190.24 kB`（gzip `62.40 kB`）。

### Wave 9：离线作答核对、本轮小结、逾期追赶与回归修复

`src/domain/answer-diff.ts` 以线性扫描与 4000 字上限比较中英混排答案关键词覆盖率与原文无损分段，由 `src/components/AnswerDiffBox.tsx`（`3.79 kB` chunk）接入 `SelfAssessPanel.tsx`（仅在展开参考答案 `<details>` 内可见）与 `Practice.tsx` 主动回忆揭晓区（严格遵守 A13/A36）。`src/domain/session-summary.ts` 按 `attemptId` 幂等累计至多 200 条确认记录，由 `Review.tsx` / `ReviewStates.tsx` 投影为本轮小结，并为结果页增加带输入框/对话框焦点隔离的 `Enter`/空格切卡快捷键。`src/domain/catchup-plan.ts`（复写 `clampDailyNew` / `clampDailyReview` 有效范围与 `fold.catchupRestore.v1` 恢复快照）接入 `Today.tsx`，逾期达到 10 项时提供 3/5/7 天分摊计划与配额一键应用/恢复。

同步修复 Wave 8 回归审计全部 8 项发现（1 P1 + 7 P2）：`CardDetail.tsx` 切换 `cardId` 重置反转弹窗并校验来源卡、保留 `flipCreatedCardId` 防止入队失败重试重复建卡、`source_exact` 反转设为 `adapted` 并锁定提交期关闭；`card-flip.ts` 拒绝空/仅提示挖空并独立展开双侧挖空；`backup-guard.ts` 忽略异常未来导出及超 90 天静默期；`DataSection.tsx` 导入后读取 `appService.overview().activeCards` 记录基线；`types.ts` / `mistakes.ts` / `Mistakes.tsx` 补全并依据 `cardStatus` 禁止对已暂停或草稿卡触发无效暂停。主入口构建体积为 `190.32 kB`（gzip `62.46 kB`）。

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
| 单元测试 | `npm test` → `vitest run` | 34 个文件、361 项测试（Wave 9 落地后的基线） |
| 类型检查 | `npm run typecheck` → `tsc --noEmit --pretty false` | `strict`、`noUnusedLocals`、`noUnusedParameters` |
| 生产构建 | `npm run build` → `tsc --noEmit && vite build` | 生成 `dist/` |
| E2E | `npm run test:e2e` → `playwright test` | Phase C 提交 `7eccc26` 的完整 Tier 1–5 基线：146 项（140 项 Tier 1–4 + 6 项 Tier 5） |

E2E 运行前先构建。`playwright.config.ts` 使用 `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` 服务生产 `dist/`，默认使用 Chrome，可通过 `PW_CHANNEL` 指定通道。

Wave 1–9 迭代期间以 `typecheck`、Vitest 和 `build` 作为快速门禁；优化定版后统一执行全量 E2E 回归。上述 146 项是 Phase C（提交 `7eccc26`）记录的完整验证基线，不代表 Wave 1–9 已完成全量 E2E 回归。Tier 1–4 覆盖核心流程、边界、跨功能与完整旅程；`e2e/tier5-mainstream-beginner.spec.ts` 的六项覆盖免密钥课程、批量导入与搜索、阅读拆卡与草稿启用、洞察与指引收起、自由刷题只读隔离，以及 Manifest 和手机/桌面布局。自动化环境不注册 Service Worker，Manifest 检查不代表离线缓存生命周期验收。
