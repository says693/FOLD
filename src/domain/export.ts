import { DEFAULT_DAILY_NEW, DEFAULT_DAILY_REVIEW, DEFAULT_TIMEZONE, SCHEDULER_ID } from './scheduler';
import { ankiField } from './source';
import { normalizeTags } from './batch-cards';
import {
  DomainError,
  type AttemptRecord,
  type CardMode,
  type CardRecord,
  type CardRevisionRecord,
  type CardStatus,
  type ChunkRecord,
  type ConceptRecord,
  type DailyAssignmentRecord,
  type ExerciseOrigin,
  type Feedback,
  type FoldDatabaseState,
  type FoldExportSnapshot,
  type FoldSettingEntry,
  type GuidedLessonRecord,
  type MessageRecord,
  type ObjectionRecord,
  type PracticeAnswer,
  type ProviderId,
  type ReviewGrade,
  type ReviewRecord,
  type ScheduleStateName,
  type SessionRecord,
  type SourceOrigin,
  type SourceRecord,
  type SourceRevisionRecord,
  type Verdict,
} from './types';

export const EXPORT_FORMAT = 'fold-export/1' as const;
export const EXPORT_NOTE =
  '这是学习数据的结构与历史快照，不包含原始 PDF/图片附件，也不是完整材料备份。API 密钥不会导出。';

export function isSecretSettingKey(key: string): boolean {
  return /api[_-]?key|token|secret/i.test(key);
}

