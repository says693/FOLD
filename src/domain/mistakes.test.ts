import { describe, expect, it } from 'vitest';

import { buildMistakeEntries, exportMistakeNotebookMarkdown } from './mistakes';
import type { AttemptRecord, CardRecord, CardRevisionRecord, ConceptRecord, SourceRecord } from './types';

const createdAt = '2026-12-01T00:00:00.000Z';

function concept(id: string, overrides: Partial<ConceptRecord> = {}): ConceptRecord {
  return {
    id, name: `概念 ${id}`, sourceId: 'source', chunkId: null, origin: 'test', state: 'review',
    ease: 2.5, intervalDays: 3, reps: 2, lapses: 0, dueOn: '2026-12-04',
    lastReviewedAt: null, scheduler: 'fold-sm2e-1', createdAt, archivedAt: null, ...overrides,
  };
}

function card(id: string, overrides: Partial<CardRecord> = {}): CardRecord {
  return {
    id, conceptId: id, sessionId: null, kind: 'recall', status: 'active', mode: 'self',
    currentRevisionId: `revision-${id}`, pausedReason: null, tags: ['复习'],
    createdAt, updatedAt: createdAt, archivedAt: null, ...overrides,
  };
}

function revision(id: string, overrides: Partial<CardRevisionRecord> = {}): CardRevisionRecord {
  return {
    id: `revision-${id}`, cardId: id, revisionNo: 1, question: `题目 ${id}`, answer: `答案 ${id}`,
    evidenceChunkId: null, evidenceExcerpt: '原文第一行\n原文第二行', exerciseOrigin: 'adapted',
    originNote: null, createdAt, ...overrides,
  };
}

function attempt(cardId: string, overrides: Partial<AttemptRecord> = {}): AttemptRecord {
  return {
    id: `attempt-${cardId}`, cardId, conceptId: cardId, revisionId: `revision-${cardId}`,
    assignmentId: null, localDate: '2026-12-01', firstAnswer: '回答', draft: '', hintUsed: false,
    hintText: null, practiceAnswers: [], feedback: null, verdict: 'wrong', suggestedGrade: 0,
    feedbackMode: 'ai', aiError: null, status: 'feedback', isDemo: false, startedAt: createdAt,
    answeredAt: null, feedbackAt: null, confirmedAt: null, latencyMs: null, ...overrides,
  };
}

const source: SourceRecord = {
  id: 'source', title: '学习材料', kind: 'md', origin: 'import', trustTier: 1, note: null,
  createdAt, lastReadAt: null, archivedAt: null,
};

describe('buildMistakeEntries', () => {
  it('includes lapses, relearning and wrong/partial attempts while excluding archived and clean cards', () => {
    const ids = ['lapsed', 'relearning', 'wrong', 'partial', 'clean', 'archived', 'archived-time'];
    const input = {
      cards: ids.map((id) => card(id, id === 'archived' ? { status: 'archived' }
        : id === 'archived-time' ? { archivedAt: createdAt } : {})),
      concepts: ids.map((id) => concept(id, id === 'lapsed' ? { lapses: 1 }
        : id === 'relearning' ? { state: 'relearning' } : {})),
      revisions: ids.map((id) => revision(id)),
      sources: [source],
      attempts: [
        attempt('wrong'), attempt('partial', { verdict: 'partial' }),
        attempt('clean', { verdict: 'correct' }),
        attempt('clean', { verdict: 'insufficient_evidence' }),
        attempt('archived'), attempt('archived-time'),
      ],
    };
    const before = structuredClone(input);
    const entries = buildMistakeEntries(input);
    expect(entries.map((entry) => entry.cardId).sort()).toEqual(['lapsed', 'partial', 'relearning', 'wrong']);
    expect(entries.find((entry) => entry.cardId === 'wrong')).toMatchObject({
      conceptName: '概念 wrong', question: '题目 wrong', answer: '答案 wrong', sourceTitle: '学习材料',
      wrongCount: 1, partialCount: 0, mistakeNote: null,
    });
    expect(input).toEqual(before);
  });

  it('retains active, paused, and draft card statuses for mistake entries', () => {
    const entries = buildMistakeEntries({
      cards: [card('active'), card('paused', { status: 'paused' }), card('draft', { status: 'draft' })],
      concepts: [concept('active'), concept('paused'), concept('draft')],
      revisions: [], sources: [], attempts: [attempt('active'), attempt('paused'), attempt('draft')],
    });
    expect(Object.fromEntries(entries.map((entry) => [entry.cardId, entry.cardStatus]))).toEqual({
      active: 'active', paused: 'paused', draft: 'draft',
    });
  });

  it('filters by card tags and independent reason predicates', () => {
    const input = {
      cards: [card('lapsed', { tags: ['重点'] }), card('wrong', { tags: ['复习'] }), card('both', { tags: ['重点'] })],
      concepts: [concept('lapsed', { lapses: 1 }), concept('wrong'), concept('both', { state: 'relearning' })],
      revisions: [], sources: [], attempts: [attempt('wrong'), attempt('both', { verdict: 'partial' })],
    };
    expect(buildMistakeEntries({ ...input, filter: { tag: '#重点', reason: 'all' } })
      .map((entry) => entry.cardId).sort()).toEqual(['both', 'lapsed']);
    expect(buildMistakeEntries({ ...input, filter: { reason: 'lapses' } })
      .map((entry) => entry.cardId).sort()).toEqual(['both', 'lapsed']);
    expect(buildMistakeEntries({ ...input, filter: { reason: 'wrong' } })
      .map((entry) => entry.cardId).sort()).toEqual(['both', 'wrong']);
    expect(buildMistakeEntries({ ...input, filter: { tag: 'missing' } })).toEqual([]);
  });

  it('uses the current revision and latest nonempty observed errors, retaining notes and activity', () => {
    const feedback = {
      verdict: 'wrong' as const, hits: [], observedErrors: ['混淆概念'], missingPoints: [], hint: null,
      evidence: [], note: null, model: null,
    };
    const entries = buildMistakeEntries({
      cards: [card('one', { mistakeNote: '注意条件' })], concepts: [concept('one')], sources: [source],
      revisions: [revision('one'), revision('one', { id: 'future', revisionNo: 2, answer: '未启用版本' })],
      attempts: [
        attempt('one', { id: 'older', startedAt: '2026-11-30T00:00:00Z', feedback: { ...feedback, observedErrors: ['旧错误'] } }),
        attempt('one', { id: 'errors', startedAt: '2026-12-02T00:00:00Z', feedback }),
        attempt('one', { id: 'latest', verdict: 'correct', confirmedAt: '2026-12-03T01:00:00Z', feedback: { ...feedback, observedErrors: [] } }),
      ],
    });
    expect(entries[0]).toMatchObject({
      answer: '答案 one', wrongCount: 2, latestObservedErrors: ['混淆概念'],
      mistakeNote: '注意条件', lastAttemptAt: '2026-12-03T01:00:00Z',
    });
  });

  it('orders relearning, weighted severity and then recent activity without requiring revisions', () => {
    const entries = buildMistakeEntries({
      cards: ['older', 'recent', 'severe', 'relearning'].map((id) => card(id)),
      concepts: ['older', 'recent', 'severe', 'relearning'].map((id) => concept(id,
        id === 'relearning' ? { state: 'relearning' } : id === 'severe' ? { lapses: 3 } : {})),
      revisions: [], sources: [],
      attempts: [attempt('older'), attempt('recent', { startedAt: '2026-12-03T00:00:00Z' })],
    });
    expect(entries.map((entry) => entry.cardId)).toEqual(['relearning', 'severe', 'recent', 'older']);
    expect(entries[0]).toMatchObject({ question: '', answer: '', sourceTitle: null, lastAttemptAt: null });
  });
});

