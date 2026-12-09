# Changelog

## 折页 FOLD - 开发中，未发布

当前包名 `fold-study`，版本 `0.1.0`，沿用 `says693/tack` 仓库和提交历史。

### 存储可靠性、性能与离线修复

- **多标签页不再互相覆盖**：整库快照原先缓存在每个标签页内且从不重读，两个标签页各自写回旧快照会整体抹掉对方的复习记录。现在每次提交写入后在 `localStorage`（`fold:db:rev`）发布修订号，读写前发现修订号变化即重读存储；写入通过 Web Locks（`fold-db-write`）跨标签页串行；其他标签页写入后界面经 `storage` 事件自动刷新。
- **写入失败不再静默降级**：`createAutoDriver` 原先在 IndexedDB 一次写入失败后永久改写 `localStorage`、再失败则写内存，刷新后 IndexedDB 又读出旧快照，期间进度被无声丢弃。现在启动时选定一个后端并固定，写入失败抛出 `storage_write_failed` 由界面提示；IndexedDB 为空时会迁移旧版遗留在 `localStorage` 的快照。仅能使用内存存储时启动即提示「本次学习不会被保存」。
- **性能**：`computeBlockedConcepts` 与复习候选构建从「每个概念扫描全部卡片 / 尝试」的 O(概念×卡片) 改为一次分组；只读查询不再对整库做 JSON 深拷贝，只拷贝返回结果（Vitest 下冻结缓存状态以保证读回调不写状态）；IndexedDB 写入去掉多余的一次整库拷贝。300 张卡模拟 60 天（2404 次复习）：`getOverview` 20.0 ms → 0.8 ms 且不再随数据增长，每轮复习 67.0 ms → 40.2 ms。
- **数据库瘦身**：`confirm_review` 幂等记录不再永久保存整份 `overview`（重放时本就重新计算），并只保留 7 天；同一 attempt 的重复提交仍由复习记录兜底。上述模拟中数据库 7.34 MB → 4.85 MB。
- **调度**：新卡与重学卡首次复习时「困难 / 正确 / 轻松」原先全部排到明天，评级无区分；现在「轻松」直接排到 3 天后，且任意状态下「轻松」严格长于「正确」。第二步不再把已获得的更长间隔压回 3 天；常规路径（首次「正确」后第二步 3 天）结果不变。
- **离线 PWA**：`public/sw.js` 原先只预缓存 `index.html` 等 4 个文件，13 个按需加载页面只有在线打开过才可离线使用，且 `fold-shell-v1` 缓存名固定导致新版 Service Worker 从不安装、旧资源无限累积。现在构建插件 `fold-sw-manifest` 把本次构建 ID 与全部 JS/CSS 块写入 `dist/sw.js`：安装时预缓存全部页面，激活时清理旧版本缓存；带哈希的 `/assets/` 走缓存优先，字体进入跨版本保留的 `fold-fonts-v1` 缓存。

### Web-First 架构收敛

- 提交 `4363740` 将实现收敛为 React 19 + TypeScript + Vite Web 应用，移除 Tauri/Rust、Cargo 与桌面运行依赖；当前运行无需 sidecar 或桌面二进制。
- 引导课与工作台共享 `FoldRepository`、IndexedDB 学习仓储及 `fold-sm2e-1` 调度器。IndexedDB 不可用时降级到 `localStorage`、内存。
- BYOK 密钥存入独立浏览器 `CredentialStore`，支持 `sessionStorage` / `localStorage`，不进入学习数据库或导出包；当前不使用 `.fold-vault`。
- 提供 `fold-export/1` JSON 快照导出、校验后导入恢复，以及 6 列 Anki TSV 导出。

### Phase B：主流学习与新手功能

- `OnboardingScreen` 增加 10 秒免密钥上手入口、三步价值说明和「使用演示模式体验（免 API Key）」；支持上传 `.txt` / `.md` 与英语高频词组、计算机网络考点、经济学基础概念 3 个模板。自定义资料可离线提取定义、条件和结论，保存逐字引文与准确 UTF-16 锚点。
- `BatchCardImportModal` 配合 `src/domain/batch-cards.ts` 支持 `Q:` / `A:`、`问:` / `答:`、`术语：定义`、`问题 | 答案`、Anki TSV（`问题\t答案`，实际制表符）及 Markdown 标题/问答列表；提供实时格式识别、预览与可选直接启用。卡片页增加搜索及「一键收下草稿」。
- 阅读页新增「一键拆为草稿卡」，经 `extractDraftCardsFromSource` 离线创建绑定原文修订、逐字证据与 UTF-16 偏移的草稿，并跳过重复问题。
- `PracticeScreen` 提供自由刷题 / Cram，支持全部启用卡、薄弱题、来源筛选与乱序。遵守 A13 答前隐藏答案及 A36 只读隔离，不修改 `dueOn`、`completedToday` 或复习历史。
- `InsightsCard` 与 `src/domain/insights.ts` 提供四档掌握度分布、逾期徽标及七日到期预测；`BeginnerGuideCard` 提供可收起的新手指引。
- 增加 `public/manifest.webmanifest`、`public/sw.js` 与 `public/icon.svg` 离线 PWA 外壳；Service Worker 只处理同源 `GET`，跳过 `POST` 和跨源 LLM 端点，仅在生产环境且 `!navigator.webdriver` 时注册。
- 安全与解析加固：原文拆卡仅提取定义主题生成题面（杜绝 A13 剧透）、批量解析改为线性扫描并限定 500,000 字符与 2 MiB（引导上传 512 KiB）上限、批量导入移除损坏 TSV/URL 的预处理并固定自评模式、LLM 报错详情与导出快照中的 `aiError` 自动脱敏密钥，以及打开任意弹窗时屏蔽 `Practice` 热键。

