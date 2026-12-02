# 折页 FOLD（`says693/tack` @ `417426d`）架构重构、设计思考与整体合理化提升方案

> **适用基线**：`https://github.com/says693/tack`（基准提交 `417426d`，应用版本 `0.1.0`）  
> **核心结论**：**彻底摒弃名义上存在但缺乏实质不可替代本地能力的 Tauri/Rust 桌面壳（`src-tauri/`）与双份浏览器 Mock（`src/mock/*`），将「引导学习（Guided Study）」与「完整工作台（Workbench）」收敛为单一数据结构与单一规则引擎，演进为 Web-First 统一 TypeScript 架构。**

---

## 一、 执行摘要与重构结论（Executive Summary）

`tack`（折页 FOLD）定位为「从读到记住的自学助手」，其核心学习不变量非常扎实：**原文逐字 UTF-16 偏移锚定、多版本历史锁定、主动回忆答前隐藏参考答案（盲测）、严格引文校验、`fold-sm2e-1` 概念级间隔调度与幂等复习确认**。

但在基线提交 `417426d` 中，仓库演化出了严重的结构性分裂与工程债务：
1. **双子系统脑裂（Split-Brain）**：同一外壳内同时运行互不连通的「引导学习」（5 张独立 SQLite 表、0/2 二元评级、硬编码 DeepSeek）与「完整工作台」（16 张表、0–3 SM-2e、多端点）。
2. **双份实现漂移与生产 Web 锁死**：Rust 后端与前端 `src/mock/*`（2,846 行）并存，已经出现 TSV 标签、JSON 密钥脱敏、内置资料词条三处实质行为漂移；且 `src/lib/bridge.ts` 与 `src/lib/guided-study.ts` 在非开发构建（`vite build && vite preview`）下直接抛错拒绝运行。
3. **伪本地能力与桌面壳复杂度**：`src-tauri/` 中没有本地模型推理、PDF 解析或音频处理；系统托盘与全局快捷键为空壳 stub；`.fold-vault` 所谓「加密」实为目录路径 SHA-256 派生的确定性 XOR 掩码；6 种桌面窗口尺寸模式与前端 5 路碎片化状态相互纠缠。
4. **审计与视觉基线缺口**：`docs/R3-AUDIT-2026-11-18.md`、`docs/ACCEPTANCE.md`、`docs/SETTINGS-DESIGN.md` 与 `docs/evidence/` 揭示了 `list_annotations` SQL 笛卡尔积 6× 重复、`CloudConsent` 仅一次性无预览无取消、墨色主题下 `.question-paper` 刺眼亮色反差、`<=900px` 隐藏边栏无回退、设置页默认错选第 2 项等具体缺陷。

**重构目标与演进路径**：
- **架构降维与收口**：摒弃 `src-tauri/` 桌面外壳与 `src/mock/*` 影子后端，建立「纯 TS 领域内核（`src/domain/`）→ 浏览器存储与统一模型适配器（`src/services/`）→ 统一状态与响应式工作台 UI（`src/store/`、`src/screens/`、`src/styles/`）」三层单向依赖。
- **阶段落地说明（诚实对齐当前仓库状态）**：
  - **M1（已完成并经单元测试验证）**：落地唯一内置资料真源 `src/data/study-sources.v1.json`、纯 TS 领域内核 `src/domain/`（`types.ts`、`source.ts`、`scheduler.ts`、`cards.ts`、`export.ts`、`study-catalog.ts`）与浏览器适配服务 `src/services/`（`storage.ts`、`llm.ts`、`files.ts`、`seed.ts`），并配套 7 套 Vitest 单测覆盖核心算法、幂等门禁、盲测冻结、注入防御与降级驱动。
  - **M2–M5（后续里程碑收口）**：M2 完成 `src/store/` 接线、`src-tauri/` 与 `src/mock/*` 清理及严格编译/分包配置；M3–M4 完成统一 `AppShell/TopNav`、引导流与工作台 UI/CSS 模块化重构及全仓文档同步；M5 完成 `vite preview` 真实构建包下的端到端测试（Playwright）与对照 `docs/evidence/` 的视觉核验。

---

## 二、 基线 `417426d` 诊断与精确证据矩阵

### 2.1 核心病灶拆解

