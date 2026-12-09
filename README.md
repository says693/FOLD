# 折页 FOLD

从读到记住的自学助手。纯 Web-First 应用，在浏览器中导入笔记、阅读拆卡、主动回忆与间隔复习；首次体验可直接选择演示模式，无需 API Key。

## 产品与架构

本仓库沿用 `says693/tack` 的地址与提交历史。当前产品为 **折页 FOLD**，包名 `fold-study`，版本 `0.1.0`（开发中）。React 19 + TypeScript + Vite 8 + Zustand 构成单进程 Web 应用，生产构建与开发环境使用同一套领域规则、应用服务和浏览器仓储。

- 学习数据统一保存在 IndexedDB（`fold-db`）；启动时 IndexedDB 不可用才选用 `localStorage`，两者都不可用时使用内存并提示不会保存。后端在会话内固定，写入失败会报错而不是静默切换。多个标签页通过修订号（`fold:db:rev`）与 Web Locks 协调，不会互相覆盖。
- BYOK 密钥保存在独立浏览器 `CredentialStore`，可选 `sessionStorage` 或 `localStorage`，不进入学习数据库或导出快照。同源脚本可访问浏览器凭据，不能将其视为系统密钥保险库。
- 引导学习与工作台共享来源、概念、卡片、复习记录和 `fold-sm2e-1` 调度器。

实现与数据边界见 [架构说明](docs/ARCHITECTURE-RATIONALIZATION.md)。

## 新手开始学习

`OnboardingScreen`（`src/screens/Onboarding.tsx`）提供免密钥的 10 秒上手入口。三步价值说明依次展示「选主题或上传笔记」「自动拆卡与阅读」「先回忆再看答案，SM-2 自动排期」；点击 **「使用演示模式体验（免 API Key）」** 后可在浏览器内零外发生成演示课程。10 秒指快速进入体验，不是完整课程学习时长。

- 选择 5 个内置专题：光的反射、一元一次方程、Python 控制流、HTTP 请求与响应、氧化还原反应。
- 自定义资料支持粘贴或上传 `.txt` / `.md` 文件，提供「英语高频词组」「计算机网络考点」「经济学基础概念」3 个入门模板。
- 演示课程从自定义原文离线提取定义、条件和结论；引文保留原文逐字内容，并在保存时绑定准确 UTF-16 偏移。演示反馈明确标为模拟。
- 可跳过引导进入工作台，或连接自己的模型。真实模型请求前展示资料及发送目标，课程保存后可离线阅读、回忆与自评。

## 批量导入与阅读拆卡

**批量导入卡片**：`BatchCardImportModal`（`src/components/BatchCardImportModal.tsx`）将输入规范化后交给 `src/domain/batch-cards.ts` 解析，支持：

| 格式 | 示例 |
| --- | --- |
| 问答块 | `Q: 问题` / `A: 答案`，也支持 `问:` / `答:` |
| 分隔文本 | `术语：定义`、`问题 \| 答案` |
| Anki TSV | `问题\t答案`（`\t` 表示实际制表符） |
| Markdown | `##` / `###` 标题配正文，或 `- 问题：答案` 列表项 |

输入时实时识别格式、预览卡片并列出跳过项；可直接启用加入复习队列，或先存为草稿。卡片页支持按概念、题目或答案搜索，并提供 **「一键收下草稿」** 批量启用。

**阅读页离线拆卡**：点击 **「一键拆为草稿卡」**，调用 `extractDraftCardsFromSource`，从所选来源修订提取要点，保存带 `quoteExact`、`startUtf16` / `endUtf16` 和来源修订绑定的草稿卡。无需模型请求，重复问题会跳过；草稿须收下后才进入复习队列。也可划词「从选区建卡」或「开分叉」追问。

## 复习、自由刷题与学习洞察