describe('exportMistakeNotebookMarkdown', () => {
  it('prints numbered concepts, clean cloze answers, evidence, errors and personal notes', () => {
    const entries = buildMistakeEntries({
      cards: [card('one', { mistakeNote: '先确认适用范围。' })],
      concepts: [concept('one', { lapses: 2 })],
      revisions: [revision('one', { question: '记住 {{c1::条件::名词}}', answer: '{{条件}}成立才适用。' })],
      sources: [source], attempts: [],
    });
    entries[0].latestObservedErrors = ['漏掉条件'];
    const markdown = exportMistakeNotebookMarkdown(entries);
    expect(markdown).toContain('# 折页错题复盘讲义');
    expect(markdown).toContain('## 1. 概念 one');
    expect(markdown).toContain('标签：复习');
    expect(markdown).toContain('遗忘 2 次 · 判错 0 次');
    expect(markdown).toContain('记住 条件');
    expect(markdown).toContain('条件成立才适用。');
    expect(markdown).not.toContain('{{');
    expect(markdown).toContain('- 漏掉条件');
    expect(markdown).toContain('先确认适用范围。');
    expect(markdown).toContain('原文依据 · 学习材料');
    expect(markdown).toContain('> 原文第一行\n> 原文第二行');
  });

  it('handles empty notebooks and omits absent optional sections', () => {
    expect(exportMistakeNotebookMarkdown([], '我的错题')).toBe('# 我的错题\n\n共 0 道错题\n');
    const entries = buildMistakeEntries({
      cards: [card('one')], concepts: [concept('one', { lapses: 1 })], revisions: [], sources: [], attempts: [],
    });
    const markdown = exportMistakeNotebookMarkdown(entries);
    expect(markdown).not.toContain('### 易错点');
    expect(markdown).not.toContain('### 我的复盘');
    expect(markdown).not.toContain('### 原文依据');
  });

  it.each(['sk-12345678abcdefgh', 'api_key=12345678abcdefgh', 'Bearer abcdefgh12345678'])(
    'redacts credentials from notebook titles, cards, notes, errors, tags and evidence: %s', (secret) => {
      const entries = buildMistakeEntries({
        cards: [card('one', { mistakeNote: secret, tags: [secret] })],
        concepts: [concept('one', { name: secret, lapses: 1 })],
        revisions: [revision('one', { question: secret, answer: secret, evidenceExcerpt: secret })],
        sources: [{ ...source, title: secret }], attempts: [],
      });
      entries[0].latestObservedErrors = [secret];
      const before = structuredClone(entries);
      const markdown = exportMistakeNotebookMarkdown(entries, secret);
      expect(markdown).not.toContain(secret);
      expect(markdown.match(/\[密钥已隐藏\]/g)).toHaveLength(9);
      expect(entries).toEqual(before);
    },
  );
});