1. **脑裂的双子系统与双调度器**  
   `src-tauri/src/db.rs:13-235` 为工作台定义了 16 张表（`source` / `source_revision` / `chunk` / `concept` / `card` / `card_revision` / `session` / `message` / `daily_assignment` / `attempt` / `review` / `objection` / `idempotency` / `event_log` / `settings` / `app_meta`）；而 `src-tauri/src/guided.rs:11-68` 另起炉灶建了 5 张表（`guided_lesson` / `guided_source` / `guided_item` / `guided_run` / `guided_attempt`），将 SM-2e 列直接复制到 `guided_item` 上，限制 `grade IN (0, 2)`（`:63`），且 `guided_commands.rs:16-18,174` 硬编码 `https://api.deepseek.com/chat/completions` 与 `"thinking": {"type": "disabled"}`。结果是用户在导学课学完 3 个知识点后，在工作台 `今日` 与 `卡片` 中完全不可见。

2. **双份实现漂移与生产 Web 锁死**  
   `src/lib/bridge.ts:13,25` 与 `src/lib/guided-study.ts:60` 在 `!isTauri && !import.meta.env.DEV` 时直接抛出 `'请在折页 Windows 客户端打开。'` / `'请在 Windows 客户端创建并学习课程。'`，导致 `npm run build && npm run preview` 产物无法启动，而 `playwright.config.ts:17` 通过启动 `vite dev` 掩盖了这一锁死。同时，2,846 行前端 Mock（`src/mock/backend.ts` 2,261 行 + `src/mock/guided-study.ts` 585 行）已出现多处漂移：
   - `src/mock/backend.ts:2200-2201` 导出 TSV 输出原始英文键，而 `src-tauri/src/repo/export.rs:44-88` 输出中文标签且执行 HTML 转义；
   - `src/mock/backend.ts:2208-2219` 导出 JSON 直接转储含 `state.settings['model.api_key']`（`:1442`）的原始状态，违反保密约定；
   - `src/mock/guided-study.ts:137-203` 内置的出版社名称、链接与引用语录与 `src-tauri/resources/study-sources.v1.json:84-129` 不一致；
   - `src/mock/backend.ts:213-218` 忽略 `study.timezone`，使用宿主本地时区而非 IANA 时区。

3. **名实不符的「本地能力」与桌面壳债务**  
   `src-tauri/Cargo.toml:1-48` 与 `src-tauri/src/lib.rs:1-135` 没有任何端侧推理、PDF 解析或多媒体能力。`Cargo.toml:17,19` 引入了 `tray-icon` 与 `tauri-plugin-global-shortcut`，`lib.rs:47` 注册了插件，却从未创建托盘或注册任何全局快捷键，致使 `src/App.tsx:40-45` 的 `fold:shortcut` / `fold:navigate` 监听成为死代码；`src/lib/api.ts:65` 调用的 `load_demo` 在 `lib.rs:65-132` 中根本未注册（`repo/sources.rs:381` 仅 `#[cfg(test)]`）。此外，`.fold-vault` 回退存储（`guided_credentials.rs:14-61`）实际使用 `SHA256("fold-vault-v1:" + canonicalized_data_dir_lowercase)` 做重复 32 字节 XOR 掩码，与 `README.md:29`、`Settings.tsx:669` 宣称的「独立加密隔离」严重不符。

4. **数据正确性、安全边界与 UI 基线缺陷**  
   - `src-tauri/src/repo/sources.rs:298-335` 的 `list_annotations` SQL 同时 `LEFT JOIN session` 与 `LEFT JOIN card_revision`（且未过滤 `ca.current_revision_id = cr.id`），2 条线索 × 3 条卡修订直接膨胀为 6 条重复边注；
   - `src/components/CloudConsent.tsx:11-54` 与 `src/store.ts:310-336` 仅做一次性全局告知（`cloud_notice_seen`），缺少每次外发前的目标端点/载荷摘要确认与 `AbortController` 取消能力；
   - 复习确认中的 `relearning` 分类风险（`grade=0` 使 `reps=0, lapses+1`）、`map_attempt` 在卡被中途修订后仍暴露当前卡题干（`R3-AUDIT:20`）、前端 5 路状态碎片（Zustand + 组件 20+ `useState` + 直接 `localStorage` + `sessionStorage` 总线 + URL Query）以及 12 项精确 UI/CSS 缺陷详见下表。

