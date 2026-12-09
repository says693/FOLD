import { describe, expect, it, vi } from 'vitest';

import { parseGradeResult } from '../domain/cards';
import { findCatalogSources } from '../domain/study-catalog';
import { DomainError, type FoldDatabaseState } from '../domain/types';
import { appService } from './app-service';
import { simulateGuidedLesson } from './llm';
import { parseStudyPack } from '../domain/study-pack';
import { resetDemoWorkspace, seedDemoWorkspace } from './seed';
import {
  FoldRepository,
  createAutoDriver,
  createLocalStorageDriver,
  createMemoryCredentialStore,
  createMemoryDriver,
  type StorageDriver,
  type TabSync,
} from './storage';

function makeRepo(nowIso = '2026-11-15T08:00:00Z') {
  let current = new Date(nowIso);
  const driver = createMemoryDriver();
  const credentials = createMemoryCredentialStore();
  const repo = new FoldRepository({
    driver,
    credentialStore: credentials,
    now: () => current,
  });
  return {
    repo,
    driver,
    credentials,
    setNow: (iso: string) => {
      current = new Date(iso);
    },
  };
}

describe('FoldRepository storage drivers & clean init', () => {
  it('starts completely empty with zero auto-seeding and supports explicit demo seed/reset', async () => {
    const { repo } = makeRepo();
    expect(await repo.listSources()).toEqual([]);
    expect(await repo.listCards()).toEqual([]);
    expect(await repo.getGuidedRun()).toBeNull();

    await seedDemoWorkspace(repo);
    const sources = await repo.listSources();
    expect(sources.length).toBe(3);

    await resetDemoWorkspace(repo);
    expect(await repo.listSources()).toEqual([]);
    expect(await repo.listCards()).toEqual([]);
  });

  it('falls back gracefully through auto-driver and localStorage driver', async () => {
    const autoDriver = createAutoDriver();
    expect(autoDriver.kind).toBe('memory'); // Vitest node environment has no indexedDB/localStorage

    const storeMap = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeMap.set(k, v);
      },
      removeItem: (k: string) => {
        storeMap.delete(k);
      },
      clear: () => storeMap.clear(),
      key: () => null,
      length: 0,
    } as Storage;

    const prevLs = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = fakeStorage;
    try {
      const lsDriver = createLocalStorageDriver('fold:test:v1');
      const repo = new FoldRepository({ driver: lsDriver, credentialStore: createMemoryCredentialStore() });
      await repo.importSource({ title: '测试持久化', kind: 'md', text: '一段原文。' });
      const readBack = await lsDriver.read();
      expect(readBack?.sources[0].title).toBe('测试持久化');
    } finally {
      if (prevLs === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = prevLs;
      }
    }
  });
});

describe('source imports', () => {
  it('creates two evidence chunks for two body passages while retaining the source heading and exact offsets', async () => {
    const { repo } = makeRepo();
    const text = '# 热力学笔记\n\n系统内能的变化等于传入系统的热量与外界对系统所做功之和。\n\n第二段：孤立系统的总能量保持守恒。';
    const detail = await repo.importSource({ title: '热力学第一定律笔记', kind: 'md', text });
    expect(detail.revision.content).toBe(text);
    expect(detail.chunks.map((chunk) => chunk.quoteExact)).toEqual([
      '系统内能的变化等于传入系统的热量与外界对系统所做功之和。',
      '第二段：孤立系统的总能量保持守恒。',
    ]);
    for (const chunk of detail.chunks) {
      expect(chunk.heading).toBe('热力学笔记');
      expect(text.slice(chunk.startUtf16, chunk.endUtf16)).toBe(chunk.quoteExact);
    }
    expect((await repo.getSource(detail.source.id)).chunks).toEqual(detail.chunks);
  });

  it('rejects content over 2 million characters without creating a source', async () => {
    const { repo } = makeRepo();

    await expect(repo.importSource({ title: '超长资料', kind: 'txt', text: '甲'.repeat(2_000_001) }))
      .rejects.toMatchObject({
        code: 'content_too_large',
        message: '导入内容超过 200 万字符上限，请拆分为多个来源。',
      });
    expect(await repo.listSources()).toEqual([]);
  });

  it('returns the latest revision and its chunks when replacement content is identical', async () => {
    const { repo } = makeRepo();
    const title = '守恒定律';
    const text = '能量既不会凭空产生，也不会凭空消失。';
    const original = await repo.importSource({ title, kind: 'txt', text });

    const repeated = await repo.importSource({
      title,
      kind: 'txt',
      text,
      label: '新修订',
      replaceSourceId: original.source.id,
    });

    expect(repeated.source.currentRevisionNo).toBe(1);
    expect(repeated.revision).toEqual(original.revision);
    expect(repeated.revisions).toEqual(original.revisions);
    expect(repeated.chunks).toEqual(original.chunks);
  });
});

describe('card tags and bulk metadata operations', () => {
  it('normalizes tags on create/read, filters practice by tag, and preserves schedules on metadata/status updates', async () => {
    const { repo, driver } = makeRepo();
    const created = await repo.batchCreateCards([
      { conceptName: '标签概念', question: '如何过滤？', answer: '按标签。', tags: [' #英语 ', '复习', '英语'] },
    ], { autoAccept: true, defaultTags: ['复习', '考点'] });
    const cardId = created.cards[0].id;
    expect((await repo.getCardDetail(cardId)).tags).toEqual(['英语', '复习', '考点']);
    expect(await repo.listTags()).toEqual([
      { tag: '复习', count: 1 },
      { tag: '考点', count: 1 },
      { tag: '英语', count: 1 },
    ]);
    expect((await repo.listPracticeCards({ kind: 'tag', tag: '#英语' })).map((card) => card.cardId))
      .toEqual([cardId]);

    const seeded = await driver.read();
    expect(seeded).not.toBeNull();
    seeded!.concepts[0].dueOn = '2026-12-20';
    seeded!.concepts[0].intervalDays = 14;
    seeded!.concepts[0].reps = 3;
    await driver.write(seeded!);
    const upgradedRepo = new FoldRepository({ driver, credentialStore: createMemoryCredentialStore() });
    await upgradedRepo.updateCardTags(cardId, ['重点', '#重点', '英语']);
    const paused = await upgradedRepo.bulkUpdateCards([cardId], 'pause');
    expect(paused).toEqual({ affectedCount: 1, skippedCount: 0 });
    expect((await upgradedRepo.getCardDetail(cardId)).summary).toMatchObject({
      status: 'paused',
      pausedReason: '手动批量暂停',
      tags: ['重点', '英语'],
    });
    const resumed = await upgradedRepo.bulkUpdateCards([cardId], 'resume');
    expect(resumed).toEqual({ affectedCount: 1, skippedCount: 0 });
    const after = await driver.read();
    expect(after!.concepts[0]).toMatchObject({ dueOn: '2026-12-20', intervalDays: 14, reps: 3 });

    const draft = await upgradedRepo.batchCreateCards([
      { conceptName: '批量动作', question: '草稿如何收下？', answer: '批量接受。' },
    ]);
    const draftId = draft.cards[0].id;
    expect(await upgradedRepo.bulkUpdateCards([draftId, 'missing-card'], 'accept'))
      .toEqual({ affectedCount: 1, skippedCount: 1 });
    expect(await upgradedRepo.bulkUpdateCards([draftId], 'addTag', { tag: '#批量' }))
      .toEqual({ affectedCount: 1, skippedCount: 0 });
    expect((await upgradedRepo.getCardDetail(draftId)).tags).toEqual(['批量']);
    expect(await upgradedRepo.bulkUpdateCards([cardId, draftId], 'archive'))
      .toEqual({ affectedCount: 2, skippedCount: 0 });
    expect(await upgradedRepo.listTags()).toEqual([]);

    const legacy = after!;
    delete (legacy.cards[0] as { tags?: string[] }).tags;
    const legacyRepo = new FoldRepository({ driver: createMemoryDriver(legacy), credentialStore: createMemoryCredentialStore() });
    expect((await legacyRepo.getCardDetail(cardId)).tags).toEqual([]);
  });
});