export function redactSecretText(text: string, knownSecret?: string): string {
  let result = text;
  const secret = knownSecret?.trim();
  if (secret && secret.length >= 4) result = result.split(secret).join('[密钥已隐藏]');
  result = result
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [密钥已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[密钥已隐藏]')
    .replace(/((?:api[_-]?key|token|secret)\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, '$1[密钥已隐藏]');
  return result;
}

function originLabel(origin: string): string {
  if (origin === 'source_exact') return '原题';
  if (origin === 'adapted') return '改编';
  if (origin === 'generated') return '新编';
  return '待核';
}

function statusLabel(status: string): string {
  if (status === 'active') return '启用';
  if (status === 'draft') return '草稿';
  if (status === 'paused') return '暂停';
  if (status === 'archived') return '归档';
  return '未知';
}

export interface AnkiExportRow {
  question: string;
  answer: string;
  evidenceExcerpt: string;
  exerciseOrigin: ExerciseOrigin | string;
  status: CardStatus | string;
  conceptName: string;
  sourceTitle: string | null;
  locator: string | null;
  revisionLabel: string | null;
  cardUpdatedAt: string;
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return encodeURIComponent(text).replace(/%[0-9A-F]{2}/gi, 'x').length;
}

export function serializeAnkiTsv(rows: AnkiExportRow[]): {
  content: string;
  rows: number;
  bytes: number;
} {
  const sorted = [...rows]
    .filter((row) => row.status !== 'archived')
    .sort((a, b) => {
      const byConcept = a.conceptName.localeCompare(b.conceptName, 'zh-CN');
      if (byConcept !== 0) return byConcept;
      return b.cardUpdatedAt.localeCompare(a.cardUpdatedAt);
    });

  let out = '#separator:tab\n#html:true\n';
  for (const row of sorted) {
    const sourceField = row.sourceTitle
      ? [
          `《${row.sourceTitle}》`,
          row.revisionLabel ?? '',
          row.locator ?? '',
          row.evidenceExcerpt,
        ]
          .filter((part) => part.trim().length > 0)
          .join(' · ')
      : '外部片段 / 来源未提供';

    const fields = [
      ankiField(row.question),
      ankiField(row.answer),
      ankiField(sourceField),
      originLabel(row.exerciseOrigin),
      statusLabel(row.status),
      ankiField(row.conceptName),
    ];
    out += `${fields.join('\t')}\n`;
  }

  return {
    content: out,
    rows: sorted.length,
    bytes: utf8ByteLength(out),
  };
}

function stripSecretsFromObject(obj: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (isSecretSettingKey(key)) continue;
    clean[key] = value;
  }
  return clean;
}

export function serializeJsonSnapshot(
  state: FoldDatabaseState,
  opts: {
    appVersion?: string;
    exportedAt?: string;
    extraSettings?: FoldSettingEntry[];
  } = {},
): FoldExportSnapshot {
  const exportedAt = opts.exportedAt ?? new Date().toISOString();
  const appVersion = opts.appVersion ?? '0.2.0';

  const baseSettings: FoldSettingEntry[] = [
    { key: 'app.onboarded', value: state.onboarded ? '1' : '0', updatedAt: exportedAt },
    { key: 'model.provider', value: state.modelMeta.provider, updatedAt: exportedAt },
    { key: 'model.base_url', value: state.modelMeta.baseUrl, updatedAt: exportedAt },
    { key: 'model.model', value: state.modelMeta.model, updatedAt: exportedAt },
    {
      key: 'model.temperature',
      value: String(state.modelMeta.temperature),
      updatedAt: exportedAt,
    },
    { key: 'study.daily_new', value: String(state.study.dailyNew), updatedAt: exportedAt },
    { key: 'study.daily_review', value: String(state.study.dailyReview), updatedAt: exportedAt },
    { key: 'study.timezone', value: state.study.timezone, updatedAt: exportedAt },
    { key: 'ui.theme', value: state.study.theme, updatedAt: exportedAt },
    { key: 'study.demo_mode', value: state.study.demoMode ? '1' : '0', updatedAt: exportedAt },
  ];

  const mergedSettings = new Map<string, FoldSettingEntry>();
  for (const entry of [...baseSettings, ...(opts.extraSettings ?? [])]) {
    if (isSecretSettingKey(entry.key)) continue;
    mergedSettings.set(entry.key, entry);
  }
  const settings = Array.from(mergedSettings.values()).sort((a, b) =>
    a.key.localeCompare(b.key),
  );

  const sources = state.sources.map((s) => ({ ...s }));
  const sourceRevisions = state.sourceRevisions.map((r) => ({ ...r }));
  const chunks = state.chunks.map((c) => ({ ...c }));
  const concepts = state.concepts.map((c) => ({ ...c }));
  const cards = state.cards.map((c) => ({ ...c, tags: normalizeTags(c.tags), mistakeNote: c.mistakeNote ?? null }));
  const cardRevisions = state.cardRevisions.map((r) => ({ ...r }));
  const sessions = state.sessions.map((s) => ({ ...s }));
  const messages = state.messages.map((m) => ({
    ...m,
    meta: stripSecretsFromObject(m.meta),
  }));
  const attempts = state.attempts.map((a) => ({
    ...a,
    aiError: typeof a.aiError === 'string' ? redactSecretText(a.aiError) : a.aiError,
  }));
  const reviews = state.reviews.map((r) => ({ ...r }));
  const dailyAssignments = state.dailyAssignments.map((d) => ({ ...d }));
  const objections = state.objections.map((o) => ({ ...o }));
  const guidedLessons = state.guidedLessons.map((l) => ({ ...l }));

  return {
    format: EXPORT_FORMAT,
    schemaVersion: EXPORT_FORMAT,
    exportedAt,
    appVersion,
    scheduler: SCHEDULER_ID,
    note: EXPORT_NOTE,
    counts: {
      sources: sources.length,
      sourceRevisions: sourceRevisions.length,
      chunks: chunks.length,
      concepts: concepts.length,
      cards: cards.length,
      cardRevisions: cardRevisions.length,
      sessions: sessions.length,
      messages: messages.length,
      attempts: attempts.length,
      reviews: reviews.length,
      dailyAssignments: dailyAssignments.length,
      guidedLessons: guidedLessons.length,
    },
    data: {
      sources,
      sourceRevisions,
      chunks,
      concepts,
      cards,
      cardRevisions,
      sessions,
      messages,
      attempts,
      reviews,
      dailyAssignments,
      objections,
      guidedLessons,
      settings,
    },
  };
}

function asObj(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function reqStr(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string') return val;
  }
  throw new DomainError('bad_snapshot_schema', `快照缺少必要字符串字段：${keys[0]}`);
}

function optStr(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string') return val;
    if (val === null) return null;
  }
  return null;
}

