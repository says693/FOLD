import { describe, expect, it } from 'vitest';

import {
  isSecretSettingKey,
  serializeAnkiTsv,
  serializeJsonSnapshot,
  validateAndParseJsonSnapshot,
} from './export';
import { createEmptyState } from '../services/storage';

describe('fold-export/1 JSON snapshot & secret scrubbing', () => {
  it('round-trips card tags and mistake notes and normalizes legacy missing metadata', () => {
    const state = createEmptyState('Asia/Shanghai');
    state.concepts.push({
      id: 'con_tags', sourceId: null, chunkId: null, name: '标签测试', origin: 'user_selected',
      state: 'new', ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, dueOn: null,
      lastReviewedAt: null, scheduler: 'fold-sm2e-1', createdAt: '2026-11-15T00:00:00Z', archivedAt: null,
    });
    state.cards.push({
      id: 'card_tags', conceptId: 'con_tags', sessionId: null, kind: 'recall', status: 'draft', mode: 'self',
      currentRevisionId: null, pausedReason: null, createdAt: '2026-11-15T00:00:00Z',
      updatedAt: '2026-11-15T00:00:00Z', archivedAt: null, tags: [' #网络 ', '网络', '考点'],
      mistakeNote: '不要混淆 TCP 与 UDP。\n先检查适用条件。',
    });
    const snapshot = serializeJsonSnapshot(state);
    expect(snapshot.data.cards[0].tags).toEqual(['网络', '考点']);
    expect(snapshot.data.cards[0].mistakeNote).toBe(state.cards[0].mistakeNote);
    const parsed = validateAndParseJsonSnapshot(JSON.stringify(snapshot));
    expect(parsed.cards[0].tags).toEqual(['网络', '考点']);
    expect(parsed.cards[0].mistakeNote).toBe(state.cards[0].mistakeNote);

    const legacy = JSON.parse(JSON.stringify(snapshot)) as { data: { cards: Array<Record<string, unknown>> } };
    delete legacy.data.cards[0].tags;
    delete legacy.data.cards[0].mistakeNote;
    const upgraded = validateAndParseJsonSnapshot(JSON.stringify(legacy));
    expect(upgraded.cards[0].tags).toEqual([]);
    expect(upgraded.cards[0].mistakeNote).toBeNull();
    delete state.cards[0].mistakeNote;
    expect(serializeJsonSnapshot(state).data.cards[0].mistakeNote).toBeNull();
    legacy.data.cards[0].mistake_note = '旧版笔记';
    expect(validateAndParseJsonSnapshot(JSON.stringify(legacy)).cards[0].mistakeNote).toBe('旧版笔记');
  });

  it('strips API keys, tokens, and secrets from snapshot exports', () => {
    const state = createEmptyState('Asia/Shanghai');
    state.sources.push({
      id: 'src_1',
      title: '测试资料',
      kind: 'md',
      origin: 'import',
      trustTier: 1,
      note: null,
      createdAt: '2026-11-15T00:00:00Z',
      lastReadAt: null,
      archivedAt: null,
    });

    const snapshot = serializeJsonSnapshot(state, {
      appVersion: '0.2.0',
      exportedAt: '2026-11-15T08:00:00Z',
      extraSettings: [
        { key: 'model.api_key', value: 'sk-secret-123456', updatedAt: '2026-11-15T08:00:00Z' },
        { key: 'auth.token', value: 'tok-abc', updatedAt: '2026-11-15T08:00:00Z' },
        { key: 'client.secret', value: 'sec-xyz', updatedAt: '2026-11-15T08:00:00Z' },
        { key: 'study.note', value: 'safe-value', updatedAt: '2026-11-15T08:00:00Z' },
      ],
    });

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('sk-secret-123456');
    expect(serialized).not.toContain('tok-abc');
    expect(serialized).not.toContain('sec-xyz');
    expect(serialized).toContain('safe-value');
    expect(snapshot.format).toBe('fold-export/1');
    expect(snapshot.counts.sources).toBe(1);
    expect(isSecretSettingKey('model.api_key')).toBe(true);
    expect(isSecretSettingKey('model.base_url')).toBe(false);
  });

  it('scrubs echoed credentials from attempt AI errors', () => {
    const state = createEmptyState('Asia/Shanghai');
    state.attempts.push({
      id: 'attempt_secret',
      assignmentId: null,
      conceptId: 'concept_1',
      cardId: 'card_1',
      revisionId: 'revision_1',
      localDate: '2026-11-15',
      firstAnswer: '',
      draft: '',
      hintUsed: false,
      hintText: null,
      practiceAnswers: [],
      feedback: null,
      verdict: null,
      suggestedGrade: null,
      feedbackMode: 'ai',
      aiError: 'Bearer sk-abc123456789; token=sk-abc123456789',
      status: 'awaiting',
      isDemo: false,
      startedAt: '2026-11-15T00:00:00Z',
      answeredAt: null,
      feedbackAt: null,
      confirmedAt: null,
      latencyMs: null,
    });
    const snapshot = serializeJsonSnapshot(state);
    const serialized = JSON.stringify(snapshot);
    expect(serialized).toContain('[密钥已隐藏]');
    expect(serialized).not.toContain('sk-abc123456789');
  });

  it('round-trips snapshots and accepts legacy snake_case SQLite export rows', () => {
    const legacySnapshot = JSON.stringify({
      format: 'fold-export/1',
      exportedAt: '2026-11-15T08:13:58Z',
      appVersion: '0.1.0',
      scheduler: 'fold-sm2e-1',
      data: {
        sources: [
          {
            id: 'src_a',
            title: '青石镇档案室',
            kind: 'md',
            origin: 'sample',
            trust_tier: 0,
            note: null,
            created_at: '2026-11-15T03:33:51Z',
            last_read_at: null,
            archived_at: null,
          },
        ],
        sourceRevisions: [
          {
            id: 'rev_a1',
            source_id: 'src_a',
            revision_no: 1,
            content: '登记完成后从蓝色盒移入绿色盒。',
            content_hash: 'abc123',
            label: '版本 1',
            created_at: '2026-11-15T03:33:51Z',
          },
        ],
        chunks: [
          {
            id: 'chk_1',
            source_id: 'src_a',
            revision_id: 'rev_a1',
            ordinal: 1,
            heading: null,
            locator: '第 1 段',
            quote_exact: '登记完成后从蓝色盒移入绿色盒。',
            prefix: '',
            suffix: '',
            start_utf16: 0,
            end_utf16: 15,
            created_at: '2026-11-15T03:33:51Z',
          },
        ],
        concepts: [
          {
            id: 'con_1',
            source_id: 'src_a',
            chunk_id: 'chk_1',
            name: '移盒条件',
            origin: 'user_selected',
            state: 'review',
            ease: 2.5,
            interval_days: 1,
            reps: 1,
            lapses: 0,
            due_on: '2026-11-16',
            last_reviewed_at: '2026-11-15T03:39:20Z',
            created_at: '2026-11-15T03:33:51Z',
            archived_at: null,
          },
        ],
        cards: [
          {
            id: 'crd_1',
            concept_id: 'con_1',
            session_id: null,
            kind: 'recall',
            status: 'active',
            mode: 'ai',
            current_revision_id: 'crv_1',
            paused_reason: null,
            created_at: '2026-11-15T03:33:51Z',
            updated_at: '2026-11-15T03:33:51Z',
            archived_at: null,
          },
        ],
        cardRevisions: [
          {
            id: 'crv_1',
            card_id: 'crd_1',
            revision_no: 1,
            question: '何时移入绿色盒？',
            answer: '登记完成后。',
            evidence_chunk_id: 'chk_1',
            evidence_excerpt: '登记完成后从蓝色盒移入绿色盒。',
            exercise_origin: 'generated',
            origin_note: null,
            created_at: '2026-11-15T03:33:51Z',
          },
        ],
        sessions: [],
        messages: [],
        attempts: [],
        reviews: [],
        dailyAssignments: [],
        objections: [],
        settings: [
          { key: 'model.api_key', value: 'should-be-ignored', updated_at: '2026-11-15T00:00:00Z' },
          { key: 'ui.theme', value: 'ink', updated_at: '2026-11-15T00:00:00Z' },
        ],
      },
    });

    const parsed = validateAndParseJsonSnapshot(legacySnapshot);
    expect(parsed.sources[0].title).toBe('青石镇档案室');
    expect(parsed.study.theme).toBe('ink');
    expect(parsed.concepts[0].dueOn).toBe('2026-11-16');
    expect(parsed.cards[0].mistakeNote).toBeNull();
  });

  it('rejects malformed JSON, unsupported versions, and dangling references cleanly', () => {
    expect(() => validateAndParseJsonSnapshot('{not json')).toThrow(/JSON/);
    expect(() =>
      validateAndParseJsonSnapshot(JSON.stringify({ format: 'fold-export/99', data: {} })),
    ).toThrow(/版本/);
    expect(() =>
      validateAndParseJsonSnapshot(
        JSON.stringify({
          format: 'fold-export/1',
          data: {
            sources: [],
            sourceRevisions: [
              { id: 'r1', sourceId: 'missing_src', content: 'x', createdAt: '2026-11-15T00:00:00Z' },
            ],
            chunks: [],
            concepts: [],
            cards: [],
            cardRevisions: [],
            sessions: [],
            messages: [],
            reviews: [],
          },
        }),
      ),
    ).toThrow(/不存在的来源/);
  });
});