### 2.2 精确证据矩阵（E01–E14）

| 编号 | 问题域 | 基线文件与精确行号 (`417426d`) | 文档 / 审计对照 | 重构目标归属 |
|---|---|---|---|---|
| **E01** | 双子系统隔离数据库 | `src-tauri/src/db.rs:13-235`（16表）vs `src-tauri/src/guided.rs:11-68`（5表） | `GUIDED-LEARNING-NEXT.md`；`PROJECT.md §1` | **M1**（`src/domain/types.ts`、`src/services/storage.ts`） |
| **E02** | 双调度器与硬编码单模型 | `src-tauri/src/guided.rs:63`（`0/2`）、`guided_commands.rs:16-18,174` vs `scheduler.rs:26-86`（`0–3`） | `GUIDED-LEARNING-NEXT.md` | **M1**（`src/domain/scheduler.ts`）、M3 |
| **E03** | 生产 Web 强制抛错锁死 | `src/lib/bridge.ts:13,25`；`src/lib/guided-study.ts:60`；`playwright.config.ts:17` | `PROJECT.md §1` | **M2**（移除锁死与 `bridge.ts` 分支） |
| **E04** | 2,846 行双份 Mock 与漂移 | `src/mock/backend.ts`（2261L，`:2193-2219` 漏密钥与格式漂移）；`src/mock/guided-study.ts`（585L，`:137-203`）vs `study-sources.v1.json:84-129` | `ACCEPTANCE.md:8`；`R3-AUDIT:18` | **M1/M2**（单一真源 `src/data/study-sources.v1.json`，删除 `src/mock/*`） |
| **E05** | 托盘/快捷键空壳与死 IPC | `src-tauri/Cargo.toml:17,19`；`src-tauri/src/lib.rs:47,65-132`；`src/App.tsx:40-45`；`src/lib/api.ts:65`（`load_demo`） | `R3-AUDIT:18`；`ACCEPTANCE.md:99` | **M2**（移除 `src-tauri/` 与死事件监听） |
| **E06** | `.fold-vault` 伪加密与文案过期 | `src-tauri/src/guided_credentials.rs:14-61`；`README.md:29`；`Settings.tsx:669`；`DeepSeekGuide.tsx:125-126` | `R3-AUDIT:15` | **M1/M3/M4**（显式浏览器 BYOK 边界 + 文案同步） |
| **E07** | `list_annotations` SQL 6× 重复 | `src-tauri/src/repo/sources.rs:298-335`；`src/screens/Reader.tsx:391` | `PROJECT.md §1` | **M1**（`storage.ts` 按会话与卡片当前修订严格去重） |
| **E08** | `CloudConsent` 仅一次性无预览无取消 | `src/components/CloudConsent.tsx:11-54`；`src/store.ts:310-336`；`commands.rs:608-625` | `R3-AUDIT:16`；`docs/evidence/cloud-consent-real-model.png` | **M1**（`llm.ts` 逐次预览与 `AbortController`）、**M3**（模态框） |
| **E09** | 5 路前端状态碎片与总线 | `src/store.ts:130-138`；`Review.tsx:38,50`；`CardDetail.tsx:188`；`Panorama.tsx:359`；`Reader.tsx:98`；`Library.tsx:49` | `R3-AUDIT:19` | **M2/M3/M4**（统一至 `src/store/` 与 `storage.ts`） |
| **E10** | `Settings` 默认页错位与 Tauri 锁死 | `src/screens/Settings.tsx:41-55,334,494,647,735-784`（855L） | `SETTINGS-DESIGN.md:6-16`；`docs/evidence/settings-*.png` | **M4**（`src/screens/settings/*`） |
| **E11** | `Review` 亮暗冲突、Dock 错位与过载 | `src/screens/Review.tsx:559,679-965`（1060L）；`screens.css:1766-1884,2165-2178`；`extra.css:442-469` | `docs/evidence/review-*.png` | **M4**（`src/screens/review/*`、`styles/`） |
| **E12** | `<=900px` 隐藏边栏与空 `parent-pane` | `src/styles/screens.css:1560,2795-2823`；`src/screens/Panorama.tsx:211-260` | `R3-AUDIT:40`；`docs/evidence/panorama-paper.png` | **M3**（抽屉回退与自动折叠空父栏） |
| **E13** | 死 CSS、微字号与中英混杂噪音 | `extra.css:143-199`；`screens.css:2637-2791,2879`；`base.css:239-243,287,759`；`Today.tsx:49,103` 等 | `SETTINGS-DESIGN.md`；`docs/evidence/*.png` | **M4**（删除 ~200 行死 CSS，元信息 >=11px，纯中文去噪） |
| **E14** | 工具链宽松与产物分包超限 | `tsconfig.json:15-16`（`noUnusedLocals: false`）；`vite.config.ts:21-24` | `R3-AUDIT:78` | **M2**（启用严格未使用检查与 `manualChunks`） |