function optNum(obj: Record<string, unknown>, fallback: number, ...keys: string[]): number {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return fallback;
}

function optBool(obj: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
    if (val === 1 || val === '1') return true;
    if (val === 0 || val === '0') return false;
  }
  return false;
}

function parseJsonField<T>(val: unknown, fallback: T): T {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  if (val !== undefined && val !== null) return val as T;
  return fallback;
}

function asArray(obj: Record<string, unknown>, name: string): Record<string, unknown>[] {
  const val = obj[name];
  if (val === undefined) return [];
  if (!Array.isArray(val)) {
    throw new DomainError('bad_snapshot_schema', `快照字段 ${name} 必须是数组。`);
  }
  return val.map((item, idx) => {
    const row = asObj(item);
    if (!row) {
      throw new DomainError('bad_snapshot_schema', `快照 ${name}[${idx}] 格式无效。`);
    }
    return row;
  });
}

function reqArray(obj: Record<string, unknown>, name: string): Record<string, unknown>[] {
  if (!Array.isArray(obj[name])) {
    throw new DomainError('bad_snapshot_schema', `快照缺少必需数组字段：${name}`);
  }
  return asArray(obj, name);
}

const VALID_CARD_STATUS = new Set<CardStatus>(['draft', 'active', 'paused', 'archived']);
const VALID_SCHED_STATES = new Set<ScheduleStateName>([
  'new',
  'learning',
  'review',
  'relearning',
]);