describe('6-column Anki TSV serialization', () => {
  it('outputs header + 6 escaped columns sorted by conceptName ASC and cardUpdatedAt DESC', () => {
    const tsv = serializeAnkiTsv([
      {
        question: 'Q2\twith\ttab\nand <tag>',
        answer: 'A2 & more',
        evidenceExcerpt: '原文摘录',
        exerciseOrigin: 'source_exact',
        status: 'draft',
        conceptName: '乙概念',
        sourceTitle: '青石镇档案室',
        locator: '第 1 段',
        revisionLabel: '版本 1',
        cardUpdatedAt: '2026-11-15T01:00:00Z',
      },
      {
        question: 'Q1',
        answer: 'A1',
        evidenceExcerpt: '',
        exerciseOrigin: 'unspecified',
        status: 'active',
        conceptName: '甲概念',
        sourceTitle: null,
        locator: null,
        revisionLabel: null,
        cardUpdatedAt: '2026-11-15T02:00:00Z',
      },
      {
        question: 'Archived',
        answer: 'Hidden',
        evidenceExcerpt: '',
        exerciseOrigin: 'generated',
        status: 'archived',
        conceptName: '归档概念',
        sourceTitle: null,
        locator: null,
        revisionLabel: null,
        cardUpdatedAt: '2026-11-15T03:00:00Z',
      },
    ]);

    expect(tsv.rows).toBe(2);
    const lines = tsv.content.trim().split('\n');
    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:true');
    expect(lines).toHaveLength(4);

    const row1Cols = lines[2].split('\t');
    expect(row1Cols).toHaveLength(6);
    expect(row1Cols[2]).toBe('外部片段 / 来源未提供');
    expect(row1Cols[3]).toBe('待核');
    expect(row1Cols[4]).toBe('启用');
    expect(row1Cols[5]).toBe('甲概念');

    const row2Cols = lines[3].split('\t');
    expect(row2Cols).toHaveLength(6);
    expect(row2Cols[0]).toBe('Q2    with    tab<br>and &lt;tag&gt;');
    expect(row2Cols[1]).toBe('A2 &amp; more');
    expect(row2Cols[2]).toBe('《青石镇档案室》 · 版本 1 · 第 1 段 · 原文摘录');
    expect(row2Cols[3]).toBe('原题');
    expect(row2Cols[4]).toBe('草稿');
  });
});