describe('mistake notebook metadata and read-only history (A36)', () => {
  it('lists mistakes and edits notes without changing revisions, schedules, assignments or completedToday', async () => {
    const { repo, driver, setNow } = makeRepo('2026-12-03T08:00:00Z');
    const created = await repo.batchCreateCards([
      { conceptName: '错题概念', question: '条件是什么？', answer: '先登记。', tags: ['重点'] },
    ], { autoAccept: true });
    const cardId = created.cards[0].id;
    expect(created.cards[0].mistakeNote).toBeNull();
    expect((await repo.getCardDetail(cardId)).mistakeNote).toBeNull();
    const task = (await repo.nextReviewTask()).task!;
    await repo.submitAnswer(task.attempt.id, '【想不起来】');
    await repo.confirmReview({ attemptId: task.attempt.id, grade: 0, idempotencyKey: task.attempt.id });
    const before = (await driver.read())!;
    const statsBefore = await repo.getQueueStats();
    expect(statsBefore.completedToday).toBe(1);

    const write = vi.spyOn(driver, 'write');
    const entries = await repo.listMistakes({ tag: '#重点', reason: 'lapses' });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ cardId, lapses: 1, state: 'relearning', question: '条件是什么？', answer: '先登记。' });
    expect(await repo.listMistakes({ reason: 'wrong' })).toEqual([]);
    expect(await repo.listMistakes({ tag: '其他' })).toEqual([]);
    expect(write).not.toHaveBeenCalled();
    expect(await driver.read()).toEqual(before);

    setNow('2026-12-03T09:00:00Z');
    const detail = await repo.updateCardMistakeNote(cardId, '先读清条件，再回答。\n保留原文依据。');
    expect(detail.mistakeNote).toBe('先读清条件，再回答。\n保留原文依据。');
    expect(detail.summary.mistakeNote).toBe(detail.mistakeNote);
    expect(detail.summary).toMatchObject({ status: 'active', pausedReason: null, updatedAt: '2026-12-03T09:00:00.000Z' });
    const after = (await driver.read())!;
    expect(after).toEqual({
      ...before,
      cards: before.cards.map((card) => ({ ...card, mistakeNote: detail.mistakeNote, updatedAt: detail.summary.updatedAt })),
    });
    expect(after.concepts).toEqual(before.concepts);
    expect(after.cardRevisions).toEqual(before.cardRevisions);
    expect(after.reviews).toEqual(before.reviews);
    expect(after.attempts).toEqual(before.attempts);
    expect(after.dailyAssignments).toEqual(before.dailyAssignments);
    expect(await repo.getQueueStats()).toEqual(statsBefore);
    const reloaded = new FoldRepository({ driver, credentialStore: createMemoryCredentialStore() });
    expect((await reloaded.getCardDetail(cardId)).mistakeNote).toBe(detail.mistakeNote);
    expect((await reloaded.listMistakes())[0].mistakeNote).toBe(detail.mistakeNote);
    expect((await repo.updateCardMistakeNote(cardId, null)).summary.mistakeNote).toBeNull();
    const snapshot = (await repo.exportJsonSnapshot()).snapshot;
    expect(snapshot.data.cards[0].mistakeNote).toBeNull();
    const tsv = (await repo.exportAnkiTsv()).content!;
    expect(tsv.trim().split('\n').slice(2).every((line) => line.split('\t').length === 6)).toBe(true);
  });

  it('normalizes legacy missing notes to null on reads and persists null on the next save', async () => {
    const { repo, driver } = makeRepo();
    const created = await repo.batchCreateCards([{ conceptName: '旧数据', question: '如何兼容？', answer: '缺省为空。' }]);
    const legacy = (await driver.read())!;
    delete legacy.cards[0].mistakeNote;
    await driver.write(legacy);
    const reloaded = new FoldRepository({ driver, credentialStore: createMemoryCredentialStore() });
    const cardId = created.cards[0].id;
    expect((await reloaded.listCards())[0].mistakeNote).toBeNull();
    expect((await reloaded.getCardDetail(cardId)).mistakeNote).toBeNull();
    await reloaded.updateCardTags(cardId, ['兼容']);
    expect((await driver.read())!.cards[0].mistakeNote).toBeNull();
    const beforeMissing = await driver.read();
    await expect(reloaded.updateCardMistakeNote('missing', '笔记')).rejects.toMatchObject({ code: 'card_not_found' });
    expect(await driver.read()).toEqual(beforeMissing);
  });

  it('feeds attempts and only confirmed reviews into insights without changing the database', async () => {
    const { repo, driver } = makeRepo('2026-12-03T08:00:00Z');
    await repo.batchCreateCards([{ conceptName: '统计', question: '确认前计入热力图吗？', answer: '不计入。' }], { autoAccept: true });
    const task = (await repo.nextReviewTask()).task!;
    await repo.submitAnswer(task.attempt.id, '计入');
    await repo.saveAiFeedback(task.attempt.id, {
      verdict: 'partial', hits: [], observedErrors: ['混淆尝试与确认'], missingPoints: [],
      hint: null, evidence: [], note: null, model: 'test',
    });
    const before = await driver.read();
    const pending = await repo.getLearningInsights();
    expect(pending.mistakeCount).toBe(1);
    expect(pending.heatmap).toHaveLength(84);
    expect(pending.heatmap[83]).toEqual({ date: '2026-12-03', count: 0, level: 0 });
    expect((await repo.listMistakes({ reason: 'wrong' }))[0]).toMatchObject({
      wrongCount: 0, partialCount: 1, latestObservedErrors: ['混淆尝试与确认'],
    });
    expect(await driver.read()).toEqual(before);
    await repo.confirmReview({ attemptId: task.attempt.id, grade: 1, idempotencyKey: task.attempt.id });
    const confirmed = await repo.getLearningInsights();
    expect(confirmed.heatmap[83]).toEqual({ date: '2026-12-03', count: 1, level: 1 });
    expect(confirmed.mistakeCount).toBe(1);
  });
});