### 验证基线

- `npm test`（Vitest）：34 个测试文件、374 项测试（存储可靠性修复后的基线）。
- `npm run typecheck`（`tsc --noEmit --pretty false`）：启用严格类型及未使用变量/参数检查。
- `npm run build`：执行 `tsc --noEmit && vite build`。
- `npm run test:e2e`（Playwright）：完整 Tier 1–5 验证基线为 146 项（Tier 1–4 为 140 项，Tier 5 为 6 项），位于 Phase C 提交 `7eccc26`。Wave 1–9 迭代期间以 `typecheck`、Vitest 和 `build` 作为快速门禁；优化定版后将统一执行全量 E2E 回归。

### Wave 1–9：学习工作流扩展与加固

- **Wave 1**：增加 `{{...}}` 与 `{{c1::答案::提示}}` 挖空解析及题面遮罩；支持卡片标签统计、筛选、编辑和多选批量操作；提供 6 组精选学习包与 `.foldpack.json`（`fold-pack/1`）导入导出。
- **Wave 2**：增加可筛选并导出 Markdown 的错题本、考试倒计时与每日配额建议、84 天复习热力图、基于浏览器 Web Speech API 的朗读，以及专注/短休计时器。挖空答案未揭示时，朗读使用遮罩文本。
- **Wave 3**：增加网页 HTML 转 Markdown 与网页噪声清洗、阅读器目录/进度记忆/14·16·18 px 字号切换、Markdown 学习周报，以及 `Ctrl/⌘ + K` 全局命令面板。复习页不加入卡片搜索项；自由刷题增加揭示后滑动切卡与本轮未掌握卡片去重重刷。
- **Wave 4**：增加四选一速测领域逻辑，包括挖空答案提取和同源/同标签干扰项选择；增加重复卡片分组、保留项选择与非破坏性归档清理，并优化卡片库和自由刷题的空状态引导。`src/screens/Practice.tsx` 已接入「主动回忆 / 四选一速测」模式切换、`1–4` 快捷键、实时正确率与错题回流重练（答案不足 4 项时自动回退为主动回忆），全程遵守 A13 答前盲测与 A36 只读隔离。
- **Wave 5**：完成 13 个页面与重型弹窗的 `React.lazy` 代码拆分及 `ChunkErrorBoundary` 恢复边界，主入口从 `464.15 kB` 降至 `186.95 kB`（gzip `61.13 kB`）；修复 Waves 1–4 对抗审计发现的 5 项 P1 与 4 项 P2 问题（挖空提示防剧透与未闭合 `{{` 遮罩、`text-cleaner.ts` 线性扫描与 50 万字符上限、学习包 500 卡上限与 Map 索引、命令面板在练习/引导视图防剧透、异步加载过期响应防护、IME 与弹窗热键防护、专注计时器墙上时钟防休眠漂移、学习包/错题本/周报分享导出密钥脱敏）；新增 6 项学习里程碑进度条、易混卡片并排盲测对比弹窗与自由刷题免手「自动跟读」。
- **Wave 6**：新增实时制卡质量体检（`card-linter.ts`、`CardLintHints`），接入卡片库手写弹窗与卡片详情编辑；新增离线可打印 A4 复习速查单/考前默写卷（`print-sheet.ts`、`PrintSheetModal`，懒加载 chunk `6.76 kB`），支持从卡片库、多选与错题本导出/预览并按 A13 分离答案附页且全字段转义脱敏；新增只读记忆留存率、近 7/30 天趋势、四档评分分布与最佳学习时段洞察（`retention.ts`、`InsightsCard`）；修复 Wave 5 回归审计确认的 2 项 P1 与 3 项 P2 问题（跨挖空提示比对整题答案、语音出错暂停自动跟读不推进计数、自动跟读范围引用同步、懒加载重试重建包装器与弹窗加载期 `Escape`/遮罩保护），主入口体积保持 `189.24 kB`（gzip `62.00 kB`）。
- **Wave 7**：正式复习评级栏新增 `fold-sm2e-1` 精确下次间隔预览（`previewScheduleGrades` / `formatIntervalLabel`、`RatingDock`）；复习页新增持久化专注模式（`fold.reviewZenMode`、`data-review-zen="1"`，`ReviewHeader` / `Review` / `base.css`）；自由刷题新增浏览器本地自定义突击预设（`cram-presets.ts`、`fold.cramPresets.v1`，上限 12 条，严格遵守 A13/A36）；卡片库新增懒加载整库体检弹窗 `DeckHealthModal`（chunk `3.95 kB` / gzip `1.87 kB`，扫描最多 200 张未归档卡片并支持一键跳转修改，只读不改排期）；同步修复 Wave 6 回归审计全部 3 项问题（`retention.ts` 按配置 IANA 时区 `state.study.timezone` 分组统计、过滤非法评分值、`PrintSheetModal` 卸载清理 Blob URL 与定时器），主入口构建体积 `190.15 kB`（gzip `62.36 kB`）。
- **Wave 8**：新增浏览器本地备份安全守护（`backup-guard.ts`、`fold.backupGuard.v1`，接入今日页提醒横幅与设置数据页，严格遵守 A36，chunk `2.58 kB` / gzip `1.22 kB`）；卡片详情页新增「生成反向卡」弹窗（`card-flip.ts`、`CardDetail.tsx`，支持挖空展开警告、实时体检与重复检查，可存草稿或直接入队）；错题本新增「顽固卡雷达」（`leech.ts`、`Mistakes.tsx`，结合遗忘/判错与质量规则给出拆分/改写/暂停建议并支持跳转或暂停减负）；同步修复 Wave 7 回归审计全部 3 项问题（`RatingDock` 优先拦截输入框内 `Ctrl/⌘+Enter`、`Review` 确认页清理 `data-review-zen`、`cram-presets` 读取去重再限 12 条），主入口构建体积 `190.24 kB`（gzip `62.40 kB`）。
- **Wave 9**：新增零外发离线作答要点核对（`answer-diff.ts`、`AnswerDiffBox` chunk `3.79 kB` / gzip `1.69 kB`），接入自评展开区与自由刷题揭晓区（遵守 A13/A36）；正式复习新增内存级本轮复习统计与结果页 `Enter`/空格下一张快捷键（`session-summary.ts`、`Review.tsx` / `ReviewStates.tsx`）；今日页新增逾期积压追赶配额计划与恢复提示条（`catchup-plan.ts`、`fold.catchupRestore.v1`）；同步修复 Wave 8 回归审计全部 8 项问题（`CardDetail` 切换卡片重置弹窗、入队失败复用草稿防重复建卡、`source_exact` 反转映射为 `adapted`、提交锁关闭、`card-flip` 空/仅提示挖空拒绝与双侧独立展开、`backup-guard` 未来时间戳上限、`DataSection` 导入按启用卡数记基线、`MistakeEntry` 补齐 `cardStatus`），主入口构建体积 `190.32 kB`（gzip `62.46 kB`）。

