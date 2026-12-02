export interface TopicFixture {
  id:
    | 'optics-reflection'
    | 'algebra-linear-equations'
    | 'python-control-flow'
    | 'network-http-basics'
    | 'chemistry-redox';
  title: string;
  scope: string;
  publisher: string;
  url: string;
  license: string;
  aliases: string[];
  notes: string[];
}

export const TOPICS: readonly TopicFixture[] = [
  {
    id: 'optics-reflection',
    title: '光的反射：反射定律',
    publisher: 'NASA Science',
    url: 'https://science.nasa.gov/universe/glossary/#reflection-law',
    license: 'Fold 原创事实摘要；链接仅供核对，未收录原文或译文。',
    scope: '光的反射',
    aliases: [
      '物理',
      '初中物理',
      'physics',
      '光的反射',
      '反射定律',
      '光的反射定律',
      'light reflection',
      'reflection of light',
      'law of reflection',
    ],
    notes: [
      '光照到物体表面后，可以反射回入射一侧。',
      '法线在入射点与反射面垂直。',
      '入射角是入射光线与法线的夹角，反射角是反射光线与法线的夹角。',
      '反射角等于入射角。',
      '入射光线、反射光线和法线在同一平面内。',
      '光线垂直照到反射面时，入射角和反射角都是零，反射光沿原路返回。',
    ],
  },
  {
    id: 'algebra-linear-equations',
    title: '一元一次方程：等式的变形与检验',
    publisher: 'Siyavula',
    url: 'https://www.siyavula.com/read/za/mathematics/grade-10/equations-and-inequalities/04-equations-and-inequalities-01',
    license: 'Fold 原创事实摘要；链接仅供核对，未收录原文或译文。',
    scope: '一元一次方程',
    aliases: [
      '数学',
      '初中数学',
      'math',
      '一元一次方程',
      '解一元一次方程',
      'linear equation in one variable',
      'linear equations in one variable',
    ],
    notes: [
      '解一元一次方程，就是找出使等式成立的未知数。',
      '在等式两边同时加上或减去同一个数，等式仍然成立。',
      '在等式两边同时乘以或除以同一个非零数，得到的方程与原方程的解相同。',
      '解一元一次方程时，可以用这些变形把方程化成一边只有未知数，另一边是已知数的形式。',
      '检验时，把求出的数代入原方程；如果左右两边的值相等，它就是原方程的解。',
    ],
  },
  {
    id: 'python-control-flow',
    title: 'Python 控制流：条件分支与循环',
    publisher: 'Python Software Foundation',
    url: 'https://docs.python.org/3.14/tutorial/controlflow.html',
    license: 'Fold 原创事实摘要；链接仅供核对，未收录原文或译文。',
    scope: 'Python 控制流（if / for / range）',
    aliases: [
      'python',
      'python 入门',
      'python入门',
      'python 控制流',
      'python控制流',
      'python control flow',
      'python 控制流（if / for / range）',
      'for循环',
      'for 循环',
    ],
    notes: [
      'Python 按顺序检查 if 和 elif 的条件，只执行第一个条件为真的分支。',
      '当所有条件都为假时，如果有 else 分支，就执行它。',
      'for 循环从可迭代对象中逐个取出元素，每次把取到的元素赋给循环目标。',
      'range(stop) 从零开始按步长一产生整数，不包含 stop。',
      'range(start, stop, step) 可以指定起点和步长，但仍不包含终点。',
    ],
  },
  {
    id: 'network-http-basics',
    title: '计算机网络：HTTP 请求与响应',
    publisher: 'MDN Web Docs',
    url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview',
    license: 'Fold 原创事实摘要；链接仅供核对，未收录原文或译文。',
    scope: 'HTTP 请求与响应',
    aliases: [
      '网络',
      '计算机网络',
      'http',
      'http 协议',
      'http协议',
      'http 请求与响应',
      'http请求与响应',
      'http basics',
    ],
    notes: [
      'HTTP 是客户端与服务端之间基于请求和响应交换数据的应用层协议。',
      '客户端发起请求时通常会指定请求方法、目标路径、请求头以及可选的请求体。',
      'GET 方法用于获取指定资源，POST 方法常用于向服务端提交需要处理的数据。',
      '服务端处理请求后返回包含状态码、响应头和响应体的 HTTP 响应。',
      '2xx 状态码表示请求成功，4xx 表示客户端请求有误，5xx 表示服务端处理失败。',
    ],
  },
  {
    id: 'chemistry-redox',
    title: '化学基础：氧化还原与电子转移',
    publisher: 'OpenStax Chemistry',
    url: 'https://openstax.org/books/chemistry-2e/pages/4-2-classifying-chemical-reactions',
    license: 'Fold 原创事实摘要；链接仅供核对，未收录原文或译文。',
    scope: '氧化还原反应',
    aliases: [
      '化学',
      '初中化学',
      '高中化学',
      'chemistry',
      '氧化还原',
      '氧化还原反应',
      'redox reaction',
    ],
    notes: [
      '氧化还原反应是一类伴随元素化合价升降或电子转移的化学反应。',
      '物质失去电子且化合价升高的过程称为氧化，该物质被称为还原剂。',
      '物质得到电子且化合价降低的过程称为还原，该物质被称为氧化剂。',
      '在任何完整的氧化还原反应中，失去的电子总数必然等于得到的电子总数。',
      '反应前后各元素原子的种类与数量保持不变，同时总电荷也必须守恒。',
    ],
  },
] as const;