describe('study pack sharing', () => {
  it('exports and imports self-review cards, links exact source evidence, and deduplicates content', async () => {
    const { repo, driver } = makeRepo();
    const pack = parseStudyPack(JSON.stringify({
      format: 'fold-pack/1',
      title: 'TCP 复习',
      description: '协议基础',
      tags: ['网络', '复习'],
      source: {
        title: 'TCP 摘录',
        kind: 'md',
        content: 'TCP 通过序号与确认实现可靠传输。另有流量控制机制。',
      },
      cards: [{
        conceptName: 'TCP 可靠性',
        question: 'TCP 如何帮助接收方确认数据？',
        answer: '通过确认机制。',
        evidenceExcerpt: 'TCP 通过序号与确认实现可靠传输。',
        tags: ['确认'],
      }],
    }));
    const imported = await repo.importStudyPack(pack);
    expect(imported).toMatchObject({ createdCards: 1, skippedDuplicates: 0, tags: ['网络', '复习', '确认'] });
    expect(imported.sourceId).toBeTruthy();
    const card = (await repo.listCards())[0];
    expect(card).toMatchObject({ status: 'active', mode: 'self', tags: ['网络', '复习', '确认'] });
    const detail = await repo.getCardDetail(card.id);
    expect(detail.evidence?.quoteExact).toContain('TCP 通过序号与确认实现可靠传输。');
    expect(detail.revisions[0].evidenceExcerpt).toBe('TCP 通过序号与确认实现可靠传输。');

    const duplicate = await repo.importStudyPack(pack);
    expect(duplicate).toMatchObject({ createdCards: 0, skippedDuplicates: 1, sourceId: imported.sourceId });
    const current = await driver.read();
    expect(current!.cards).toHaveLength(1);
    expect(current!.attempts).toHaveLength(0);
    expect(current!.sessions).toHaveLength(0);

    const exported = await repo.exportStudyPack({ title: 'TCP 分享', sourceId: imported.sourceId });
    expect(exported.filename).toBe('TCP-分享.foldpack.json');
    expect(exported.cardCount).toBe(1);
    const exportedPack = parseStudyPack(exported.content);
    expect(exportedPack.source?.content).toContain('TCP 通过序号与确认实现可靠传输。');
    expect(exportedPack.cards[0].tags).toEqual(['网络', '复习', '确认']);
  });
});

describe('listAnnotations deduplication (fixing 6x SQL Cartesian bug)', () => {
  it('returns distinct sessions + current card revision only (2 sessions x 3 card revisions => 3 rows, not 6)', async () => {
    const { repo } = makeRepo();
    const detail = await repo.importSource({
      title: '青石镇档案室',
      kind: 'md',
      text: '登记完成后从蓝色盒移入绿色盒。',
    });
    const chunkId = detail.chunks[0].id;

    await repo.createSession({ chunkId, name: '线索 1', intent: 'learn' });
    await repo.createSession({ chunkId, name: '线索 2', intent: 'review' });

    const draft = await repo.createCardDraft({
      conceptName: '移盒时点',
      question: '何时移入绿色盒？',
      answer: '登记完成后。',
      evidenceChunkId: chunkId,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: null,
      mode: 'ai',
      sessionId: null,
    });
    await repo.acceptCard(draft.summary.id);

    // Edit the card twice to produce 3 card_revisions all referencing chunkId
    await repo.updateCard(draft.summary.id, {
      question: '在材料 A 中何时移入绿色盒？',
      answer: '登记完成后。',
      evidenceChunkId: chunkId,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: null,
    });
    await repo.resolveCardRevision(draft.summary.id, 'keep');
    await repo.updateCard(draft.summary.id, {
      question: '版本 1 中条目何时移入绿色盒？',
      answer: '登记完成后。',
      evidenceChunkId: chunkId,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: null,
    });
    await repo.resolveCardRevision(draft.summary.id, 'keep');

    const annotations = await repo.listAnnotations(detail.source.id, detail.revision.id);
    expect(annotations).toHaveLength(3);
    expect(annotations.filter((a) => a.kind === 'session')).toHaveLength(2);
    const cardAnnotations = annotations.filter((a) => a.kind === 'card');
    expect(cardAnnotations).toHaveLength(1);
    expect(cardAnnotations[0].cardQuestion).toBe('版本 1 中条目何时移入绿色盒？');
  });
});

