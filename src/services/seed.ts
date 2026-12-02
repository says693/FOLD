import { addDaysIso, getLocalDateKey, SCHEDULER_ID } from '../domain/scheduler';
import { contextAround, sha256Hex, splitSourceBlocks } from '../domain/source';
import type {
  CardRecord,
  CardRevisionRecord,
  ChunkRecord,
  ConceptRecord,
  FoldDatabaseState,
  MessageRecord,
  ReviewRecord,
  SessionRecord,
  SourceRecord,
  SourceRevisionRecord,
} from '../domain/types';
import { createEmptyState, type FoldRepository } from './storage';

const DEMO_A_V1 =
  '# 材料 A · 青石镇档案室\n\n青石镇档案室规定：蓝色盒存放待登记条目，绿色盒存放已登记条目。管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。每日最多处理十个新条目。引用一段记录不等于核实了整份记录。\n\n## 登记流程\n\n管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。';

const DEMO_A_V2 =
  '# 材料 A · 青石镇档案室（修订）\n\n青石镇档案室规定：蓝色盒存放待登记条目，绿色盒存放已登记条目。管理员先登记，再由第二位管理员核对编号。每日最多处理八个新条目。';

const DEMO_B_V1 =
  '# 材料 B · 白塔镇档案室\n\n白塔镇档案室规定：绿色盒存放待登记条目，蓝色盒存放已登记条目。管理员先核对编号，再将条目登记。引用一段记录不等于核实了整份记录。';

const DEMO_ESSAY =
  '# 夜读：为什么间隔复习有效\n\n主动回忆要求大脑在不看答案的情况下重建提取路径，而间隔重复把每一次回忆安排在遗忘临界点附近。\n\n只靠反复重读会产生“熟悉感幻觉”，看似看懂了，一合上书却无法组织出完整步骤。';

function buildChunks(
  sourceId: string,
  revisionId: string,
  content: string,
  prefixId: string,
  createdAt: string,
): ChunkRecord[] {
  return splitSourceBlocks(content).map((block, idx) => {
    const around = contextAround(content, block.start, block.end);
    return {
      id: `${prefixId}_${idx + 1}`,
      sourceId,
      revisionId,
      ordinal: block.ordinal,
      heading: block.heading,
      locator: block.locator,
      quoteExact: block.text,
      prefix: around.prefix,
      suffix: around.suffix,
      startUtf16: block.start,
      endUtf16: block.end,
      createdAt,
    };
  });
}