---

## 三、 本地能力取舍矩阵与设计依据（Local-Capability Trade-off Matrix）

| 能力域 | 基线实现 (`417426d`) | 取舍决策 | 依据与 Web-First 替代 / 升级方案 |
|---|---|---|---|
| **桌面壳与 6 种 OS 窗口模式** | `src-tauri/`（Tauri 2、`capsule/panel/panorama/review/settings/guided` 缩放、`setPinned`、`hideWindow`、`quitApp`、`revealDataDir`） | **彻底摒弃** | 基线桌面端仅封装系统 WebView2，没有不可替代的原生计算，反而造成窗口尺寸抖动、跨进程状态不同步与测试环境分裂。升级为全视口响应式 Web App Shell + 复习/导学专注视图（Focus Mode）。 |
| **系统托盘与全局快捷键** | `Cargo.toml` 声明 `tray-icon` 与 `global-shortcut`，`lib.rs:47` 空注册，`App.tsx:40-45` 空监听 | **彻底摒弃** | 基线中本就是未实现的空壳（文档 `ACCEPTANCE.md:99` 与源码脱节）。替换为应用内稳定、无焦点劫持的键盘快捷键（`0–3` 评级、`Ctrl/⌘+Enter` 提交、主导航快捷键）。 |
| **本地数据库与 `.db` 在线备份** | SQLite（`rusqlite` WAL）+ `.db` 文件备份（基线备份含明文密钥） | **保留语义，升级为浏览器原生存储** | 升级为 **IndexedDB（`fold-db`）事务仓储**（`src/services/storage.ts`），并自动按序降级为 `localStorage` 与内存驱动（保障无痕模式与 Node 单测隔离）。以通过严格 Schema 校验的 **`fold-export/1` JSON 快照导出与导入恢复**（强制剥离一切密钥）+ **6 列 Anki TSV 导出** 替代 `.db` 文件拷贝。 |
| **凭据存储（`.fold-vault` / 系统凭据库）** | Windows `CredWriteW` + 路径 SHA-256 XOR 掩码 `.fold-vault` | **摒弃伪加密，重塑 BYOK 边界** | `.fold-vault` 并非真加密；Web SPA 无法对同源脚本隐藏本地密钥，因此诚实声明 **BYOK 浏览器凭据边界**：API Key 存入独立 `CredentialStore`（支持仅当前会话 `sessionStorage` 或本机 `localStorage`），与学习数据库物理隔离、永不进入导出包或日志，且变更 `baseUrl` 时自动阻断/清除旧端点密钥。 |
| **HTTP 模型客户端** | Rust `reqwest` 双客户端（`guided_commands.rs` DeepSeek 专用 + `llm.rs` OpenAI 兼容） | **统一迁移至浏览器客户端** | 收敛为唯一 `src/services/llm.ts`：标准 `fetch` + SSE 流式解析 + `application/json` 回退 + `AbortController` 取消 + 过期响应丢弃 + 严格 JSON 与逐字引文核对。支持 `DeepSeek`、`OpenAI`、`OpenRouter`、`Ollama` 与 `Custom` 端点，并显式暴露 **Demo 离线模拟模式**。 |
| **本地文件导入与导出** | Tauri dialog + `std::fs` + `src/lib/files.ts` | **保留并统一为 Web 标准 API** | 直接使用 `<input type="file">` / 拖拽 + `FileReader`（支持 `.md`、`.markdown`、`.txt`、`.json`）与 `Blob` 下载（已在 `src/services/files.ts` 实现）。 |
| **离线内置导学资料库** | `src-tauri/resources/study-sources.v1.json` 与 `src/mock/guided-study.ts` 双份维护 | **保留并收敛为唯一真源** | 迁移至 `src/data/study-sources.v1.json`，由 `src/domain/study-catalog.ts` 在加载时严格校验，支持 5 个内置专题（物理/数学/Python/HTTP/化学）与 40–4000 字自定义资料。 |
| **端侧大模型推理 / PDF / OCR / 音频** | 无（`Cargo.toml` 无相关依赖） | **明确不纳入** | 基线即不存在，坚持纯文本 + Markdown + 逐字偏移锚定的轻量可靠定位，不引入数百 MB 的 WASM 端侧推理负担。 |