describe('Blind recall, frozen revision, confirmReview gates & idempotency', () => {
  async function setupActiveCard(repo: FoldRepository, mode: 'ai' | 'self' = 'ai') {
    const src = await repo.importSource({
      title: '青石镇档案室',
      kind: 'md',
      text: '管理员先核对编号，再将条目登记，登记完成后从蓝色盒移入绿色盒。',
    });
    const chunk = src.chunks[0];
    const draft = await repo.createCardDraft({
      conceptName: '移盒时点',
      question: '条目何时移入绿色盒？',
      answer: '登记完成后。',
      evidenceChunkId: chunk.id,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: null,
      mode,
      sessionId: null,
    });
    await repo.acceptCard(draft.summary.id);
    return { src, chunk, cardId: draft.summary.id };
  }

  async function setupDueCards() {
    const fixture = makeRepo();
    const { repo, setNow } = fixture;
    const first = await setupActiveCard(repo);
    const second = await setupActiveCard(repo);
    for (const card of [first, second]) {
      const task = (await repo.nextReviewTask()).task!;
      expect(task.attempt.cardId).toBe(card.cardId);
      await repo.submitAnswer(task.attempt.id, '【想不起来】');
      await repo.confirmReview({
        attemptId: task.attempt.id,
        grade: 0,
        idempotencyKey: task.attempt.id,
      });
    }
    setNow('2026-11-16T08:00:00Z');
    return { ...fixture, first, second };
  }

  it('counts imported confirmations without assignments toward quota and preserves backlog dates', async () => {
    const { repo, second } = await setupDueCards();
    await repo.saveStudySettings({ ...await repo.getStudySettings(), dailyReview: 1 });
    const task = (await repo.nextReviewTask()).task!;
    await repo.submitAnswer(task.attempt.id, '【想不起来】');
    await repo.confirmReview({ attemptId: task.attempt.id, grade: 0, idempotencyKey: task.attempt.id });

    const { snapshot } = await repo.exportJsonSnapshot();
    const firstNewAssignment = snapshot.data.dailyAssignments[0];
    snapshot.data.dailyAssignments = snapshot.data.dailyAssignments.filter(
      (assignment) => assignment.id !== task.assignmentId && assignment.id !== firstNewAssignment.id,
    );
    snapshot.counts.dailyAssignments = snapshot.data.dailyAssignments.length;
    const backlogCard = snapshot.data.cards.find((card) => card.id === second.cardId)!;
    const backlog = snapshot.data.concepts.find((concept) => concept.id === backlogCard.conceptId)!;
    backlog.dueOn = '2025-01-01';
    await repo.importJsonSnapshot(JSON.stringify(snapshot));

    expect(await repo.getQueueStats('2026-11-15')).toMatchObject({
      newServedToday: 2,
      reviewServedToday: 0,
    });
    expect(await repo.nextReviewTask()).toMatchObject({
      task: null,
      stats: { reviewServedToday: 1, reviewRemaining: 0, completedToday: 1, backlog: 1 },
    });
    expect((await repo.getCardDetail(second.cardId)).concept.dueOn).toBe('2025-01-01');
  });

  it('refunds the review quota and rotates to the next due card when no answer was submitted', async () => {
    const { repo, driver, first, second } = await setupDueCards();
    const task = (await repo.nextReviewTask()).task!;
    expect(task.kind).toBe('review');
    expect(task.attempt.cardId).toBe(first.cardId);
    expect(task.stats.reviewServedToday).toBe(1);
    await repo.saveReviewDraft(task.attempt.id, '尚未提交的答案');

    await expect(repo.abandonAttempt(task.attempt.id)).resolves.toEqual({ ok: true, changed: true });
    await expect(repo.abandonAttempt(task.attempt.id)).resolves.toEqual({ ok: true, changed: false });
    const state = await driver.read();
    expect(state?.attempts.find((attempt) => attempt.id === task.attempt.id)).toMatchObject({
      status: 'abandoned',
      assignmentId: null,
    });
    expect(state?.dailyAssignments.map((assignment) => assignment.id)).not.toContain(task.assignmentId);
    expect(await repo.getQueueStats()).toMatchObject({
      reviewServedToday: 0,
      reviewRemaining: task.stats.reviewRemaining + 1,
    });
    expect((await repo.nextReviewTask()).task?.attempt.cardId).toBe(second.cardId);
  });

  it('keeps the consumed quota after insufficient evidence and advances to the next due card', async () => {
    const { repo, driver, first, second } = await setupDueCards();
    const task = (await repo.nextReviewTask()).task!;
    expect(task.kind).toBe('review');
    expect(task.attempt.cardId).toBe(first.cardId);
    await repo.submitAnswer(task.attempt.id, '核对编号之后。');
    const feedback = parseGradeResult(
      JSON.stringify({ verdict: 'insufficient_evidence', evidence: [] }),
      [{ chunkId: first.chunk.id, text: first.chunk.quoteExact, sourceTitle: null, label: null }],
      'test',
    );
    expect((await repo.saveAiFeedback(task.attempt.id, feedback)).status).toBe('insufficient');

    await expect(repo.abandonAttempt(task.attempt.id)).resolves.toEqual({ ok: true, changed: true });
    await expect(repo.abandonAttempt(task.attempt.id)).resolves.toEqual({ ok: true, changed: false });
    const state = await driver.read();
    expect(state?.attempts.find((attempt) => attempt.id === task.attempt.id)).toMatchObject({
      status: 'abandoned',
      assignmentId: task.assignmentId,
      firstAnswer: '核对编号之后。',
    });
    expect(state?.dailyAssignments.find((assignment) => assignment.id === task.assignmentId))
      .toMatchObject({ attemptId: task.attempt.id });
    expect(await repo.getQueueStats()).toMatchObject({
      reviewServedToday: 1,
      reviewRemaining: task.stats.reviewRemaining,
    });
    expect((await repo.getQueuePreview()).due.map((card) => card.id)).toEqual([second.cardId]);
    const next = await repo.nextReviewTask();
    expect(next.task?.attempt.cardId).toBe(second.cardId);
    expect(next.stats.reviewServedToday).toBe(2);
  });

  it('strips reference answers before firstAnswer and freezes question/revision against mid-flight card edits', async () => {
    const { repo } = makeRepo();
    const { chunk, cardId } = await setupActiveCard(repo, 'ai');

    const outcome = await repo.nextReviewTask();
    const attempt = outcome.task!.attempt;
    expect(attempt.revision.answer).toBe('');
    expect(attempt.card.answerPreview).toBe('');
    expect(attempt.card.question).toBe('条目何时移入绿色盒？');

    // Edit the card mid-flight while attempt is still open
    await repo.updateCard(cardId, {
      question: '修改后的新题干？',
      answer: '修改后的新答案。',
      evidenceChunkId: chunk.id,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: null,
    });

    // Reloading the open attempt must preserve the frozen original question & still hide answer
    const reloaded = await repo.getReviewTask(attempt.id);
    expect(reloaded.card.question).toBe('条目何时移入绿色盒？');
    expect(reloaded.revision.question).toBe('条目何时移入绿色盒？');
    expect(reloaded.revision.answer).toBe('');

    // Resolve the semantic edit back to active; the in-flight attempt stays frozen to V1!
    await repo.resolveCardRevision(cardId, 'keep');

    // Submitting firstAnswer unlocks V1 referenceAnswer while keeping firstAnswer immutable across practiceAnswer
    const submitted = await repo.submitAnswer(attempt.id, '登记完成后。');
    expect(submitted.revision.question).toBe('条目何时移入绿色盒？');
    expect(submitted.revision.answer).toBe('登记完成后。');
    expect(submitted.firstAnswer).toBe('登记完成后。');

    const practiced = await repo.practiceAnswer(attempt.id, '补充练习回答');
    expect(practiced.firstAnswer).toBe('登记完成后。');
    expect(practiced.practiceAnswers).toHaveLength(1);
  });

  it('submits and confirms an open frozen attempt while a semantic edit is still awaiting its schedule decision (A09)', async () => {
    const { repo, driver } = makeRepo();
    const { chunk, cardId } = await setupActiveCard(repo, 'self');
    const attempt = (await repo.nextReviewTask()).task!.attempt;
    await repo.updateCard(cardId, {
      question: '修订后：绿色盒用于存放什么条目？',
      answer: '已登记条目。',
      evidenceChunkId: chunk.id,
      evidenceExcerpt: '登记完成后从蓝色盒移入绿色盒。',
      exerciseOrigin: 'generated',
      originNote: null,
    });
    expect((await repo.getCardDetail(cardId)).summary.status).toBe('paused');

    const submitted = await repo.submitAnswer(attempt.id, '登记完成后。');
    expect(submitted.status).toBe('awaiting_self');
    expect(submitted.revisionId).toBe(attempt.revisionId);
    expect(submitted.revision.question).toBe('条目何时移入绿色盒？');
    expect(submitted.revision.answer).toBe('登记完成后。');

    const result = await repo.confirmReview({
      attemptId: attempt.id,
      grade: 2,
      idempotencyKey: 'paused-frozen-attempt',
    });
    expect(result.state).toBe('review');
    expect((await repo.getReviewTask(attempt.id)).status).toBe('confirmed');
    const saved = (await driver.read())!;
    expect(saved.reviews[0].revisionId).toBe(attempt.revisionId);
    expect((await repo.getCardDetail(cardId)).summary.status).toBe('paused');
    await repo.resolveCardRevision(cardId, 'keep');
    expect((await repo.getCardDetail(cardId)).summary.status).toBe('active');
  });

  it.each(['submit', 'confirm'] as const)('rejects %s of a frozen attempt on archived or draft cards', async (action) => {
    const { repo, driver } = makeRepo();
    const { cardId } = await setupActiveCard(repo, 'self');
    const attempt = (await repo.nextReviewTask()).task!.attempt;
    if (action === 'confirm') await repo.submitAnswer(attempt.id, '登记完成后。');
    const state = (await driver.read())!;
    const card = state.cards.find((item) => item.id === cardId)!;
    for (const status of ['archived', 'draft', 'active'] as const) {
      card.status = status;
      card.archivedAt = status === 'draft' ? null : '2026-11-15T08:00:00Z';
      const restored = new FoldRepository({
        driver: createMemoryDriver(state),
        credentialStore: createMemoryCredentialStore(),
      });
      const result = action === 'submit'
        ? restored.submitAnswer(attempt.id, '登记完成后。')
        : restored.confirmReview({ attemptId: attempt.id, grade: 2, idempotencyKey: 'blocked' });
      await expect(result).rejects.toMatchObject({ code: 'card_not_active' });
    }
  });

  it('handles 【想不起来】 as self-assessment with suggestedGrade 0', async () => {
    const { repo } = makeRepo();
    await setupActiveCard(repo, 'ai');
    const attempt = (await repo.nextReviewTask()).task!.attempt;

    const forgot = await repo.submitAnswer(attempt.id, '【想不起来】');
    expect(forgot.status).toBe('awaiting_self');
    expect(forgot.feedbackMode).toBe('self');
    expect(forgot.suggestedGrade).toBe(0);

    const res = await repo.confirmReview({
      attemptId: attempt.id,
      grade: 0,
      idempotencyKey: 'idem-forgot-1',
    });
    expect(res.state).toBe('relearning');
    expect(res.dueOn).toBe('2026-11-16');

    // Relearning concept with reps=0 must NOT leak back into new queue today
    const afterStats = await repo.getQueueStats();
    expect(afterStats.newAvailable).toBe(0);
    expect(afterStats.dueCount).toBe(0);
  });

  it('enforces objection, insufficient_evidence, ai_failed, idempotency conflict, and same-day concept blocks', async () => {
    const { repo } = makeRepo();
    const { chunk } = await setupActiveCard(repo, 'ai');
    const attempt = (await repo.nextReviewTask()).task!.attempt;
    await repo.submitAnswer(attempt.id, '核对编号之后。');

    // ai_failed blocks confirm until explicit switchToSelf or AI feedback
    await repo.saveAiFailure(attempt.id, '网络中断');
    await expect(
      repo.confirmReview({ attemptId: attempt.id, grade: 0, idempotencyKey: 'k1' }),
    ).rejects.toThrow(/AI 反馈失败/);

    // insufficient_evidence blocks confirm
    const insuff = parseGradeResult(
      JSON.stringify({ verdict: 'insufficient_evidence', evidence: [] }),
      [{ chunkId: chunk.id, text: chunk.quoteExact, sourceTitle: null, label: null }],
      'test',
    );
    await repo.saveAiFeedback(attempt.id, insuff);
    await expect(
      repo.confirmReview({ attemptId: attempt.id, grade: 0, idempotencyKey: 'k1' }),
    ).rejects.toThrow(/证据不足/);

    // Valid AI feedback, then objection blocks confirm until switchToSelf
    const wrongFb = parseGradeResult(
      JSON.stringify({
        verdict: 'wrong',
        observed_errors: ['应为登记完成后'],
        evidence: [{ chunk_id: chunk.id, excerpt: '登记完成后从蓝色盒移入绿色盒。' }],
      }),
      [{ chunkId: chunk.id, text: chunk.quoteExact, sourceTitle: null, label: null }],
      'test',
    );
    await repo.saveAiFeedback(attempt.id, wrongFb);
    await repo.raiseObjection(attempt.id, '题面表述有歧义');
    await expect(
      repo.confirmReview({ attemptId: attempt.id, grade: 2, idempotencyKey: 'k1' }),
    ).rejects.toThrow(/异议状态/);

    // Explicit switchToSelf resolves open objection and allows confirm
    await repo.switchToSelf(attempt.id);
    const confirmed = await repo.confirmReview({
      attemptId: attempt.id,
      grade: 2,
      idempotencyKey: 'idem-same-key',
    });
    expect(confirmed.alreadyExisted).toBe(false);
    expect(confirmed.state).toBe('review');

    // Replay with identical key + grade returns existing result with alreadyExisted=true
    const replayed = await repo.confirmReview({
      attemptId: attempt.id,
      grade: 2,
      idempotencyKey: 'idem-same-key',
    });
    expect(replayed.alreadyExisted).toBe(true);
    expect(replayed.reviewId).toBe(confirmed.reviewId);

    // Replay with identical key + DIFFERENT grade triggers idempotency_conflict
    await expect(
      repo.confirmReview({
        attemptId: attempt.id,
        grade: 1,
        idempotencyKey: 'idem-same-key',
      }),
    ).rejects.toThrow(/已拒绝复用旧结果/);
  });

  it('recovers interrupted streaming messages and grading attempts safely', async () => {
    const { repo } = makeRepo();
    const { src } = await setupActiveCard(repo, 'ai');
    const ses = await repo.createSession({ chunkId: src.chunks[0].id, name: '中断测试' });
    const turn = await repo.appendChatTurn(ses.session.id, '请解释');
    expect(turn.assistantMessage.status).toBe('streaming');

    const att = (await repo.nextReviewTask()).task!.attempt;
    await repo.submitAnswer(att.id, '登记完成后。'); // status becomes 'grading'

    await repo.recoverInterruptedState();

    const sesAfter = await repo.getSession(ses.session.id);
    expect(sesAfter.messages[1].status).toBe('failed');
    const attAfter = await repo.getReviewTask(att.id);
    expect(attAfter.status).toBe('ai_failed');
    expect(attAfter.firstAnswer).toBe('登记完成后。');
  });
});