export const TOPIC_BY_ID: Record<TopicFixture['id'], TopicFixture> = {
  'optics-reflection': TOPICS[0],
  'algebra-linear-equations': TOPICS[1],
  'python-control-flow': TOPICS[2],
  'network-http-basics': TOPICS[3],
  'chemistry-redox': TOPICS[4],
};

// Exact character lengths verified for boundary value analysis:
const EXACT_40_CHARS = '光谱折射率取决于介质本身性质，入射角正弦与折射角正弦之比在同种介质界面保持恒定。';
const EXACT_39_CHARS = EXACT_40_CHARS.slice(0, 39);
const MEDIUM_BASE =
  '青石镇档案室管理规范：蓝色盒存放待登记条目，绿色盒存放已登记条目。管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。每日最多处理十个新条目。引用一段记录不等于核实了整份记录。';
const FILLER_SENTENCE = '所有登记条目必须标注来源版本、日期与核验人，不得省略任何字段。';
const EXACT_4000_CHARS = (
  MEDIUM_BASE +
  '\n\n' +
  FILLER_SENTENCE.repeat(130)
).slice(0, 4000);
const EXACT_4001_CHARS = EXACT_4000_CHARS + '末';

export const CUSTOM_MATERIALS = {
  valid40Chars: EXACT_40_CHARS,
  validMedium: MEDIUM_BASE,
  valid4000Chars: EXACT_4000_CHARS,
  tooShort39Chars: EXACT_39_CHARS,
  tooLong4001Chars: EXACT_4001_CHARS,
  unicodeEmojiUtf16:
    '🔬光学实验记录📐：第一段包含代理对表情与中文。反射定律指出：反射角等于入射角🧪；第二段用于验证 UTF-16 偏移量不会因为多字节表情而错位。',
  xssPayload:
    '<script>window.__xss=1</script><img src=x onerror="window.__xss=1">[bad](javascript:alert(1))',
} as const;

export interface SnapshotSource {
  id: string;
  title: string;
  kind: string;
  origin: string;
  trust_tier: number;
  note: string | null;
  created_at: string;
  last_read_at: string;
  archived_at: string | null;
}

export interface SnapshotSourceRevision {
  id: string;
  source_id: string;
  revision_no: number;
  label: string;
  content: string;
  content_hash: string;
  created_at: string;
}