### 3.1 浏览器直连与 CORS 边界说明

由于摒弃了本地 Rust HTTP 代理，浏览器直连外部 OpenAI 兼容端点时受目标服务商的 **CORS（跨源资源共享）策略** 约束：
- OpenAI、OpenRouter、DeepSeek 及多数合规云网关允许浏览器携带 Bearer Token 发起 CORS 请求；本机 **Ollama** 需用户在启动时配置环境变量 `OLLAMA_ORIGINS=*`（或对应站点源）。
- 若用户的第三方自定义中转站未开启 CORS，`src/services/llm.ts` 会在 `TypeError` 网络异常时返回明确的 `model_network_error` 诊断文案（指出网络中断或 CORS / `OLLAMA_ORIGINS` 限制），绝不吞掉错误或静默改用模拟反馈；无可用外网或未配置 Key 时，用户可一键显式切换至零外发的「演示模式」。

---

## 四、 目标 Web-First 统一架构与数据模型

### 4.1 三层单向依赖架构

```text
  src/screens/ + src/components/ + src/styles/   (M3–M4: 统一响应式 UI 与视觉系统)
                        │
                        ▼
                 src/store/                      (M2: 统一 Zustand 状态与路由，消灭 sessionStorage 总线)
                        │
          ┌─────────────┴─────────────┐
          ▼                           ▼
  src/services/storage.ts     src/services/llm.ts   (M1 已完成: IndexedDB/降级仓储, fetch+SSE, files, seed)
          │                           │
          └─────────────┬─────────────┘
                        ▼
                   src/domain/                   (M1 已完成: 100% 纯 TS 领域内核, 零 DOM/Node 依赖)
     types.ts · source.ts · scheduler.ts · cards.ts · export.ts · study-catalog.ts
```

各层核心职责（`src/domain/` 与 `src/services/` 已在 M1 落地并验证）：
1. **`src/domain/`（纯 TypeScript 内核，零 DOM/浏览器存储/Node 内置模块依赖）**：
   - `types.ts`：统一工作台与导学课全部实体、视图投影、`fold-export/1` 快照、`CloudRequestPreview` 与 `DomainError`。
   - `source.ts`：保留 `splitSourceBlocks` UTF-16 `start`/`end` 精确偏移与 `#` 标题层级，并补齐 `>1400` 字符长段按句号边界切分（`>=450` 字符）、代理对安全的 `contextAround`、带 `matchCount` 与 `ambiguous` 多解标记的 `locateQuote`、纯 TS 同步 `sha256Hex`、`verifyQuoteInText` 与 `ankiField` HTML/制表符转义。
   - `scheduler.ts`：实现 `fold-sm2e-1`（`0–3` 评级、10 新 / 50 复习默认配额、IANA 时区 `getLocalDateKey`），通过权威谓词 `isNewConcept`（`state === 'new' && reps === 0 && lapses === 0 && dueOn === null`）与 `isDueReviewConcept` 彻底根治 `grade=0` 进入 `relearning` 后 `reps=0` 被误判为新概念的漏洞。
   - `cards.ts`：实现严格 JSON 解析（`parseGradeResult`、`parseGeneratedCard`、`parseGuidedLesson`）、XML 定界符转义 `escapeXmlDelimiter`、`validateCardDraft`（`source_exact` 原文包含校验）及语义修订差异判断 `diffCardRevision`（触发 `needsScheduleDecision`）。
   - `export.ts`：实现 `fold-export/1` JSON 序列化（强制过滤密钥并兼容导入历史 SQLite snake_case 快照）与 6 列 Anki TSV 序列化。
   - `study-catalog.ts`：加载并校验 `src/data/study-sources.v1.json`，统一主题口语归一化（`subjectKey`）与自定义资料校验（`40–4000` 字或 `自定义：` 前缀）。