describe('Unified Guided Study flow & BYOK snapshot boundary', () => {
  it('creates real Source, Concept, Card, and Review records for Guided Study and enforces blind recall', async () => {
    const { repo } = makeRepo();
    const sources = findCatalogSources('物理');
    const lesson = simulateGuidedLesson('物理', sources);

    const run1 = await repo.createGuidedLesson({ topic: '物理', sources, lesson });
    expect(run1.stage).toBe('read');
    expect(run1.total).toBe(3);

    // Unified DB now contains real source, 3 concepts, and 3 guided active cards
    expect(await repo.listSources()).toHaveLength(1);
    expect(await repo.listCards('active')).toHaveLength(3);

    if (run1.stage !== 'read') throw new Error('expected read');
    const run2 = await repo.startGuidedQuestion(run1.lesson.id, run1.cardId);
    expect(run2.stage).toBe('question');
    // Blind recall check: question stage must NOT expose referenceAnswer or source
    expect('referenceAnswer' in run2).toBe(false);
    expect('source' in run2).toBe(false);

    if (run2.stage !== 'question') throw new Error('expected question');
    const run3 = await repo.submitGuidedAnswer(run2.attemptId, '法线垂直于反射面');
    expect(run3.stage).toBe('compare');
    if (run3.stage !== 'compare') throw new Error('expected compare');
    expect(run3.referenceAnswer.length).toBeGreaterThan(0);

    const run4 = await repo.confirmGuidedAnswer(run3.attemptId, 2);
    expect(run4.current).toBe(2);
    expect(run4.stage).toBe('read');
  });

  it('clears API key on baseUrl change, excludes secrets from export, and refuses bad snapshot import without mutating DB', async () => {
    const { repo } = makeRepo();
    await repo.saveModelConfig({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
      apiKey: 'sk-live-secret',
    });
    expect((await repo.getModelStatus()).hasApiKey).toBe(true);

    // Export must never contain the API key
    const exported = await repo.exportJsonSnapshot();
    expect(exported.content).not.toContain('sk-live-secret');

    // Changing baseUrl without passing new apiKey must clear old key
    await repo.saveModelConfig({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
    });
    expect((await repo.getModelStatus()).hasApiKey).toBe(false);

    // Re-save key on OpenAI, export, add a source, then attempt invalid JSON import
    await repo.saveModelConfig({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-keep-me',
    });
    const exportedOpenAi = await repo.exportJsonSnapshot();
    expect(exportedOpenAi.content).not.toContain('sk-keep-me');

    await repo.importSource({ title: '现有重要资料', kind: 'md', text: '不能被损坏导入覆盖。' });

    await expect(repo.importJsonSnapshot('{broken json')).rejects.toThrow();
    expect((await repo.listSources())[0].title).toBe('现有重要资料');

    // Valid import restores snapshot while preserving BYOK key bound to the same endpoint
    const res = await repo.importJsonSnapshot(exportedOpenAi.content);
    expect(res.importedSources).toBe(0);
    expect(await repo.listSources()).toEqual([]);
    expect((await repo.getModelConfig()).apiKey).toBe('sk-keep-me');

    // Importing a snapshot that switches baseUrl back to DeepSeek must NOT leak OpenAI's key to DeepSeek
    await repo.importJsonSnapshot(exported.content);
    expect((await repo.getModelConfig()).apiKey).toBe('');
  });
});