- **正式复习**：主动回忆前隐藏参考答案，支持自评或 AI 批改、异议处理与幂等确认。`fold-sm2e-1` 使用 `0–3` 评级（忘记 / 困难 / 正确 / 轻松），默认每日 10 个新概念、50 个到期复习；`relearning` 按到期复习处理。
- **自由刷题 / Cram**：`PracticeScreen`（`src/screens/Practice.tsx`）支持全部启用卡、薄弱题、按来源筛选与乱序。遵守 **A13 盲测**：先回忆，再主动显示答案；「已掌握」与「再练一遍」只改变本轮界面状态。遵守 **A36 只读隔离**：不修改 `dueOn`、`completedToday` 或复习历史，不消耗正式复习额度。
- **学习洞察**：`InsightsCard`（`src/components/InsightsCard.tsx`）与 `src/domain/insights.ts` 提供新卡、巩固中、已掌握、薄弱四档分布、逾期徽标和七日到期预测。`BeginnerGuideCard`（`src/components/BeginnerGuideCard.tsx`）提供可收起的新手指引，收起状态在浏览器保留。

## Wave 1–9 功能

- **Wave 1**：卡片题面支持 `{{...}}` 与 `{{c1::答案::提示}}` 挖空语法；`src/domain/cloze.ts` 解析挖空，`src/components/ClozeText.tsx` 在揭示前遮住答案。卡片标签通过 `TagCount`、`listTags`、`updateCardTags` 管理，卡片列表支持多选与 `bulkUpdateCards` 批量操作。`src/data/starter-packs.ts` 提供 6 组精选学习包；`.foldpack.json` 使用 `fold-pack/1` 格式，通过 `src/domain/study-pack.ts` 校验和序列化，并由 `src/components/StudyPackModal.tsx` 导入或导出。
- **Wave 2**：错题本由 `src/domain/mistakes.ts` 汇总，`src/screens/Mistakes.tsx` 提供筛选和 Markdown 导出。`src/domain/study-plan.ts` 与 `src/components/ExamGoalCard.tsx` 根据考试日期给出倒计时和每日配额建议。`src/domain/insights.ts` 与 `src/components/InsightsCard.tsx` 展示 84 天复习热力图。`src/lib/speech.ts` 和 `src/components/SpeakButton.tsx` 使用浏览器 Web Speech API 朗读；挖空题在答案揭示前按遮罩文本朗读。`src/components/FocusTimerPill.tsx` 提供专注与短休计时。
- **Wave 3**：`src/domain/text-cleaner.ts` 将 HTML 转为 Markdown 并清理网页噪声文本，在 `ImportModal.tsx` 和 `Onboarding.tsx` 的导入流程中使用。阅读器目录、阅读进度记忆与 14/16/18 px 字号切换由 `src/domain/reader-toc.ts` 和 `Reader.tsx` 实现。`src/domain/study-digest.ts` 生成 Markdown 学习周报。全局 `Ctrl/⌘ + K` 命令面板由 `src/domain/command-search.ts` 和 `CommandPalette.tsx` 提供；复习页不加入卡片搜索项以避免剧透。自由刷题支持揭示后滑动切卡，并可去重重刷本轮未掌握卡片。
- **Wave 4**：`src/domain/quiz.ts` 提供四选一题目构造、挖空答案提取及优先选择同源或同标签干扰项的逻辑；`src/screens/Practice.tsx` 提供「主动回忆 / 四选一速测」模式切换、`1–4` 快捷键作答、实时正确率与错题回流重练（不同答案不足 4 项时自动回退为主动回忆），严格遵守 A13 答前盲测与 A36 只读隔离。`src/domain/dedup.ts`、`src/components/DedupCardsModal.tsx` 和 `src/screens/Cards.tsx` 实现重复卡片识别与清理；清理通过归档保留卡片历史记录，并允许调整每组保留项。卡片库与自由刷题页面也提供新手空状态引导。
- **Wave 5**：`src/App.tsx` 与卡片/书架/引导页将 13 个页面与 6 个弹窗改为 `React.lazy` 按需加载并加入 `src/components/ChunkErrorBoundary.tsx` 离线断网恢复边界，主入口构建体积由 `464.15 kB`（gzip `140.71 kB`）降至 `186.95 kB`（gzip `61.13 kB`）；完成 Waves 1–4 对抗审计全部 9 项加固（挖空同词提示过滤与未闭合 `{{` 遮罩兜底、`text-cleaner.ts` 50 万字上限与线性扫描、学习包 500 卡上限与 O(N) 导入索引、命令面板在自由刷题与引导课屏蔽卡片防剧透、异步加载竞态/IME/弹窗热键保护、计时器墙上时钟校准与分享导出密钥脱敏）；新增学习里程碑（`src/domain/milestones.ts`、`InsightsCard`）、易混卡片并排对比练习（`src/domain/contrast.ts`、`src/components/ContrastModal.tsx`）与自由刷题免手「自动跟读」（严格遵守 A13/A36）。
- **Wave 6**：新增实时制卡质量体检（`src/domain/card-linter.ts`、`src/components/CardLintHints.tsx`），在手写卡片与卡片编辑页即时提示未闭合挖空、提示漏答案、题干剧透、过长题干/答案、一题多问与无解释是非答；新增离线可打印 A4 复习单与考前默写卷（`src/domain/print-sheet.ts`、`src/components/PrintSheetModal.tsx`），接入卡片库、批量多选与错题本，默写卷严格遵循 A13 将参考答案放入独立分页附页并对所有字段做 HTML 转义与密钥脱敏；新增记忆留存率、近 7/30 天留存、评分分布与最佳学习时段统计（`src/domain/retention.ts`、`InsightsCard`）；同步修复 Wave 5 回归审计发现的 5 项边界问题（跨挖空同词提示过滤、自动跟读语音出错即停不误计掌握、关态范围同步、错误边界重试重建懒加载包装器，以及弹窗加载期 `Escape` 关闭与遮罩隔离）。
- **Wave 7**：正式复习评级按钮集成精确 `fold-sm2e-1` 下次复习间隔预览（`previewScheduleGrades` / `formatIntervalLabel`，调用真实 `applyGrade` 纯计算，仅在答后评级区展示）；复习页新增持久化「专注模式 / 退出专注」（`localStorage` 键 `fold.reviewZenMode`，通过 `data-review-zen="1"` 隐藏顶部导航栏并在退出/卸载时自动清理）；自由刷题新增浏览器本地自定义突击预设（`src/domain/cram-presets.ts`，`fold.cramPresets.v1`，最多保存 12 套范围/模式/乱序组合，严格遵守 A13/A36）；卡片库新增懒加载「卡片体检」整库审计弹窗（`src/components/DeckHealthModal.tsx`，chunk `3.95 kB`，每批 10 张扫描最近更新最多 200 张未归档卡片并支持一键跳转原卡修改，只读不改排期）；同步修复 Wave 6 回归审计全部 3 项问题（留存时段按配置 IANA 时区 `state.study.timezone` 统计、过滤非法评分值、`PrintSheetModal` 卸载清理 Blob URL 与定时器）。
- **Wave 8**：新增浏览器本地备份安全守护（`src/domain/backup-guard.ts`，`fold.backupGuard.v1`，对新用户保持静默，未导出、超 14 天未更新或新增 25 张卡时在今日页提醒「一键备份 JSON / 7 天后再提醒」，并在设置数据页展示最近备份日期，严格遵守 A36）；卡片详情页新增「生成反向卡」弹窗（`src/domain/card-flip.ts`、`src/screens/CardDetail.tsx`），支持标准问答互换、挖空展开提醒、实时质量体检与异步重复题面检测，可存为草稿或直接加入队列；错题本新增「顽固卡雷达」（`src/domain/leech.ts`、`src/screens/Mistakes.tsx`），综合遗忘/判错记录与卡片质量规则识别高消耗卡片，给出拆分/改写/暂停建议并支持跳转改写或暂停减负；同步修复 Wave 7 回归审计全部 3 项问题（`RatingDock` 优先拦截输入框内快捷键避免 `Ctrl/⌘+Enter` 误确认评级、`Review` 在结果页清理 `data-review-zen` 恢复顶栏、`cram-presets` 加载时按 ID 与大小写不敏感名称去重后再限 12 条）。
- **Wave 9**：新增零外发离线作答关键词对比（`src/domain/answer-diff.ts`、`src/components/AnswerDiffBox.tsx`，chunk `3.79 kB`），支持中英混排要点覆盖率与遗漏词提示，仅在自评展开参考答案与自由刷题揭晓后展示（严格遵守 A13/A36）；正式复习新增内存级本轮复习统计（`src/domain/session-summary.ts`、`Review.tsx` / `ReviewStates.tsx`），在确认结果页与清空页展示本轮确认数、记住率与均速，并支持结果页按 `Enter` / 空格进入下一张（含弹窗与交互控件焦点隔离）；今日页新增逾期积压追赶配额计划（`src/domain/catchup-plan.ts`，`fold.catchupRestore.v1`），逾期达到 10 项时提供 3/5/7 天分摊方案与一键应用/恢复原配额；同步修复 Wave 8 回归审计全部 8 项问题（`CardDetail` 切换 `cardId` 重置反转弹窗并绑定来源卡、入队失败保留草稿 ID 避免重复建卡、`source_exact` 反转映射为 `adapted`、提交期锁定关闭、`card-flip` 拒绝空/仅提示挖空并独立展开双侧挖空、`backup-guard` 拦截异常未来导出与超 90 天静默时间、`DataSection` 导入快照后按实际启用卡数更新基线、`MistakeEntry` 补齐 `cardStatus` 禁止对已暂停/草稿顽固卡再次暂停）。