2. **`src/services/`（浏览器基础设施适配器）**：
   - `storage.ts`：`StorageDriver` 抽象（`IndexedDB -> localStorage -> Memory` 自动降级）+ 串行写入队列 + 独立 `CredentialStore` + `FoldRepository`（干净空库初始化、中断恢复、盲测答前剥离参考答案、尝试级修订快照冻结、严格去重的 `listAnnotations`、原子幂等 `confirmReview`、先校验后写入的 `importJsonSnapshot`）。
   - `llm.ts`：统一 OpenAI 兼容端点客户端、逐次外发预览与确认门禁（`cloud_consent_required`）、`AbortController` 取消、过期请求丢弃（`isStale`）、结构化 HTTP/CORS 错误映射，以及零外发确定性「演示模拟器（Demo Simulator）」。
   - `files.ts` & `seed.ts`：浏览器文件读写与显式按需加载的演示工作区数据（绝不自动污染新建空白库）。

### 4.2 引导学习 ↔ 工作台统一数据映射（消除脑裂）

在重构后的数据模型中，`Guided Study` 不再拥有独立数据库表，而是直接在 `FoldRepository.createGuidedLesson` 中创建真实的工作台实体：
1. **来源映射**：选中专题或自定义资料写入真实 `SourceRecord`（`origin: 'guided_catalog' | 'guided_custom'`）、`SourceRevisionRecord` 与按段落/句切分的 `ChunkRecord`。
2. **概念与卡片映射**：课程生成的 3 个知识点分别创建 3 个 `ConceptRecord`（共用 `fold-sm2e-1`）与 3 张 `CardRecord`（`kind: 'guided'`、`status: 'active'`、携带 `guidedMeta: { lessonId, position, explanation, example, correction, sourceId }`），每张卡片的 `CardRevisionRecord` 通过 `locateQuote` 将 `quote` 锚定到真实 `evidenceChunkId`。
3. **四阶段投影与复习闭环**：`GuidedLessonRecord` 记录当前轮次的 `AttemptRecord` ID；`getGuidedRun()` 动态投影为 `read -> question -> compare -> done` 四阶段（在 `question` 阶段严格剥离 `source`、`answer`、`referenceAnswer` 与 `correction`）。确认评估后直接写入统一 `ReviewRecord` 并推进 `ConceptRecord` 的 `dueOn`，到期后无缝进入工作台 `今日` 与 `复习` 队列。

---

## 五、 安全与隐私信任边界（Security & Privacy Trust Boundaries）

1. **BYOK 浏览器凭据隔离**  
   API Key 保存在独立的 `CredentialStore`（用户可选仅当前标签页会话的 `sessionStorage`，或跨刷新保留的 `localStorage`），不进入 `FoldDatabaseState`；修改 `baseUrl` 且未显式传入新 Key 时，立即清除并拒绝将 A 端点的密钥发往 B 端点（`readBoundApiKey` 校验 `boundBaseUrl`）。
2. **零秘密导出与损坏包防御**  
   `serializeJsonSnapshot` 强制过滤所有匹配 `/api[_-]?key|token|secret/i` 的配置键；`importJsonSnapshot` 必须先通过 `validateAndParseJsonSnapshot` 的版本、结构与外键引用完整性校验，任何损坏 JSON 或悬空引用均在写入前抛错中止，绝不覆盖现有数据库。
3. **逐次外发授权（Per-Send `CloudConsent`）与随时撤回**  
   `src/services/llm.ts` 中所有外发函数在调用 `fetch` 前均构建 `CloudRequestPreview`（包含目标 `endpoint`、`model`、`charCount` 与实际载荷预览），未收到显式确认回调或 `{ ack: true }` 直接抛出 `cloud_consent_required`；进行中的流式或非流式请求绑定 `AbortController` 与 `isStale()` 过期哨兵，用户取消或切换配置后立即中止连接并丢弃迟到响应。演示模式（`demoMode`）下零网络请求。