export interface SnapshotChunk {
  id: string;
  source_id: string;
  revision_id: string;
  ordinal: number;
  heading: string | null;
  locator: string;
  start_utf16: number;
  end_utf16: number;
  prefix: string;
  quote_exact: string;
  suffix: string;
  created_at: string;
}

export interface SnapshotConcept {
  id: string;
  name: string;
  origin: string;
  source_id: string | null;
  chunk_id: string | null;
  scheduler: 'fold-sm2e-1';
  state: 'new' | 'learning' | 'review' | 'relearning';
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_on: string | null;
  last_reviewed_at: string | null;
  created_at: string;
  archived_at: string | null;
}

export interface SnapshotCard {
  id: string;
  concept_id: string;
  session_id: string | null;
  kind: string;
  mode: 'ai' | 'self';
  status: 'draft' | 'active' | 'paused' | 'archived';
  paused_reason: string | null;
  current_revision_id: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface SnapshotCardRevision {
  id: string;
  card_id: string;
  revision_no: number;
  question: string;
  answer: string;
  evidence_chunk_id: string | null;
  evidence_excerpt: string;
  exercise_origin: 'source_exact' | 'adapted' | 'generated' | 'unspecified';
  origin_note: string | null;
  created_at: string;
}

export interface SnapshotSession {
  id: string;
  parent_id: string | null;
  fork_message_id: string | null;
  fork_chunk_id: string | null;
  fork_exact: string | null;
  concept_id: string | null;
  kind: 'root' | 'fork';
  intent: 'learn' | 'review' | 'unspecified';
  depth: number;
  parent_anchor: string | null;
  seed_name: string;
  summary: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface SnapshotMessage {
  id: string;
  session_id: string;
  ordinal: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  cites: string;
  meta: string;
  status: 'complete' | 'streaming' | 'failed';
  error: string | null;
  created_at: string;
}

export interface SnapshotSetting {
  key: string;
  value: string;
  updated_at: string;
}

export interface FoldExportSnapshot {
  format: 'fold-export/1';
  exportedAt: string;
  appVersion: string;
  scheduler: 'fold-sm2e-1';
  note: string;
  counts: {
    attempts: number;
    cardRevisions: number;
    cards: number;
    chunks: number;
    concepts: number;
    dailyAssignments: number;
    messages: number;
    reviews: number;
    sessions: number;
    sourceRevisions: number;
    sources: number;
  };
  data: {
    attempts: Record<string, unknown>[];
    cardRevisions: SnapshotCardRevision[];
    cards: SnapshotCard[];
    chunks: SnapshotChunk[];
    concepts: SnapshotConcept[];
    dailyAssignments: Record<string, unknown>[];
    messages: SnapshotMessage[];
    objections: Record<string, unknown>[];
    reviews: Record<string, unknown>[];
    sessions: SnapshotSession[];
    settings: SnapshotSetting[];
    sourceRevisions: SnapshotSourceRevision[];
    sources: SnapshotSource[];
  };
}

const DEFAULT_TS = '2026-11-15T03:33:51Z';

function buildDefaultSettings(theme: 'paper' | 'ink' = 'paper'): SnapshotSetting[] {
  return [
    { key: 'app.onboarded', value: '1', updated_at: DEFAULT_TS },
    { key: 'study.daily_new', value: '10', updated_at: DEFAULT_TS },
    { key: 'study.daily_review', value: '50', updated_at: DEFAULT_TS },
    { key: 'study.timezone', value: 'Asia/Shanghai', updated_at: DEFAULT_TS },
    { key: 'ui.theme', value: theme, updated_at: DEFAULT_TS },
  ];
}

function finalizeSnapshot(data: FoldExportSnapshot['data']): FoldExportSnapshot {
  return {
    format: 'fold-export/1',
    exportedAt: '2026-11-20T00:00:00Z',
    appVersion: '0.1.0',
    scheduler: 'fold-sm2e-1',
    note: '这是学习数据的结构与历史快照，不包含原始 PDF/图片附件，也不是完整材料备份。API 密钥不会导出。',
    counts: {
      attempts: data.attempts.length,
      cardRevisions: data.cardRevisions.length,
      cards: data.cards.length,
      chunks: data.chunks.length,
      concepts: data.concepts.length,
      dailyAssignments: data.dailyAssignments.length,
      messages: data.messages.length,
      reviews: data.reviews.length,
      sessions: data.sessions.length,
      sourceRevisions: data.sourceRevisions.length,
      sources: data.sources.length,
    },
    data,
  };
}

/**
 * Clean onboarded `fold-export/1` snapshot with 1 active source, 1 new concept, and 1 active AI card.
 */
export function createBaseSnapshot(options?: {
  theme?: 'paper' | 'ink';
  dueOn?: string | null;
}): FoldExportSnapshot {
  const quote = '登记完成后从蓝色盒移入绿色盒。';
  const content = `# 材料 A · 青石镇档案室\n\n青石镇档案室规定：蓝色盒存放待登记条目，绿色盒存放已登记条目。管理员先核对编号，再将条目登记，${quote}每日最多处理十个新条目。`;
  const start = content.indexOf(quote);
  const end = start + quote.length;

  return finalizeSnapshot({
    attempts: [],
    dailyAssignments: [],
    objections: [],
    reviews: [],
    sessions: [],
    messages: [],
    settings: buildDefaultSettings(options?.theme ?? 'paper'),
    sources: [
      {
        id: 'src_base_a',
        title: '青石镇档案室',
        kind: 'md',
        origin: 'import',
        trust_tier: 1,
        note: '基础归档材料',
        created_at: DEFAULT_TS,
        last_read_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    sourceRevisions: [
      {
        id: 'rev_base_a_1',
        source_id: 'src_base_a',
        revision_no: 1,
        label: '版本 1',
        content,
        content_hash: 'hash_base_a_1',
        created_at: DEFAULT_TS,
      },
    ],
    chunks: [
      {
        id: 'chk_base_a_1',
        source_id: 'src_base_a',
        revision_id: 'rev_base_a_1',
        ordinal: 0,
        heading: '材料 A · 青石镇档案室',
        locator: '§材料 A · 青石镇档案室 · 第 1 段',
        start_utf16: start,
        end_utf16: end,
        prefix: content.slice(0, start),
        quote_exact: quote,
        suffix: content.slice(end),
        created_at: DEFAULT_TS,
      },
    ],
    concepts: [
      {
        id: 'con_base_1',
        name: '条目移入绿色盒的条件',
        origin: 'user_selected',
        source_id: 'src_base_a',
        chunk_id: 'chk_base_a_1',
        scheduler: 'fold-sm2e-1',
        state: 'new',
        ease: 2.5,
        interval_days: 0,
        reps: 0,
        lapses: 0,
        due_on: options?.dueOn ?? null,
        last_reviewed_at: null,
        created_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    cards: [
      {
        id: 'crd_base_1',
        concept_id: 'con_base_1',
        session_id: null,
        kind: 'recall',
        mode: 'ai',
        status: 'active',
        paused_reason: null,
        current_revision_id: 'crv_base_1',
        created_at: DEFAULT_TS,
        updated_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    cardRevisions: [
      {
        id: 'crv_base_1',
        card_id: 'crd_base_1',
        revision_no: 1,
        question: '条目何时从蓝色盒移入绿色盒？',
        answer: '登记完成后。',
        evidence_chunk_id: 'chk_base_a_1',
        evidence_excerpt: quote,
        exercise_origin: 'generated',
        origin_note: '由模型根据原文新编',
        created_at: DEFAULT_TS,
      },
    ],
  });
}

/**
 * Snapshot containing `count` due concepts (`state: 'review'`, `due_on: '2020-01-01'`)
 * so Review queue immediately surfaces due tasks regardless of wall-clock date/timezone.
 */
export function createDueReviewSnapshot(options?: {
  count?: number;
  dueOn?: string;
  mode?: 'ai' | 'self';
  theme?: 'paper' | 'ink';
}): FoldExportSnapshot {
  const count = options?.count ?? 2;
  const dueOn = options?.dueOn ?? '2020-01-01';
  const mode = options?.mode ?? 'ai';
  const quote = '登记完成后从蓝色盒移入绿色盒。';
  const content = `# 青石镇档案室\n\n管理员先核对编号，再将条目登记，${quote}每日最多处理十个新条目。`;
  const start = content.indexOf(quote);
  const end = start + quote.length;

  const concepts: SnapshotConcept[] = [];
  const cards: SnapshotCard[] = [];
  const cardRevisions: SnapshotCardRevision[] = [];

  for (let i = 1; i <= count; i++) {
    const conceptId = `con_due_${i}`;
    const cardId = `crd_due_${i}`;
    const revId = `crv_due_${i}`;
    concepts.push({
      id: conceptId,
      name: `到期概念 ${i}`,
      origin: 'user_selected',
      source_id: 'src_due_1',
      chunk_id: 'chk_due_1',
      scheduler: 'fold-sm2e-1',
      state: 'review',
      ease: 2.5,
      interval_days: 3,
      reps: 2,
      lapses: 0,
      due_on: dueOn,
      last_reviewed_at: '2020-01-01T00:00:00Z',
      created_at: DEFAULT_TS,
      archived_at: null,
    });
    cards.push({
      id: cardId,
      concept_id: conceptId,
      session_id: null,
      kind: 'recall',
      mode,
      status: 'active',
      paused_reason: null,
      current_revision_id: revId,
      created_at: DEFAULT_TS,
      updated_at: DEFAULT_TS,
      archived_at: null,
    });
    cardRevisions.push({
      id: revId,
      card_id: cardId,
      revision_no: 1,
      question: `到期复习题 ${i}：条目何时从蓝色盒移入绿色盒？`,
      answer: '登记完成后。',
      evidence_chunk_id: mode === 'ai' ? 'chk_due_1' : null,
      evidence_excerpt: mode === 'ai' ? quote : '',
      exercise_origin: mode === 'ai' ? 'generated' : 'unspecified',
      origin_note: mode === 'ai' ? '验收卡 · 到期复习' : '手写自评卡',
      created_at: DEFAULT_TS,
    });
  }

  return finalizeSnapshot({
    attempts: [],
    dailyAssignments: [],
    objections: [],
    reviews: [],
    sessions: [],
    messages: [],
    settings: buildDefaultSettings(options?.theme ?? 'paper'),
    sources: [
      {
        id: 'src_due_1',
        title: '青石镇档案室',
        kind: 'md',
        origin: 'import',
        trust_tier: 1,
        note: '到期复习夹具',
        created_at: DEFAULT_TS,
        last_read_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    sourceRevisions: [
      {
        id: 'rev_due_1',
        source_id: 'src_due_1',
        revision_no: 1,
        label: '版本 1',
        content,
        content_hash: 'hash_due_1',
        created_at: DEFAULT_TS,
      },
    ],
    chunks: [
      {
        id: 'chk_due_1',
        source_id: 'src_due_1',
        revision_id: 'rev_due_1',
        ordinal: 0,
        heading: '青石镇档案室',
        locator: '§青石镇档案室 · 第 1 段',
        start_utf16: start,
        end_utf16: end,
        prefix: content.slice(0, start),
        quote_exact: quote,
        suffix: content.slice(end),
        created_at: DEFAULT_TS,
      },
    ],
    concepts,
    cards,
    cardRevisions,
  });
}

/**
 * Snapshot with Material A having R1, R2, R3 and Material B having R1.
 * Card `crd_r1_pinned` is bound to `chk_a_r1` on R1 (testing A01, A02, A03).
 */
export function createMultiRevisionSnapshot(): FoldExportSnapshot {
  const quoteR1 = '登记完成后从蓝色盒移入绿色盒。';
  const r1Content = `# 材料 A · 青石镇档案室\n\n管理员先核对编号，再将条目登记，${quoteR1}每日最多处理十个新条目。`;
  const r2Content = `# 材料 A · 青石镇档案室（修订）\n\n管理员先登记，再由第二位管理员核对编号。每日最多处理八个新条目。`;
  const r3Content = `# 材料 A · 青石镇档案室（第三版）\n\n蓝色盒与绿色盒改为双人复核，每日最多处理六个新条目。`;
  const bContent = `# 材料 B · 白塔镇档案室\n\n白塔镇档案室规定：绿色盒存放待登记条目，蓝色盒存放已登记条目。`;

  const r1Start = r1Content.indexOf(quoteR1);
  const r1End = r1Start + quoteR1.length;

  return finalizeSnapshot({
    attempts: [],
    dailyAssignments: [],
    objections: [],
    reviews: [],
    sessions: [],
    messages: [],
    settings: buildDefaultSettings('paper'),
    sources: [
      {
        id: 'src_multi_a',
        title: '青石镇档案室',
        kind: 'md',
        origin: 'import',
        trust_tier: 1,
        note: '多版本材料 A',
        created_at: DEFAULT_TS,
        last_read_at: '2026-11-15T04:00:00Z',
        archived_at: null,
      },
      {
        id: 'src_multi_b',
        title: '白塔镇档案室',
        kind: 'md',
        origin: 'import',
        trust_tier: 1,
        note: '同名隔离材料 B',
        created_at: DEFAULT_TS,
        last_read_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    sourceRevisions: [
      {
        id: 'rev_multi_a_1',
        source_id: 'src_multi_a',
        revision_no: 1,
        label: '版本 1',
        content: r1Content,
        content_hash: 'hash_multi_a_1',
        created_at: '2026-11-15T03:00:00Z',
      },
      {
        id: 'rev_multi_a_2',
        source_id: 'src_multi_a',
        revision_no: 2,
        label: '版本 2 · 规则变更',
        content: r2Content,
        content_hash: 'hash_multi_a_2',
        created_at: '2026-11-15T03:30:00Z',
      },
      {
        id: 'rev_multi_a_3',
        source_id: 'src_multi_a',
        revision_no: 3,
        label: '版本 3 · 最新',
        content: r3Content,
        content_hash: 'hash_multi_a_3',
        created_at: '2026-11-15T04:00:00Z',
      },
      {
        id: 'rev_multi_b_1',
        source_id: 'src_multi_b',
        revision_no: 1,
        label: '版本 1',
        content: bContent,
        content_hash: 'hash_multi_b_1',
        created_at: DEFAULT_TS,
      },
    ],
    chunks: [
      {
        id: 'chk_a_r1',
        source_id: 'src_multi_a',
        revision_id: 'rev_multi_a_1',
        ordinal: 0,
        heading: '材料 A · 青石镇档案室',
        locator: '§材料 A · 青石镇档案室 · 第 1 段',
        start_utf16: r1Start,
        end_utf16: r1End,
        prefix: r1Content.slice(0, r1Start),
        quote_exact: quoteR1,
        suffix: r1Content.slice(r1End),
        created_at: '2026-11-15T03:00:00Z',
      },
      {
        id: 'chk_a_r3',
        source_id: 'src_multi_a',
        revision_id: 'rev_multi_a_3',
        ordinal: 0,
        heading: '材料 A · 青石镇档案室（第三版）',
        locator: '§材料 A · 青石镇档案室（第三版） · 第 1 段',
        start_utf16: 22,
        end_utf16: 50,
        prefix: '# 材料 A · 青石镇档案室（第三版）\n\n',
        quote_exact: '蓝色盒与绿色盒改为双人复核，每日最多处理六个新条目。',
        suffix: '',
        created_at: '2026-11-15T04:00:00Z',
      },
      {
        id: 'chk_b_r1',
        source_id: 'src_multi_b',
        revision_id: 'rev_multi_b_1',
        ordinal: 0,
        heading: '材料 B · 白塔镇档案室',
        locator: '§材料 B · 白塔镇档案室 · 第 1 段',
        start_utf16: 17,
        end_utf16: 53,
        prefix: '# 材料 B · 白塔镇档案室\n\n',
        quote_exact: '白塔镇档案室规定：绿色盒存放待登记条目，蓝色盒存放已登记条目。',
        suffix: '',
        created_at: DEFAULT_TS,
      },
    ],
    concepts: [
      {
        id: 'con_r1_pinned',
        name: '版本 1 锚定概念',
        origin: 'user_selected',
        source_id: 'src_multi_a',
        chunk_id: 'chk_a_r1',
        scheduler: 'fold-sm2e-1',
        state: 'review',
        ease: 2.5,
        interval_days: 1,
        reps: 1,
        lapses: 0,
        due_on: '2099-12-31',
        last_reviewed_at: DEFAULT_TS,
        created_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    cards: [
      {
        id: 'crd_r1_pinned',
        concept_id: 'con_r1_pinned',
        session_id: null,
        kind: 'recall',
        mode: 'ai',
        status: 'active',
        paused_reason: null,
        current_revision_id: 'crv_r1_pinned',
        created_at: DEFAULT_TS,
        updated_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    cardRevisions: [
      {
        id: 'crv_r1_pinned',
        card_id: 'crd_r1_pinned',
        revision_no: 1,
        question: '在材料 A 的版本 1 中，条目何时从蓝色盒移入绿色盒？',
        answer: '登记完成后。',
        evidence_chunk_id: 'chk_a_r1',
        evidence_excerpt: quoteR1,
        exercise_origin: 'generated',
        origin_note: '绑定版本 1',
        created_at: DEFAULT_TS,
      },
    ],
  });
}

/**
 * Snapshot containing a concept in `state: 'relearning'` with `reps: 0` and `lapses: 1`
 * (verifying R3-03 / A18: `relearning` belongs to `review` queue, never `new`).
 */
export function createRelearningSnapshot(dueOn = '2020-01-01'): FoldExportSnapshot {
  const base = createDueReviewSnapshot({ count: 1, dueOn, mode: 'ai' });
  base.data.concepts[0] = {
    ...base.data.concepts[0],
    id: 'con_relearning_1',
    name: '重学队列概念（reps=0, lapses=1）',
    state: 'relearning',
    ease: 2.3,
    interval_days: 1,
    reps: 0,
    lapses: 1,
    due_on: dueOn,
  };
  base.data.cards[0] = {
    ...base.data.cards[0],
    id: 'crd_relearning_1',
    concept_id: 'con_relearning_1',
    current_revision_id: 'crv_relearning_1',
  };
  base.data.cardRevisions[0] = {
    ...base.data.cardRevisions[0],
    id: 'crv_relearning_1',
    card_id: 'crd_relearning_1',
    question: '重学概念测试：条目何时从蓝色盒移入绿色盒？',
  };
  return base;
}

/**
 * Snapshot containing XSS / prompt-injection payloads across source content,
 * session message, concept name, and card question/answer (verifying A25).
 */
export function createMaliciousSnapshot(): FoldExportSnapshot {
  const xss = CUSTOM_MATERIALS.xssPayload;
  const content = `# 安全测试材料\n\n正文片段：${xss}。正常说明文字用于核对渲染安全。`;
  const start = content.indexOf(xss);
  const end = start + xss.length;

  return finalizeSnapshot({
    attempts: [],
    dailyAssignments: [],
    objections: [],
    reviews: [],
    settings: buildDefaultSettings('paper'),
    sources: [
      {
        id: 'src_xss_1',
        title: `XSS 材料 ${xss}`,
        kind: 'md',
        origin: 'import',
        trust_tier: 1,
        note: xss,
        created_at: DEFAULT_TS,
        last_read_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    sourceRevisions: [
      {
        id: 'rev_xss_1',
        source_id: 'src_xss_1',
        revision_no: 1,
        label: '版本 1',
        content,
        content_hash: 'hash_xss_1',
        created_at: DEFAULT_TS,
      },
    ],
    chunks: [
      {
        id: 'chk_xss_1',
        source_id: 'src_xss_1',
        revision_id: 'rev_xss_1',
        ordinal: 0,
        heading: '安全测试材料',
        locator: '§安全测试材料 · 第 1 段',
        start_utf16: start,
        end_utf16: end,
        prefix: content.slice(0, start),
        quote_exact: xss,
        suffix: content.slice(end),
        created_at: DEFAULT_TS,
      },
    ],
    concepts: [
      {
        id: 'con_xss_1',
        name: `XSS 概念 ${xss}`,
        origin: 'user_selected',
        source_id: 'src_xss_1',
        chunk_id: 'chk_xss_1',
        scheduler: 'fold-sm2e-1',
        state: 'review',
        ease: 2.5,
        interval_days: 1,
        reps: 1,
        lapses: 0,
        due_on: '2020-01-01',
        last_reviewed_at: DEFAULT_TS,
        created_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    cards: [
      {
        id: 'crd_xss_1',
        concept_id: 'con_xss_1',
        session_id: 'ses_xss_1',
        kind: 'recall',
        mode: 'ai',
        status: 'active',
        paused_reason: null,
        current_revision_id: 'crv_xss_1',
        created_at: DEFAULT_TS,
        updated_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    cardRevisions: [
      {
        id: 'crv_xss_1',
        card_id: 'crd_xss_1',
        revision_no: 1,
        question: `请识别潜在注入内容：${xss}`,
        answer: `安全转义输出：${xss}`,
        evidence_chunk_id: 'chk_xss_1',
        evidence_excerpt: xss,
        exercise_origin: 'generated',
        origin_note: 'XSS 防护验收',
        created_at: DEFAULT_TS,
      },
    ],
    sessions: [
      {
        id: 'ses_xss_1',
        parent_id: null,
        fork_message_id: null,
        fork_chunk_id: 'chk_xss_1',
        fork_exact: xss,
        concept_id: 'con_xss_1',
        kind: 'root',
        intent: 'learn',
        depth: 0,
        parent_anchor: null,
        seed_name: 'XSS 线索检查',
        summary: null,
        created_at: DEFAULT_TS,
        updated_at: DEFAULT_TS,
        archived_at: null,
      },
    ],
    messages: [
      {
        id: 'msg_xss_1',
        session_id: 'ses_xss_1',
        ordinal: 0,
        role: 'user',
        content: '请解释这段文本。',
        cites: '[]',
        meta: '{}',
        status: 'complete',
        error: null,
        created_at: DEFAULT_TS,
      },
      {
        id: 'msg_xss_2',
        session_id: 'ses_xss_1',
        ordinal: 1,
        role: 'assistant',
        content: `已拦截脚本：${xss}`,
        cites: '[]',
        meta: '{}',
        status: 'complete',
        error: null,
        created_at: DEFAULT_TS,
      },
    ],
  });
}

export const MALFORMED_JSON_FIXTURES = {
  invalidSyntax: '{ "format": "fold-export/1", "data": [unclosed',
  wrongFormat: JSON.stringify({
    format: 'unknown-export/99',
    exportedAt: '2026-11-20T00:00:00Z',
    scheduler: 'fold-sm2e-1',
    data: {},
  }),
  missingData: JSON.stringify({
    format: 'fold-export/1',
    exportedAt: '2026-11-20T00:00:00Z',
    scheduler: 'fold-sm2e-1',
  }),
} as const;