## 离线、模型与数据

PWA 外壳由 `public/manifest.webmanifest`、`public/sw.js` 和 `public/icon.svg` 提供。Manifest 使用 `standalone` 显示模式；`src/main.tsx` 仅在生产环境且 `!navigator.webdriver` 时注册 Service Worker。它只处理同源 `GET` 导航与静态资源，跳过 `POST` 及跨源 LLM 端点。构建插件 `fold-sw-manifest`（`vite.config.ts`）把构建 ID 与全部 JS/CSS 块写入 `dist/sw.js`，首次在线访问后即预缓存所有页面，离线可打开任意页面并使用本地学习数据；发布新版本时自动替换旧缓存。

`src/services/llm.ts` 统一接入 DeepSeek、OpenAI、OpenRouter、Ollama 和自定义 OpenAI 兼容 `/chat/completions` 端点，支持 SSE、请求取消与引文校验。浏览器直连需端点允许当前站点的 CORS；真实模型功能需要可用网络及对应配置。

设置页支持 `fold-export/1` JSON 快照导出与校验后导入恢复，以及 6 列 Anki TSV 导出；密钥不进入导出包。清除站点数据会删除本地学习数据，需保留时应先导出快照。

## 开发与验证

准备 Node.js 和 npm（建议 Node.js 24 LTS）：