4. **不可信内容 XSS 与提示词注入防御**  
   - 渲染层继续坚持 `MarkdownIt({ html: false, linkify: false })` + `DOMPurify` 白名单净化（禁止 `href`/`src`/`style`/`on*`）；
   - Prompt 构造层通过 `escapeXmlDelimiter` 对插入 `<evidence>`、`<source>`、`<user_answer>` 标签的属性与正文转义 `&`、`<`、`>`、`"`，防止恶意资料通过闭合 `</evidence>` 劫持系统提示；
   - 解析层（`parseGradeResult` / `parseGeneratedCard` / `parseGuidedLesson`）强制校验响应 JSON 结构、字段范围与 `verifyQuoteInText` 逐字子串归属，拒绝任何越权引用或编造摘录。

---

## 六、 UI/UX 与视觉系统优化蓝图（面向 M3–M4）

结合基线 `docs/evidence/`、`docs/SETTINGS-DESIGN.md` 与 `docs/R3-AUDIT-2026-11-18.md` 的 12 项实测缺陷，M3–M4 视觉与交互重构须严格执行以下规范：

1. **统一响应式导航骨架（`AppShell` + `TopNav`）**  
   移除 `Titlebar` 原生窗体控制按钮与遮挡内容区的 `DemoDock` 浮条，以及 `.hud-shell` 人为限制 `480×780` 的桌面卡片框。顶栏提供稳定的 6 个中文一级入口（`今日`、`学习`、`书架`、`卡片`、`复习`、`设置`，统一 `data-nav="<key>"`）及「纸色 / 墨色」主题切换；在主动回忆与导学专注态提供清晰的顶部返回条与退出确认。
2. **修复首启引导与过时文案**  
   空库首启清晰呈现三条路径：「连接自己的 AI」、「使用演示模式体验（零外发）」与「跳过，先进入工作台」；同步重写 `DeepSeekGuide.tsx` 文案，彻底清除「Windows 凭据管理器」、「旧版明文保存在 SQLite」等桌面端过期描述。
3. **模块化 `Settings` 并对齐 `SETTINGS-DESIGN.md`**  
   拆分为 `src/screens/settings/*`，将默认分类修正为 `'model'`（修复 `Settings.tsx:54` 错选 `'study'` 的缺陷）；移除所有 `!isTauri` 禁用锁；在 `'data'` 分类补全 JSON 导入恢复入口；移除桌面专有设置项（`capsuleMetric`、`revealDataDir`、`.db` 备份）；保留 `90/160/200/240ms` 分级动效并严格遵守 `prefers-reduced-motion`。
4. **重构 `Review` 视觉对比度、操作栏定位与信息层级**  
   拆分为 `src/screens/review/*`：
   - 修复 `ink` 墨色主题下 `.question-paper` 强制使用亮米色（`#f1eadc`）导致的刺眼对比冲突，改为与深墨书斋协调的深色纸面（`--surface` + 朱砂左竖线 + 柔和内描边）；
   - 将 `.review-action-dock` 移出 `.feedback-card` / `.self-assess`，真正固定在复习视口底部；
   - 将批改后的 8 块垂直堆叠内容重构为渐进式披露（默认突出判定结果与关键遗漏，参考答案/提示/证据详情/再练一遍可折叠或分栏展开），降低长滚动疲劳。
5. **修复 `Reader` 与 `Panorama` 窄屏可达性**  
   在 `<=900px` 视口下，不再用 `display: none` 直接消灭 `.reader-margin` 与 `.panorama-pane`，改为顶部切换芯片与抽屉面板；`Panorama` 在无父会话（`!parentId`）时自动折叠左侧 `parent-pane`，释放中间主阅读与对话区宽度。
6. **编辑部排版净化与 CSS 瘦身**  
   清理 `extra.css` / `screens.css` / `base.css` 中已无任何组件引用的约 200 行死 CSS（`.welcome-*`、`.onboarding-*`、`.guided-legacy`、`.status-line`）；将大量 `7.5px–9.5px` 不可读微字号元信息提升至 `11px–12px`；清除各页面冗余英文 eyebrow（如 `DUE TODAY`、`Materials`、`Marginalia`、`Exact quote` 等）与 `Cards` 行内 4 徽章堆叠；在 M2 开启 `tsconfig.json` 的 `noUnusedLocals` / `noUnusedParameters` 并配置 `vite.config.ts` 代码分包，消除构建产物 >500 kB 告警。