export function buildDemoDatabaseState(now = new Date(), timezone = 'Asia/Shanghai'): FoldDatabaseState {
  const base = createEmptyState(timezone);
  const today = getLocalDateKey(timezone, now);
  const nowIso = now.toISOString();

  const sources: SourceRecord[] = [
    {
      id: 'src_demo_a',
      title: '青石镇档案室',
      kind: 'md',
      origin: 'sample',
      trustTier: 0,
      note: '示例材料 A，包含两个修订版本，演示旧卡片锚点不会因新修订失真。',
      createdAt: nowIso,
      lastReadAt: nowIso,
      archivedAt: null,
    },
    {
      id: 'src_demo_b',
      title: '白塔镇档案室',
      kind: 'md',
      origin: 'sample',
      trustTier: 0,
      note: '示例材料 B，颜色规则与材料 A 相反，演示同名词条不串书。',
      createdAt: nowIso,
      lastReadAt: nowIso,
      archivedAt: null,
    },
    {
      id: 'src_demo_essay',
      title: '夜读：为什么间隔复习有效',
      kind: 'md',
      origin: 'sample',
      trustTier: 0,
      note: '示例短文，用于演示阅读分叉与主动回忆。',
      createdAt: nowIso,
      lastReadAt: nowIso,
      archivedAt: null,
    },
  ];

  const sourceRevisions: SourceRevisionRecord[] = [
    {
      id: 'rev_demo_a_1',
      sourceId: 'src_demo_a',
      revisionNo: 1,
      content: DEMO_A_V1,
      contentHash: sha256Hex(DEMO_A_V1),
      label: '版本 1',
      createdAt: nowIso,
    },
    {
      id: 'rev_demo_a_2',
      sourceId: 'src_demo_a',
      revisionNo: 2,
      content: DEMO_A_V2,
      contentHash: sha256Hex(DEMO_A_V2),
      label: '版本 2 · 规则修订',
      createdAt: nowIso,
    },
    {
      id: 'rev_demo_b_1',
      sourceId: 'src_demo_b',
      revisionNo: 1,
      content: DEMO_B_V1,
      contentHash: sha256Hex(DEMO_B_V1),
      label: '版本 1',
      createdAt: nowIso,
    },
    {
      id: 'rev_demo_essay_1',
      sourceId: 'src_demo_essay',
      revisionNo: 1,
      content: DEMO_ESSAY,
      contentHash: sha256Hex(DEMO_ESSAY),
      label: '初版',
      createdAt: nowIso,
    },
  ];

  const chunksA1 = buildChunks('src_demo_a', 'rev_demo_a_1', DEMO_A_V1, 'chk_demo_a1', nowIso);
  const chunksA2 = buildChunks('src_demo_a', 'rev_demo_a_2', DEMO_A_V2, 'chk_demo_a2', nowIso);
  const chunksB1 = buildChunks('src_demo_b', 'rev_demo_b_1', DEMO_B_V1, 'chk_demo_b1', nowIso);
  const chunksE1 = buildChunks('src_demo_essay', 'rev_demo_essay_1', DEMO_ESSAY, 'chk_demo_e1', nowIso);

  const chunkA1Body = chunksA1.find((c) => c.quoteExact.includes('登记完成后从蓝色盒移入绿色盒')) ?? chunksA1[0];
  const chunkB1Body = chunksB1.find((c) => c.quoteExact.includes('绿色盒存放待登记条目')) ?? chunksB1[0];
  const chunkE1Body = chunksE1.find((c) => c.quoteExact.includes('主动回忆')) ?? chunksE1[0];

  const concepts: ConceptRecord[] = [
    {
      id: 'con_demo_1',
      sourceId: 'src_demo_a',
      chunkId: chunkA1Body.id,
      name: '青石镇移盒时点',
      origin: 'user_selected',
      state: 'review',
      ease: 2.5,
      intervalDays: 1,
      reps: 1,
      lapses: 0,
      dueOn: today,
      lastReviewedAt: addDaysIso(today, -1) + 'T09:00:00Z',
      scheduler: SCHEDULER_ID,
      createdAt: nowIso,
      archivedAt: null,
    },
    {
      id: 'con_demo_2',
      sourceId: 'src_demo_b',
      chunkId: chunkB1Body.id,
      name: '白塔镇待登记盒颜色',
      origin: 'user_selected',
      state: 'new',
      ease: 2.5,
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      dueOn: null,
      lastReviewedAt: null,
      scheduler: SCHEDULER_ID,
      createdAt: nowIso,
      archivedAt: null,
    },
    {
      id: 'con_demo_3',
      sourceId: 'src_demo_essay',
      chunkId: chunkE1Body.id,
      name: '主动回忆与熟悉感幻觉',
      origin: 'user_selected',
      state: 'new',
      ease: 2.5,
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      dueOn: null,
      lastReviewedAt: null,
      scheduler: SCHEDULER_ID,
      createdAt: nowIso,
      archivedAt: null,
    },
  ];

  const cards: CardRecord[] = [
    {
      id: 'crd_demo_1',
      conceptId: 'con_demo_1',
      sessionId: 'ses_demo_fork',
      kind: 'recall',
      status: 'active',
      mode: 'ai',
      currentRevisionId: 'crv_demo_1',
      pausedReason: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      archivedAt: null,
    },
    {
      id: 'crd_demo_2',
      conceptId: 'con_demo_2',
      sessionId: null,
      kind: 'recall',
      status: 'active',
      mode: 'self',
      currentRevisionId: 'crv_demo_2',
      pausedReason: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      archivedAt: null,
    },
    {
      id: 'crd_demo_3',
      conceptId: 'con_demo_3',
      sessionId: null,
      kind: 'recall',
      status: 'draft',
      mode: 'ai',
      currentRevisionId: 'crv_demo_3',
      pausedReason: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      archivedAt: null,
    },
  ];

  const cardRevisions: CardRevisionRecord[] = [
    {
      id: 'crv_demo_1',
      cardId: 'crd_demo_1',
      revisionNo: 1,
      question: '在材料 A 的版本 1 中，条目何时从蓝色盒移入绿色盒？',
      answer: '登记完成后。管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。',
      evidenceChunkId: chunkA1Body.id,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: '演示样例（绑定版本 1）',
      createdAt: nowIso,
    },
    {
      id: 'crv_demo_2',
      cardId: 'crd_demo_2',
      revisionNo: 1,
      question: '在白塔镇档案室中，哪种颜色的盒子存放待登记条目？',
      answer: '绿色盒。白塔镇档案室规定绿色盒存放待登记条目，蓝色盒存放已登记条目。',
      evidenceChunkId: chunkB1Body.id,
      evidenceExcerpt: '绿色盒存放待登记条目，蓝色盒存放已登记条目。',
      exerciseOrigin: 'adapted',
      originNote: '对比材料 A/B',
      createdAt: nowIso,
    },
    {
      id: 'crv_demo_3',
      cardId: 'crd_demo_3',
      revisionNo: 1,
      question: '为什么单纯反复重读容易让人误以为已经掌握？',
      answer: '反复重读会产生“熟悉感幻觉”，只有主动回忆才能检验大脑是否能独立重建提取路径。',
      evidenceChunkId: chunkE1Body.id,
      evidenceExcerpt: '主动回忆要求大脑在不看答案的情况下重建提取路径',
      exerciseOrigin: 'generated',
      originNote: '夜读摘要草稿',
      createdAt: nowIso,
    },
  ];

  const sessions: SessionRecord[] = [
    {
      id: 'ses_demo_root',
      parentId: null,
      forkMessageId: null,
      forkChunkId: chunkA1Body.id,
      forkExact: chunkA1Body.quoteExact,
      seedName: '青石镇档案室 · 规则梳理',
      conceptId: 'con_demo_1',
      kind: 'root',
      intent: 'learn',
      summary: '梳理版本 1 的编号核对与移盒顺序。',
      depth: 0,
      parentAnchor: null,
      archivedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'ses_demo_fork',
      parentId: 'ses_demo_root',
      forkMessageId: 'msg_demo_2',
      forkChunkId: chunkA1Body.id,
      forkExact: '登记完成后从蓝色盒移入绿色盒。',
      seedName: '分叉 · 移盒的严格时点',
      conceptId: 'con_demo_1',
      kind: 'fork',
      intent: 'review',
      summary: '区分“核对编号之后”与“登记完成后”的先后边界。',
      depth: 1,
      parentAnchor: '核对编号之后必须再完成登记，才能移入绿色盒。',
      archivedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const messages: MessageRecord[] = [
    {
      id: 'msg_demo_1',
      sessionId: 'ses_demo_root',
      ordinal: 1,
      role: 'user',
      content: '版本 1 里核对编号和移盒子是什么顺序？',
      status: 'complete',
      error: null,
      cites: [chunkA1Body.id],
      meta: {},
      createdAt: nowIso,
    },
    {
      id: 'msg_demo_2',
      sessionId: 'ses_demo_root',
      ordinal: 2,
      role: 'assistant',
      content: '先核对编号，再将条目登记；只有在“登记完成后”才从蓝色盒移入绿色盒。',
      status: 'complete',
      error: null,
      cites: [chunkA1Body.id],
      meta: {},
      createdAt: nowIso,
    },
  ];

  const reviews: ReviewRecord[] = [
    {
      id: 'rev_demo_hist_1',
      attemptId: 'att_demo_hist_1',
      conceptId: 'con_demo_1',
      cardId: 'crd_demo_1',
      revisionId: 'crv_demo_1',
      grade: 2,
      mode: 'self',
      scheduler: SCHEDULER_ID,
      localDate: addDaysIso(today, -1),
      stateBefore: JSON.stringify({ state: 'new', ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, dueOn: null }),
      stateAfter: JSON.stringify({ state: 'review', ease: 2.5, intervalDays: 1, reps: 1, lapses: 0, dueOn: today }),
      reviewedAt: `${addDaysIso(today, -1)}T09:00:00Z`,
    },
  ];

  return {
    ...base,
    onboarded: true,
    sampleLoaded: true,
    study: {
      ...base.study,
      demoMode: true,
      onboarded: true,
    },
    sources,
    sourceRevisions,
    chunks: [...chunksA1, ...chunksA2, ...chunksB1, ...chunksE1],
    concepts,
    cards,
    cardRevisions,
    sessions,
    messages,
    reviews,
  };
}

export async function seedDemoWorkspace(
  repo: FoldRepository,
  now = new Date(),
): Promise<void> {
  const settings = await repo.getStudySettings();
  const demoState = buildDemoDatabaseState(now, settings.timezone);
  demoState.study.theme = settings.theme;
  await repo.replaceStateForSeed(demoState);
}

export async function resetDemoWorkspace(repo: FoldRepository): Promise<void> {
  await repo.resetAll();
}