```powershell
npm install
npm run dev
```

开发地址：`http://127.0.0.1:1420/`。生产构建输出到 `dist/`：

```powershell
npm run build
npm run preview
```

| 检查 | 命令与范围 |
| --- | --- |
| 单元测试 | `npm test` → `vitest run`：34 个测试文件、374 项测试（存储可靠性修复后的基线） |
| 类型检查 | `npm run typecheck` → `tsc --noEmit --pretty false`；启用 `strict`、`noUnusedLocals`、`noUnusedParameters` |
| 生产构建 | `npm run build` → `tsc --noEmit && vite build` |
| 端到端测试 | `npm run test:e2e` → `playwright test`：当前完整 Tier 1–5 基线为 146 项（Tier 1–4 为 140 项，Tier 5 为 6 项），对应 Phase C 提交 `7eccc26` |

E2E 前先运行 `npm run build`。`playwright.config.ts` 在 `http://127.0.0.1:4173` 启动生产 `vite preview` 服务，读取 `dist/`；默认使用已安装的 Chrome，可通过 `PW_CHANNEL` 指定浏览器通道。

Wave 1–9 迭代期间以 `typecheck`、Vitest 和 `build` 作为快速门禁；优化定版后将统一执行全量 E2E 回归。Tier 1–5 的 146 项是 Phase C（提交 `7eccc26`）记录的最新完整验证基线，不代表 Wave 1–9 已完成全量 E2E 回归。

2026-12-09 在 Wave 9 之后的代码上执行全量回归（Chromium，`timezoneId` 固定为 `Asia/Shanghai`）：146 项中 118 项通过、28 项失败。这 28 项在存储修复之前的提交 `4e33652` 上同样失败，主要原因是 Wave 1–9 改动了引导页流程、「手写卡片」按钮在页面上重复出现、移动端评级栏与朗读按钮重叠，需要后续更新用例或修复界面。