describe('batch cards, source extraction, insights, and free practice', () => {
  it('imports a batch atomically, reuses concepts, and can accept selected drafts', async () => {
    const { repo, driver } = makeRepo();
    const before = await driver.read();
    await expect(
      repo.batchCreateCards([
        { conceptName: '光学', question: '反射角等于什么？', answer: '入射角。' },
        { conceptName: '光学', question: '另一题？', answer: '   ' },
      ]),
    ).rejects.toMatchObject({ code: 'card_incomplete' });
    expect(await driver.read()).toEqual(before);

    const imported = await repo.batchCreateCards([
      { conceptName: '光学', question: '反射角等于什么？', answer: '入射角。' },
      { conceptName: '光学', question: '法线与反射面是什么关系？', answer: '二者相互垂直。' },
    ]);
    expect(imported).toMatchObject({ createdCount: 2, autoAccepted: false });
    expect(imported.cards.map((card) => card.status)).toEqual(['draft', 'draft']);
    expect(imported.cards[0].conceptId).toBe(imported.cards[1].conceptId);
    expect(await repo.batchAcceptDrafts([imported.cards[0].id])).toEqual({ acceptedCount: 1 });
    expect((await repo.getCardDetail(imported.cards[0].id)).summary.status).toBe('active');
    expect((await repo.getCardDetail(imported.cards[1].id)).summary.status).toBe('draft');
    expect(await repo.batchAcceptDrafts()).toEqual({ acceptedCount: 1 });
    await expect(repo.batchCreateCards([])).rejects.toMatchObject({ code: 'empty_batch' });
  });

  it('extracts source cards with exact UTF-16 anchors and skips duplicates on repeat', async () => {
    const { repo } = makeRepo();
    const text = '# 🧪 化学笔记\n\n😀 氧化是物质失去电子并使化合价升高的过程。\n\n还原指物质得到电子且化合价降低。';
    const source = await repo.importSource({ title: '化学笔记', kind: 'md', text });
    const extracted = await repo.extractDraftCardsFromSource(source.source.id);
    expect(extracted.createdCount).toBe(2);
    expect(extracted.cards.every((card) => card.status === 'draft')).toBe(true);
    expect(extracted.cards.every((card) => card.exerciseOrigin === 'adapted')).toBe(true);
    const detail = await repo.getSource(source.source.id);
    for (const card of extracted.cards) {
      expect(card.evidenceExcerpt.length).toBeGreaterThan(0);
      const anchor = detail.chunks.find((chunk) => chunk.quoteExact === card.evidenceExcerpt);
      expect(anchor).toBeDefined();
      expect(text.slice(anchor!.startUtf16, anchor!.endUtf16)).toBe(anchor!.quoteExact);
    }
    const repeated = await repo.extractDraftCardsFromSource(source.source.id, source.revision.id);
    expect(repeated).toMatchObject({ createdCount: 0, skippedDuplicates: 2, cards: [] });
    expect(await repo.listCards()).toHaveLength(2);
  });

  it('computes insights and keeps practice listing strictly read-only', async () => {
    const { repo, driver } = makeRepo('2026-12-03T08:00:00Z');
    const source = await repo.importSource({
      title: '复习材料',
      kind: 'md',
      text: '# 规则\n\n请求是客户端向服务器提出的数据交换要求。',
    });
    const active = await repo.batchCreateCards(
      [
        { conceptName: '请求', question: '请求是什么？', answer: '客户端向服务器提出的数据交换要求。' },
        { conceptName: '请求', question: '请求包含什么？', answer: '方法、路径和请求头。' },
      ],
      { autoAccept: true },
    );
    const draft = await repo.batchCreateCards([
      { conceptName: '草稿', question: '草稿题目？', answer: '草稿答案。' },
    ]);
    const sourceDraft = await repo.createCardDraft({
      conceptName: '请求定义',
      question: '原文怎样定义请求？',
      answer: '客户端向服务器提出的数据交换要求。',
      evidenceChunkId: source.chunks[0].id,
      evidenceExcerpt: source.chunks[0].quoteExact,
      exerciseOrigin: 'adapted',
      originNote: null,
      mode: 'self',
      sessionId: null,
    });
    await repo.acceptCard(sourceDraft.summary.id);
    const insights = await repo.getLearningInsights();
    expect(insights).toMatchObject({
      localDate: '2026-12-03',
      activeCardCount: 3,
      draftCount: 1,
      practiceSources: [{ id: source.source.id, title: '复习材料', count: 1 }],
    });
    expect(active.cards.every((card) => card.status === 'active')).toBe(true);
    expect(draft.cards[0].status).toBe('draft');
    expect((await repo.listPracticeCards()).map((card) => card.cardId)).toEqual([
      ...active.cards.map((card) => card.id),
      sourceDraft.summary.id,
    ]);
    expect((await repo.listPracticeCards({ kind: 'source', sourceId: source.source.id })).map((card) => card.cardId))
      .toEqual([sourceDraft.summary.id]);

    const before = await driver.read();
    await repo.listPracticeCards({ kind: 'all', shuffle: true });
    await repo.listPracticeCards({ kind: 'weak' });
    await repo.getLearningInsights();
    const after = await driver.read();
    expect(after).toEqual(before);
    expect(after?.attempts).toEqual(before?.attempts);
    expect(after?.reviews).toEqual(before?.reviews);
    expect(after?.dailyAssignments).toEqual(before?.dailyAssignments);
    expect(after?.concepts).toEqual(before?.concepts);
  });
});