export function validateAndParseJsonSnapshot(rawJson: string): FoldDatabaseState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new DomainError('bad_snapshot_json', '导入文件不是合法的 JSON 格式。');
  }
  const root = asObj(parsed);
  if (!root) {
    throw new DomainError('bad_snapshot_schema', '导入快照必须是 JSON 对象。');
  }
  const version = root.format ?? root.schemaVersion;
  if (version !== EXPORT_FORMAT) {
    throw new DomainError(
      'bad_snapshot_version',
      `不支持的快照版本：${String(version ?? '未知')}。仅支持 ${EXPORT_FORMAT}。`,
    );
  }
  const data = asObj(root.data);
  if (!data) {
    throw new DomainError('bad_snapshot_schema', '快照缺少 data 主体。');
  }

  const rawSources = reqArray(data, 'sources');
  const rawRevisions = Array.isArray(data.sourceRevisions)
    ? asArray(data, 'sourceRevisions')
    : Array.isArray(data.revisions)
      ? asArray(data, 'revisions')
      : (() => {
          throw new DomainError('bad_snapshot_schema', '快照缺少必需数组字段：sourceRevisions');
        })();
  const rawChunks = reqArray(data, 'chunks');
  const rawConcepts = reqArray(data, 'concepts');
  const rawCards = reqArray(data, 'cards');
  const rawCardRevisions = reqArray(data, 'cardRevisions');
  const rawSessions = reqArray(data, 'sessions');
  const rawMessages = reqArray(data, 'messages');
  const rawAttempts = asArray(data, 'attempts');
  const rawReviews = reqArray(data, 'reviews');
  const rawAssignments = asArray(data, 'dailyAssignments');
  const rawObjections = asArray(data, 'objections');
  const rawGuidedLessons = asArray(data, 'guidedLessons');
  const rawSettings = asArray(data, 'settings');

  const sources: SourceRecord[] = rawSources.map((r) => ({
    id: reqStr(r, 'id'),
    title: reqStr(r, 'title'),
    kind: optStr(r, 'kind') ?? 'md',
    origin: (optStr(r, 'origin') ?? 'import') as SourceOrigin,
    trustTier: Math.max(0, Math.min(2, Math.trunc(optNum(r, 1, 'trustTier', 'trust_tier')))) as
      | 0
      | 1
      | 2,
    note: optStr(r, 'note'),
    externalMeta: asObj(r.externalMeta) ? (r.externalMeta as SourceRecord['externalMeta']) : undefined,
    createdAt: reqStr(r, 'createdAt', 'created_at'),
    lastReadAt: optStr(r, 'lastReadAt', 'last_read_at'),
    archivedAt: optStr(r, 'archivedAt', 'archived_at'),
  }));

  const sourceIds = new Set(sources.map((s) => s.id));
  const sourceRevisions: SourceRevisionRecord[] = rawRevisions.map((r) => {
    const sourceId = reqStr(r, 'sourceId', 'source_id');
    if (!sourceIds.has(sourceId)) {
      throw new DomainError('bad_snapshot_schema', `修订引用了不存在的来源：${sourceId}`);
    }
    return {
      id: reqStr(r, 'id'),
      sourceId,
      revisionNo: optNum(r, 1, 'revisionNo', 'revision_no'),
      content: reqStr(r, 'content'),
      contentHash: optStr(r, 'contentHash', 'content_hash') ?? '',
      label: optStr(r, 'label'),
      createdAt: reqStr(r, 'createdAt', 'created_at'),
    };
  });

  const revisionIds = new Set(sourceRevisions.map((r) => r.id));
  const chunks: ChunkRecord[] = rawChunks.map((r) => {
    const sourceId = reqStr(r, 'sourceId', 'source_id');
    const revisionId = reqStr(r, 'revisionId', 'revision_id');
    if (!sourceIds.has(sourceId) || !revisionIds.has(revisionId)) {
      throw new DomainError('bad_snapshot_schema', `原文片段引用了不存在的来源或修订：${sourceId}/${revisionId}`);
    }
    return {
      id: reqStr(r, 'id'),
      sourceId,
      revisionId,
      ordinal: optNum(r, 1, 'ordinal'),
      heading: optStr(r, 'heading'),
      locator: optStr(r, 'locator'),
      quoteExact: reqStr(r, 'quoteExact', 'quote_exact'),
      prefix: optStr(r, 'prefix') ?? '',
      suffix: optStr(r, 'suffix') ?? '',
      startUtf16: optNum(r, 0, 'startUtf16', 'start_utf16'),
      endUtf16: optNum(r, 0, 'endUtf16', 'end_utf16'),
      createdAt: reqStr(r, 'createdAt', 'created_at'),
    };
  });

  const concepts: ConceptRecord[] = rawConcepts.map((r) => {
    const rawState = (optStr(r, 'state') ?? 'new') as ScheduleStateName;
    if (!VALID_SCHED_STATES.has(rawState)) {
      throw new DomainError('bad_snapshot_schema', `概念调度状态无效：${rawState}`);
    }
    return {
      id: reqStr(r, 'id'),
      sourceId: optStr(r, 'sourceId', 'source_id'),
      chunkId: optStr(r, 'chunkId', 'chunk_id'),
      name: reqStr(r, 'name'),
      origin: optStr(r, 'origin') ?? 'user_selected',
      state: rawState,
      ease: optNum(r, 2.5, 'ease'),
      intervalDays: optNum(r, 0, 'intervalDays', 'interval_days'),
      reps: optNum(r, 0, 'reps'),
      lapses: optNum(r, 0, 'lapses'),
      dueOn: optStr(r, 'dueOn', 'due_on'),
      lastReviewedAt: optStr(r, 'lastReviewedAt', 'last_reviewed_at'),
      scheduler: SCHEDULER_ID,
      createdAt: reqStr(r, 'createdAt', 'created_at'),
      archivedAt: optStr(r, 'archivedAt', 'archived_at'),
    };
  });

  const conceptIds = new Set(concepts.map((c) => c.id));
  const cards: CardRecord[] = rawCards.map((r) => {
    const conceptId = reqStr(r, 'conceptId', 'concept_id');
    if (!conceptIds.has(conceptId)) {
      throw new DomainError('bad_snapshot_schema', `卡片引用了不存在的概念：${conceptId}`);
    }
    const status = (optStr(r, 'status') ?? 'draft') as CardStatus;
    if (!VALID_CARD_STATUS.has(status)) {
      throw new DomainError('bad_snapshot_schema', `卡片状态无效：${status}`);
    }
    const mode = (optStr(r, 'mode') ?? 'ai') as CardMode;
    return {
      id: reqStr(r, 'id'),
      conceptId,
      sessionId: optStr(r, 'sessionId', 'session_id'),
      kind: (optStr(r, 'kind') === 'guided' ? 'guided' : 'recall'),
      status,
      mode: mode === 'self' ? 'self' : 'ai',
      currentRevisionId: optStr(r, 'currentRevisionId', 'current_revision_id'),
      pausedReason: optStr(r, 'pausedReason', 'paused_reason'),
      mistakeNote: optStr(r, 'mistakeNote', 'mistake_note'),
      guidedMeta: asObj(r.guidedMeta) ? (r.guidedMeta as unknown as CardRecord['guidedMeta']) : undefined,
      tags: normalizeTags(Array.isArray(r.tags) ? r.tags.filter((tag): tag is string => typeof tag === 'string') : []),
      createdAt: reqStr(r, 'createdAt', 'created_at'),
      updatedAt: reqStr(r, 'updatedAt', 'updated_at'),
      archivedAt: optStr(r, 'archivedAt', 'archived_at'),
    };
  });

  const cardIds = new Set(cards.map((c) => c.id));
  const cardRevisions: CardRevisionRecord[] = rawCardRevisions.map((r) => {
    const cardId = reqStr(r, 'cardId', 'card_id');
    if (!cardIds.has(cardId)) {
      throw new DomainError('bad_snapshot_schema', `卡片修订引用了不存在的卡片：${cardId}`);
    }
    return {
      id: reqStr(r, 'id'),
      cardId,
      revisionNo: optNum(r, 1, 'revisionNo', 'revision_no'),
      question: reqStr(r, 'question'),
      answer: reqStr(r, 'answer'),
      evidenceChunkId: optStr(r, 'evidenceChunkId', 'evidence_chunk_id'),
      evidenceExcerpt: optStr(r, 'evidenceExcerpt', 'evidence_excerpt') ?? '',
      exerciseOrigin: (optStr(r, 'exerciseOrigin', 'exercise_origin') ?? 'unspecified') as ExerciseOrigin,
      originNote: optStr(r, 'originNote', 'origin_note'),
      createdAt: reqStr(r, 'createdAt', 'created_at'),
    };
  });

  const sessions: SessionRecord[] = rawSessions.map((r) => ({
    id: reqStr(r, 'id'),
    parentId: optStr(r, 'parentId', 'parent_id'),
    forkMessageId: optStr(r, 'forkMessageId', 'fork_message_id'),
    forkChunkId: optStr(r, 'forkChunkId', 'fork_chunk_id'),
    forkExact: optStr(r, 'forkExact', 'fork_exact'),
    seedName: reqStr(r, 'seedName', 'seed_name'),
    conceptId: optStr(r, 'conceptId', 'concept_id'),
    kind: optStr(r, 'kind') ?? 'root',
    intent: (optStr(r, 'intent') ?? 'unspecified') as SessionRecord['intent'],
    summary: optStr(r, 'summary'),
    depth: optNum(r, 0, 'depth'),
    parentAnchor: optStr(r, 'parentAnchor', 'parent_anchor'),
    archivedAt: optStr(r, 'archivedAt', 'archived_at'),
    createdAt: reqStr(r, 'createdAt', 'created_at'),
    updatedAt: reqStr(r, 'updatedAt', 'updated_at'),
  }));

  const sessionIds = new Set(sessions.map((s) => s.id));
  const messages: MessageRecord[] = rawMessages.map((r) => {
    const sessionId = reqStr(r, 'sessionId', 'session_id');
    if (!sessionIds.has(sessionId)) {
      throw new DomainError('bad_snapshot_schema', `消息引用了不存在的会话：${sessionId}`);
    }
    return {
      id: reqStr(r, 'id'),
      sessionId,
      ordinal: optNum(r, 1, 'ordinal'),
      role: (optStr(r, 'role') ?? 'user') as MessageRecord['role'],
      content: optStr(r, 'content') ?? '',
      status: (optStr(r, 'status') ?? 'complete') as MessageRecord['status'],
      error: optStr(r, 'error'),
      cites: parseJsonField<string[]>(r.cites, []),
      meta: stripSecretsFromObject(parseJsonField<Record<string, unknown>>(r.meta, {})),
      createdAt: reqStr(r, 'createdAt', 'created_at'),
    };
  });

  const attempts: AttemptRecord[] = rawAttempts.map((r) => ({
    id: reqStr(r, 'id'),
    assignmentId: optStr(r, 'assignmentId', 'assignment_id'),
    conceptId: reqStr(r, 'conceptId', 'concept_id'),
    cardId: reqStr(r, 'cardId', 'card_id'),
    revisionId: reqStr(r, 'revisionId', 'revision_id'),
    frozenRevision: asObj(r.frozenRevision)
      ? (r.frozenRevision as unknown as CardRevisionRecord)
      : undefined,
    localDate: reqStr(r, 'localDate', 'local_date'),
    firstAnswer: optStr(r, 'firstAnswer', 'first_answer') ?? '',
    draft: optStr(r, 'draft') ?? '',
    hintUsed: optBool(r, 'hintUsed', 'hint_used'),
    hintText: optStr(r, 'hintText', 'hint_text'),
    practiceAnswers: parseJsonField<PracticeAnswer[]>(
      r.practiceAnswers ?? r.practice_answers,
      [],
    ),
    feedback: parseJsonField<Feedback | null>(r.feedback, null),
    verdict: optStr(r, 'verdict') as Verdict | null,
    suggestedGrade:
      typeof (r.suggestedGrade ?? r.suggested_grade) === 'number'
        ? ((r.suggestedGrade ?? r.suggested_grade) as ReviewGrade)
        : null,
    feedbackMode: optStr(r, 'feedbackMode', 'feedback_mode') as 'ai' | 'self' | null,
    aiError: optStr(r, 'aiError', 'ai_error'),
    status: (optStr(r, 'status') ?? 'awaiting') as AttemptRecord['status'],
    isDemo: optBool(r, 'isDemo', 'is_demo'),
    startedAt: reqStr(r, 'startedAt', 'started_at'),
    answeredAt: optStr(r, 'answeredAt', 'answered_at'),
    feedbackAt: optStr(r, 'feedbackAt', 'feedback_at'),
    confirmedAt: optStr(r, 'confirmedAt', 'confirmed_at'),
    latencyMs:
      typeof (r.latencyMs ?? r.latency_ms) === 'number'
        ? ((r.latencyMs ?? r.latency_ms) as number)
        : null,
  }));

  const reviews: ReviewRecord[] = rawReviews.map((r) => ({
    id: reqStr(r, 'id'),
    attemptId: reqStr(r, 'attemptId', 'attempt_id'),
    conceptId: reqStr(r, 'conceptId', 'concept_id'),
    cardId: reqStr(r, 'cardId', 'card_id'),
    revisionId: reqStr(r, 'revisionId', 'revision_id'),
    grade: Math.max(0, Math.min(3, Math.trunc(optNum(r, 0, 'grade')))) as ReviewGrade,
    mode: optStr(r, 'mode') === 'self' ? 'self' : 'ai',
    scheduler: SCHEDULER_ID,
    localDate: reqStr(r, 'localDate', 'local_date'),
    stateBefore:
      typeof (r.stateBefore ?? r.state_before) === 'string'
        ? ((r.stateBefore ?? r.state_before) as string)
        : JSON.stringify(r.stateBefore ?? r.state_before ?? {}),
    stateAfter:
      typeof (r.stateAfter ?? r.state_after) === 'string'
        ? ((r.stateAfter ?? r.state_after) as string)
        : JSON.stringify(r.stateAfter ?? r.state_after ?? {}),
    reviewedAt: reqStr(r, 'reviewedAt', 'reviewed_at'),
  }));

  const dailyAssignments: DailyAssignmentRecord[] = rawAssignments.map((r) => ({
    id: reqStr(r, 'id'),
    localDate: reqStr(r, 'localDate', 'local_date'),
    timezone: optStr(r, 'timezone') ?? DEFAULT_TIMEZONE,
    conceptId: reqStr(r, 'conceptId', 'concept_id'),
    cardId: reqStr(r, 'cardId', 'card_id'),
    revisionId: reqStr(r, 'revisionId', 'revision_id'),
    kind: optStr(r, 'kind') === 'review' ? 'review' : 'new',
    attemptId: optStr(r, 'attemptId', 'attempt_id'),
    createdAt: reqStr(r, 'createdAt', 'created_at'),
    completedAt: optStr(r, 'completedAt', 'completed_at'),
  }));

  const objections: ObjectionRecord[] = rawObjections.map((r) => ({
    id: reqStr(r, 'id'),
    attemptId: reqStr(r, 'attemptId', 'attempt_id'),
    reason: reqStr(r, 'reason'),
    status: optStr(r, 'status') === 'resolved' ? 'resolved' : 'open',
    createdAt: reqStr(r, 'createdAt', 'created_at'),
    resolvedAt: optStr(r, 'resolvedAt', 'resolved_at'),
  }));

  const guidedLessons: GuidedLessonRecord[] = rawGuidedLessons.map((r) => ({
    id: reqStr(r, 'id'),
    topic: reqStr(r, 'topic'),
    title: reqStr(r, 'title'),
    overview: optStr(r, 'overview') ?? '',
    sourceId: reqStr(r, 'sourceId', 'source_id'),
    revisionId: reqStr(r, 'revisionId', 'revision_id'),
    cardIds: Array.isArray(r.cardIds) ? r.cardIds.filter((v): v is string => typeof v === 'string') : [],
    rounds: Array.isArray(r.rounds) ? (r.rounds as GuidedLessonRecord['rounds']) : [],
    createdAt: reqStr(r, 'createdAt', 'created_at'),
    resetAt: optStr(r, 'resetAt', 'reset_at'),
  }));

  const settingMap = new Map<string, string>();
  for (const s of rawSettings) {
    const k = optStr(s, 'key');
    const v = optStr(s, 'value');
    if (k && v !== null && !isSecretSettingKey(k)) {
      settingMap.set(k, v);
    }
  }

  const provider = (settingMap.get('model.provider') ?? 'deepseek') as ProviderId;
  const baseUrl = settingMap.get('model.base_url') ?? 'https://api.deepseek.com';
  const model = settingMap.get('model.model') ?? 'deepseek-chat';
  const temperature = Number(settingMap.get('model.temperature') ?? '0.2');
  const dailyNew = Number(settingMap.get('study.daily_new') ?? String(DEFAULT_DAILY_NEW));
  const dailyReview = Number(settingMap.get('study.daily_review') ?? String(DEFAULT_DAILY_REVIEW));
  const timezone = settingMap.get('study.timezone') ?? DEFAULT_TIMEZONE;
  const theme = settingMap.get('ui.theme') === 'ink' ? 'ink' : 'paper';
  const demoMode = settingMap.get('study.demo_mode') === '1';
  const onboarded =
    settingMap.get('app.onboarded') === '1' ||
    sources.length > 0 ||
    cards.length > 0 ||
    guidedLessons.length > 0;
  const sampleLoaded = sources.some((s) => s.origin === 'sample');

  return {
    version: 2,
    onboarded,
    sampleLoaded,
    study: {
      dailyNew: Number.isFinite(dailyNew) ? dailyNew : DEFAULT_DAILY_NEW,
      dailyReview: Number.isFinite(dailyReview) ? dailyReview : DEFAULT_DAILY_REVIEW,
      timezone,
      theme,
      demoMode,
      onboarded,
    },
    modelMeta: {
      provider,
      baseUrl,
      model,
      temperature: Number.isFinite(temperature) ? temperature : 0.2,
      lastTestAt: null,
      lastTestOk: null,
      lastTestMessage: null,
    },
    sources,
    sourceRevisions,
    chunks,
    concepts,
    cards,
    cardRevisions,
    sessions,
    messages,
    dailyAssignments,
    attempts,
    reviews,
    objections,
    idempotency: [],
    eventLog: [],
    guidedLessons,
    studyDraft: '',
  };
}