## 旧版 tack 历史

以下条目描述旧版实现，不代表折页当前功能或验收状态。

## 0.1.1 — 2026-11-16

- Replaced demo business state with a bundled transactional Python sidecar.
- Separated answer keys and review history; normalized due timestamps and interval caps.
- Explicit online/offline modes; strict model results; no silent error fallback.
- Versioned document chunks and idempotent mutations preserve data and sources.
- Fixed draft loss, save retry, final-card completion, modal shortcuts and HUD menus.
- Added dependency locks, regression tests, frozen-executable tests and CI gates.

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与语义化版本。

### 旧版 G0 未发布记录

以下为旧版当时记录的待实机验证状态。

- 三窗形态：HUD 胶囊 180×40、主窗 440×712、锚点窗 272×440（440 ÷ 1.618）。
- 长按 450ms 选中 → 命名 → 锚点窗只读钉子；钉住/丢弃。
- 主窗每日下行流：作答、启发式批改、进度、科目切换。
- Python 内核：SQLite 一科一库、FTS5 trigram 中文检索、pypdf 导入、说话式调度（封顶 60 天）。
- 离线优先：无 API Key 时出题/批改/调度全走本地启发式，单测与 CLI 端到端已通过。
- 模型层：任何 OpenAI 兼容端点（openai / litellm 双路径），Key 只读环境变量或系统凭据管理器。
- 右键菜单：卡片 / 科目 / 空白 / HUD / 锚点，键盘导航。
- 快捷键：过卡全键盘、锚点全键盘、全局 Ctrl+Shift+T。
- 安装包：NSIS 当前用户安装、中文界面、定制头图与侧边图；GitHub Actions 三平台构建。

## [0.1.0] - 2026-11-16

首个骨架版本（开发中）。