function makeSharedTabs() {
  let revision: string | null = null;
  let lock: Promise<unknown> = Promise.resolve();
  const sync: TabSync = {
    readRevision: () => revision,
    publishRevision: (next) => {
      revision = next;
    },
    withLock: (task) => {
      const run = lock.then(task);
      lock = run.catch(() => undefined);
      return run;
    },
  };
  const driver = createMemoryDriver();
  const open = () => new FoldRepository({ driver, credentialStore: createMemoryCredentialStore(), tabSync: sync });
  return { driver, open };
}

describe('storage robustness', () => {
  it('does not lose another tab\'s writes when both tabs hold a cached snapshot', async () => {
    const { driver, open } = makeSharedTabs();
    const tabA = open();
    const tabB = open();
    // Both tabs load (and cache) the empty database.
    expect(await tabA.listCards()).toEqual([]);
    expect(await tabB.listCards()).toEqual([]);

    await tabA.batchCreateCards([{ conceptName: '甲', question: '甲是什么？', answer: '甲。' }], { autoAccept: true });
    // Tab B sees A's card instead of its stale cache...
    expect((await tabB.listCards()).map((c) => c.conceptName)).toEqual(['甲']);
    // ...and its own write builds on top of it rather than overwriting it.
    await tabB.batchCreateCards([{ conceptName: '乙', question: '乙是什么？', answer: '乙。' }], { autoAccept: true });

    const stored = await driver.read();
    expect(stored?.cards.length).toBe(2);
    expect((await tabA.listCards()).length).toBe(2);
  });

  it('keeps concurrent writes from two tabs instead of last-writer-wins', async () => {
    const { driver, open } = makeSharedTabs();
    const tabA = open();
    const tabB = open();
    await Promise.all([tabA.listCards(), tabB.listCards()]);
    await Promise.all([
      tabA.batchCreateCards([{ conceptName: '甲', question: '甲？', answer: '甲。' }]),
      tabB.batchCreateCards([{ conceptName: '乙', question: '乙？', answer: '乙。' }]),
    ]);
    expect((await driver.read())?.cards.length).toBe(2);
  });

  it('surfaces write failures instead of silently switching to a volatile backend', async () => {
    const fakeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    } as Storage;
    const prevLs = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = fakeStorage;
    try {
      const driver = createAutoDriver();
      const repo = new FoldRepository({ driver, credentialStore: createMemoryCredentialStore(), tabSync: null });
      await expect(repo.importSource({ title: '会失败', kind: 'md', text: '一段原文。' }))
        .rejects.toMatchObject({ code: 'storage_quota_exceeded' });
      // Still bound to localStorage: never quietly degrades to memory mid-session.
      expect(driver.kind).toBe('localstorage');
      // The failed write was not applied to the in-memory view either.
      expect(await repo.listSources()).toEqual([]);
    } finally {
      if (prevLs === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevLs;
    }
  });

  it('stores idempotency records without the overview snapshot and still replays them', async () => {
    const { repo, driver } = makeRepo();
    await repo.batchCreateCards([{ conceptName: '甲', question: '甲是什么？', answer: '甲。' }], { autoAccept: true, mode: 'self' });
    const { task } = await repo.nextReviewTask();
    if (!task) throw new Error('expected a task');
    await repo.submitAnswer(task.attempt.id, '甲');
    const first = await repo.confirmReview({ attemptId: task.attempt.id, grade: 2, idempotencyKey: 'key-1' });
    const stored = await driver.read();
    expect(stored?.idempotency).toHaveLength(1);
    expect(stored?.idempotency[0].response.overview).toBeUndefined();

    const replay = await repo.confirmReview({ attemptId: task.attempt.id, grade: 2, idempotencyKey: 'key-1' });
    expect(replay.alreadyExisted).toBe(true);
    expect(replay.dueOn).toBe(first.dueOn);
    expect(replay.overview.completedToday).toBe(1);
  });

  it('prunes idempotency records older than a week', async () => {
    const { repo, driver, setNow } = makeRepo('2026-11-01T08:00:00Z');
    await repo.batchCreateCards(
      [
        { conceptName: '甲', question: '甲是什么？', answer: '甲。' },
        { conceptName: '乙', question: '乙是什么？', answer: '乙。' },
      ],
      { autoAccept: true, mode: 'self' },
    );
    for (const [iso, key] of [['2026-11-01T08:00:00Z', 'old'], ['2026-11-15T08:00:00Z', 'new']] as const) {
      setNow(iso);
      const { task } = await repo.nextReviewTask();
      if (!task) throw new Error('expected a task');
      await repo.submitAnswer(task.attempt.id, '答');
      await repo.confirmReview({ attemptId: task.attempt.id, grade: 2, idempotencyKey: key });
    }
    expect((await driver.read())?.idempotency.map((rec) => rec.key)).toEqual(['new']);
  });

  it('returns read results that cannot alias the cached database', async () => {
    const { repo } = makeRepo();
    const settings = await repo.getStudySettings();
    settings.dailyNew = 999;
    expect((await repo.getStudySettings()).dailyNew).not.toBe(999);
  });

  it('does not roll back cache or drop committed writes when a slow read finishes after mutate', async () => {
    let revision: string | null = null;
    let lock: Promise<unknown> = Promise.resolve();
    const sync: TabSync = {
      readRevision: () => revision,
      publishRevision: (next) => {
        revision = next;
        return true;
      },
      withLock: (task) => {
        const run = lock.then(task);
        lock = run.catch(() => undefined);
        return run;
      },
    };
    const backing = createMemoryDriver();
    let holdNextRead = false;
    let releaseRead: (() => void) | null = null;
    let readStarted: (() => void) | null = null;
    const readStartedPromise = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const slowDriver: StorageDriver = {
      kind: 'indexeddb',
      async read() {
        const snap = await backing.read();
        if (holdNextRead) {
          holdNextRead = false;
          readStarted?.();
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
        }
        return snap;
      },
      write: (state) => backing.write(state),
      clear: () => backing.clear(),
    };

    const repo = new FoldRepository({
      driver: slowDriver,
      credentialStore: createMemoryCredentialStore(),
      tabSync: sync,
    });
    await repo.batchCreateCards([{ conceptName: '甲', question: '甲？', answer: '甲。' }], { autoAccept: true });

    // Force next readOnly() to miss cache and suspend while holding the old snapshot.
    revision = 'external-rev';
    holdNextRead = true;
    const slowRead = repo.listCards();
    await readStartedPromise;

    // A concurrent write commits on the same tab before the slow read resolves.
    await repo.batchCreateCards([{ conceptName: '乙', question: '乙？', answer: '乙。' }], { autoAccept: true });
    releaseRead!();
    await slowRead;

    // Subsequent writes must still include 乙 instead of resurrecting the stale snapshot.
    await repo.batchCreateCards([{ conceptName: '丙', question: '丙？', answer: '丙。' }], { autoAccept: true });
    const storedNames = ((await backing.read())?.concepts ?? []).map((c) => c.name);
    expect(storedNames).toEqual(['甲', '乙', '丙']);
  });

  it('skips storage writes on clean recovery and still boots when storage is full', async () => {
    const seedDriver = createMemoryDriver();
    const seedRepo = new FoldRepository({
      driver: seedDriver,
      credentialStore: createMemoryCredentialStore(),
      tabSync: null,
    });
    await seedRepo.batchCreateCards([{ conceptName: '已有卡', question: 'Q', answer: 'A' }], { autoAccept: true });
    const existing = await seedDriver.read();

    let writes = 0;
    const fullDriver: StorageDriver = {
      kind: 'indexeddb',
      read: async () => (existing ? (JSON.parse(JSON.stringify(existing)) as FoldDatabaseState) : null),
      write: async () => {
        writes += 1;
        throw new DomainError('storage_write_failed', '存储空间不足');
      },
      clear: async () => undefined,
    };

    const prevRepo = appService.getRepository();
    try {
      appService.setRepository(
        new FoldRepository({
          driver: fullDriver,
          credentialStore: createMemoryCredentialStore(),
          tabSync: null,
        }),
      );
      const bootstrap = await appService.bootstrap();
      expect(writes).toBe(0);
      expect(bootstrap.overview.newAvailable).toBe(1);
    } finally {
      appService.setRepository(prevRepo);
    }
  });

  it('persists legacy localStorage snapshot into IndexedDB and clears the old key', async () => {
    const seedDriver = createMemoryDriver();
    const seedRepo = new FoldRepository({
      driver: seedDriver,
      credentialStore: createMemoryCredentialStore(),
      tabSync: null,
    });
    await seedRepo.batchCreateCards([{ conceptName: '旧卡', question: 'Q', answer: 'A' }], { autoAccept: true });
    const legacy = await seedDriver.read();

    const lsMap = new Map<string, string>([['fold:db:v1', JSON.stringify(legacy)]]);
    const fakeLs = {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMap.set(k, v);
      },
      removeItem: (k: string) => {
        lsMap.delete(k);
      },
      clear: () => lsMap.clear(),
      key: () => null,
      get length() {
        return lsMap.size;
      },
    } as Storage;

    let idbRecord: unknown = undefined;
    const fakeIdb = {
      open: () => {
        const req: Record<string, unknown> = {};
        setTimeout(() => {
          const db = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => undefined,
            close: () => undefined,
            transaction: () => {
              const tx: Record<string, unknown> = {};
              const store = {
                get: () => {
                  const getReq: Record<string, unknown> = {};
                  setTimeout(() => {
                    getReq.result = idbRecord;
                    (getReq.onsuccess as (() => void) | undefined)?.();
                  }, 0);
                  return getReq;
                },
                put: (val: unknown) => {
                  idbRecord = val;
                  setTimeout(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  }, 0);
                },
                delete: () => {
                  idbRecord = undefined;
                  setTimeout(() => {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  }, 0);
                },
              };
              return Object.assign(tx, { objectStore: () => store });
            },
          };
          req.result = db;
          (req.onsuccess as (() => void) | undefined)?.();
        }, 0);
        return req;
      },
    };

    const prevLs = (globalThis as Record<string, unknown>).localStorage;
    const prevIdb = (globalThis as Record<string, unknown>).indexedDB;
    (globalThis as Record<string, unknown>).localStorage = fakeLs;
    (globalThis as Record<string, unknown>).indexedDB = fakeIdb;
    try {
      const driver = createAutoDriver();
      const first = await driver.read();
      const second = await driver.read();
      expect(driver.kind).toBe('indexeddb');
      expect(first?.cards.length).toBe(1);
      expect(second?.cards.length).toBe(1);
      expect(lsMap.has('fold:db:v1')).toBe(false);
    } finally {
      if (prevLs === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevLs;
      if (prevIdb === undefined) delete (globalThis as Record<string, unknown>).indexedDB;
      else (globalThis as Record<string, unknown>).indexedDB = prevIdb;
    }
  });

  it('keeps legacy localStorage intact when IndexedDB fails to write during migration', async () => {
    const seedDriver = createMemoryDriver();
    const seedRepo = new FoldRepository({
      driver: seedDriver,
      credentialStore: createMemoryCredentialStore(),
      tabSync: null,
    });
    await seedRepo.batchCreateCards([{ conceptName: '保留旧卡', question: 'Q', answer: 'A' }], { autoAccept: true });
    const legacy = await seedDriver.read();

    const lsMap = new Map<string, string>([['fold:db:v1', JSON.stringify(legacy)]]);
    const fakeLs = {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMap.set(k, v);
      },
      removeItem: (k: string) => {
        lsMap.delete(k);
      },
      clear: () => lsMap.clear(),
      key: () => null,
      get length() {
        return lsMap.size;
      },
    } as Storage;

    const readOnlyIdb = {
      open: () => {
        const req: Record<string, unknown> = {};
        setTimeout(() => {
          const db = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => undefined,
            close: () => undefined,
            transaction: () => {
              const tx: Record<string, unknown> = {};
              const store = {
                get: () => {
                  const getReq: Record<string, unknown> = {};
                  setTimeout(() => {
                    getReq.result = undefined;
                    (getReq.onsuccess as (() => void) | undefined)?.();
                  }, 0);
                  return getReq;
                },
                put: () => {
                  setTimeout(() => {
                    tx.error = new Error('IDB read-only');
                    (tx.onerror as (() => void) | undefined)?.();
                  }, 0);
                },
              };
              return Object.assign(tx, { objectStore: () => store });
            },
          };
          req.result = db;
          (req.onsuccess as (() => void) | undefined)?.();
        }, 0);
        return req;
      },
    };

    const prevLs = (globalThis as Record<string, unknown>).localStorage;
    const prevIdb = (globalThis as Record<string, unknown>).indexedDB;
    (globalThis as Record<string, unknown>).localStorage = fakeLs;
    (globalThis as Record<string, unknown>).indexedDB = readOnlyIdb;
    try {
      const driver = createAutoDriver();
      const loaded = await driver.read();
      expect(driver.kind).toBe('localstorage');
      expect(loaded?.cards.length).toBe(1);
      expect(lsMap.has('fold:db:v1')).toBe(true);
    } finally {
      if (prevLs === undefined) delete (globalThis as Record<string, unknown>).localStorage;
      else (globalThis as Record<string, unknown>).localStorage = prevLs;
      if (prevIdb === undefined) delete (globalThis as Record<string, unknown>).indexedDB;
      else (globalThis as Record<string, unknown>).indexedDB = prevIdb;
    }
  });

  it('does not thrash storage reads when publishRevision fails', async () => {
    const backing = createMemoryDriver();
    let reads = 0;
    const countedDriver: StorageDriver = {
      kind: 'indexeddb',
      async read() {
        reads += 1;
        return backing.read();
      },
      write: (s) => backing.write(s),
      clear: () => backing.clear(),
    };
    const failingSync: TabSync = {
      readRevision: () => 'stuck-rev',
      publishRevision: () => false,
      withLock: (task) => task(),
    };
    const repo = new FoldRepository({
      driver: countedDriver,
      credentialStore: createMemoryCredentialStore(),
      tabSync: failingSync,
    });
    await repo.batchCreateCards([{ conceptName: '甲', question: 'Q', answer: 'A' }], { autoAccept: true });
    const readsAfterWrite = reads;
    await repo.listCards();
    await repo.listCards();
    expect(reads).toBe(readsAfterWrite);
  });
});
