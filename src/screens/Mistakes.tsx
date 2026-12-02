import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Download, Dumbbell, ExternalLink, Pause, PenLine, Save } from 'lucide-react';

import { ClozeText } from '@/components/ClozeText';
import type { PrintSheetCard } from '@/domain/print-sheet';
import { exportMistakeNotebookMarkdown } from '@/domain/mistakes';
import { detectLeeches, type LeechAction } from '@/domain/leech';
import type { MistakeEntry, TagCount } from '@/domain/types';
import { hasCloze, stripClozeToPlainAnswer } from '@/domain/cloze';
import { normalizeError } from '@/lib/errors';
import { downloadText } from '@/services/files';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

const PrintSheetModal = lazy(() => import('@/components/PrintSheetModal').then((module) => ({ default: module.PrintSheetModal })));

type MistakeReason = 'all' | 'lapses' | 'wrong';

const filters: Array<{ value: MistakeReason; label: string }> = [
  { value: 'all', label: '全部错题' },
  { value: 'lapses', label: '遗忘重学' },
  { value: 'wrong', label: 'AI 判错' },
];

const actionLabel: Record<LeechAction, string> = {
  split: '建议拆分',
  rewrite: '建议改写',
  pause: '建议暂停',
};

export function MistakesScreen() {
  const navigate = useApp((state) => state.navigate);
  const toast = useApp((state) => state.toast);
  const refreshOverview = useApp((state) => state.refreshOverview);
  const [reason, setReason] = useState<MistakeReason>('all');
  const [tag, setTag] = useState('');
  const [mistakes, setMistakes] = useState<MistakeEntry[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [weakCount, setWeakCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [savingCardId, setSavingCardId] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [pausingCardId, setPausingCardId] = useState<string | null>(null);
  const [pausedIds, setPausedIds] = useState<Record<string, boolean>>({});
  const [leechExpanded, setLeechExpanded] = useState(false);
  const leechReport = useMemo(() => detectLeeches(mistakes), [mistakes]);

  useEffect(() => {
    let cancelled = false;

    async function loadMistakes() {
      setLoading(true);
      setLoadError('');
      try {
        const entries = await appService.listMistakes({ reason, tag: tag || null });
        if (cancelled) return;
        setMistakes(entries);
        setNotes(Object.fromEntries(entries.map((entry) => [entry.cardId, entry.mistakeNote ?? ''])));
      } catch (error) {
        if (!cancelled) setLoadError(normalizeError(error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadMistakes();
    return () => {
      cancelled = true;
    };
  }, [reason, tag]);

  useEffect(() => {
    let cancelled = false;

    async function loadMetadata() {
      const [tagResult, insightsResult] = await Promise.allSettled([
        appService.listTags(),
        appService.learningInsights(),
      ]);
      if (cancelled) return;
      if (tagResult.status === 'fulfilled') setTags(tagResult.value);
      if (insightsResult.status === 'fulfilled') setWeakCount(insightsResult.value.weakCount);
    }

    void loadMetadata();
    return () => {
      cancelled = true;
    };
  }, []);

  function exportNotebook() {
    const markdown = exportMistakeNotebookMarkdown(mistakes, '折页错题复盘讲义');
    const downloaded = downloadText('折页错题复盘讲义.md', markdown, 'text/markdown;charset=utf-8');
    if (downloaded) {
      toast('success', '错题讲义已导出', `共 ${mistakes.length} 道错题。`);
    } else {
      toast('error', '导出失败', '当前环境无法下载文件。');
    }
  }

  const saveNote = useCallback(async (entry: MistakeEntry) => {
    setSavingCardId(entry.cardId);
    const note = (notes[entry.cardId] ?? '').trim();
    try {
      await appService.updateCardMistakeNote(entry.cardId, note || null);
      setMistakes((current) => current.map((item) =>
        item.cardId === entry.cardId ? { ...item, mistakeNote: note || null } : item,
      ));
      setNotes((current) => ({ ...current, [entry.cardId]: note }));
      toast('success', '复盘笔记已保存', 'SM-2 排期保持不变。');
    } catch (error) {
      toast('error', '复盘笔记未保存', normalizeError(error).message);
    } finally {
      setSavingCardId(null);
    }
  }, [notes, toast]);

  async function pauseLeech(cardId: string) {
    const entry = mistakes.find((item) => item.cardId === cardId);
    if (pausingCardId !== null || pausedIds[cardId] || !entry || entry.cardStatus === 'paused' || entry.cardStatus === 'draft') return;
    setPausingCardId(cardId);
    try {
      await appService.pauseCard(cardId, '顽固卡暂停整理');
      setPausedIds((current) => ({ ...current, [cardId]: true }));
      await refreshOverview();
      toast('success', '已暂停减负', '卡片已移出复习队列，历史记录与错题复盘仍完整保留。');
    } catch (error) {
      toast('error', '暂停失败', normalizeError(error).message);
    } finally {
      setPausingCardId(null);
    }
  }

  return (
    <div className="mistakes-screen">
      <div className="mistakes-head">
        <button type="button" className="btn btn-ghost" onClick={() => navigate({ name: 'today' })}>
          <ArrowLeft size={14} aria-hidden="true" />
          返回
        </button>
        <div className="mistakes-title-block">
          <div className="eyebrow">复盘与巩固</div>
          <h1>错题本</h1>
          <p>聚合遗忘次数 &gt;= 1、重学状态与 AI 判错/部分正确卡片，复盘笔记不改动 SM-2 排期</p>
        </div>
        <div className="mistakes-head-actions">
          {weakCount > 0 ? (
            <button
              type="button"
              className="btn btn-subtle"
              onClick={() => navigate({ name: 'practice', scope: { kind: 'weak' } })}
            >
              <Dumbbell size={14} aria-hidden="true" />
              薄弱专项刷题
            </button>
          ) : null}
          <button type="button" className="btn btn-primary" onClick={exportNotebook}>
            <Download size={14} aria-hidden="true" />
            导出错题讲义 (.md)
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={mistakes.length === 0}
            onClick={() => setPrintOpen(true)}
          >
            打印错题卷
          </button>
        </div>
      </div>

      <div className="mistakes-filters" aria-label="错题筛选">
        <div className="mistake-filter-tabs" role="group" aria-label="按错题类型筛选">
          {filters.map((filter) => (
            <button
              key={filter.value}
              type="button"
              className={`btn ${reason === filter.value ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={reason === filter.value}
              onClick={() => setReason(filter.value)}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <label className="mistake-tag-filter">
          <span className="sr-only">按标签筛选</span>
          <select aria-label="按标签筛选" value={tag} onChange={(event) => setTag(event.target.value)}>
            <option value="">全部标签</option>
            {tags.map((item) => <option key={item.tag} value={item.tag}>{item.tag}</option>)}
          </select>
        </label>
      </div>

      {loading ? <p className="mistakes-empty" role="status">正在读取错题…</p> : null}
      {!loading && loadError ? <p className="mistakes-empty" role="alert">{loadError}</p> : null}
      {!loading && !loadError && mistakes.length === 0 ? (
        <p className="mistakes-empty">暂无错题记录</p>
      ) : null}

      {!loading && !loadError && leechReport.totalLeeches > 0 ? (
        <section className="leech-radar-panel" aria-label="顽固卡雷达">
          <div className="leech-radar-head">
            <AlertTriangle size={16} aria-hidden="true" />
            <h2>顽固卡雷达</h2>
            <span className="chip chip-amber">
              共 {leechReport.totalLeeches} 张{leechReport.criticalCount > 0 ? ` · 严重 ${leechReport.criticalCount} 张` : ''}
            </span>
            <p>反复遗忘或答错的卡片，建议改写、拆分，或暂时暂停，减轻复习负担。</p>
          </div>
          <div className="leech-radar-list">
            {(leechExpanded ? leechReport.items : leechReport.items.slice(0, 5)).map((item) => {
              const isPaused = item.entry.cardStatus === 'paused' || Boolean(pausedIds[item.entry.cardId]);
              const isDraft = item.entry.cardStatus === 'draft';
              const isPausing = pausingCardId === item.entry.cardId;
              return (
                <article className="leech-row" key={item.entry.cardId}>
                <div className="leech-row-head">
                  <strong>{item.entry.conceptName}</strong>
                  <span className={`chip ${item.severity === 'critical' ? 'chip-danger' : 'chip-amber'}`}>
                    {item.severity === 'critical' ? '严重' : '关注'}
                  </span>
                  <span className="chip chip-plain">{actionLabel[item.recommendedAction]}</span>
                </div>
                <p className="leech-row-meta">{item.reasons.join(' · ')}</p>
                <p className="leech-row-advice">{item.advice}</p>
                <div className="leech-row-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-subtle"
                    onClick={() => navigate({ name: 'card', cardId: item.entry.cardId })}
                  >
                    <PenLine size={13} aria-hidden="true" />
                    去改写
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={isPaused || isDraft || isPausing}
                    onClick={() => void pauseLeech(item.entry.cardId)}
                  >
                    <Pause size={13} aria-hidden="true" />
                    {isPaused ? '已暂停' : isDraft ? '草稿未入队' : isPausing ? '正在暂停…' : '暂停减负'}
                  </button>
                </div>
                </article>
              );
            })}
          </div>
          {leechReport.items.length > 5 ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-expanded={leechExpanded}
              onClick={() => setLeechExpanded((expanded) => !expanded)}
            >
              {leechExpanded ? '收起多余顽固卡' : `展开全部 ${leechReport.items.length} 张`}
            </button>
          ) : null}
        </section>
      ) : null}

      <div className="mistakes-list">
        {mistakes.map((entry) => (
          <article className="mistake-card" key={entry.cardId}>
            <div className="mistake-card-head">
              <div>
                <h2>{entry.conceptName}</h2>
                <div className="mistake-tags">
                  {entry.tags.map((item) => <span className="tag-chip" key={item}>{item}</span>)}
                </div>
              </div>
              <div className="mistake-badges">
                {entry.lapses > 0 ? <span className="chip chip-amber">遗忘 {entry.lapses} 次</span> : null}
                {entry.wrongCount + entry.partialCount > 0 ? (
                  <span className="chip chip-rose">判错 {entry.wrongCount + entry.partialCount} 次</span>
                ) : null}
                {entry.sourceTitle ? <span className="chip">{entry.sourceTitle}</span> : null}
              </div>
            </div>

            <div className="mistake-content-block">
              <h3>题目</h3>
              <p>{hasCloze(entry.question)
                ? <ClozeText text={entry.question} revealed />
                : entry.question || '暂无题目内容'}</p>
            </div>
            <div className="mistake-content-block">
              <h3>参考答案</h3>
              <p>{hasCloze(entry.answer) ? stripClozeToPlainAnswer(entry.answer) : entry.answer || '暂无参考答案'}</p>
            </div>

            {entry.latestObservedErrors.length > 0 ? (
              <div className="mistake-errors">
                <h3>最近易错点</h3>
                <ul>{entry.latestObservedErrors.map((error, index) => <li key={`${index}-${error}`}>{error}</li>)}</ul>
              </div>
            ) : null}

            <div className="mistake-note-box">
              <label htmlFor={`mistake-note-${entry.cardId}`}>复盘笔记</label>
              <textarea
                id={`mistake-note-${entry.cardId}`}
                rows={3}
                value={notes[entry.cardId] ?? ''}
                onChange={(event) => setNotes((current) => ({ ...current, [entry.cardId]: event.target.value }))}
                placeholder="记下这次错在哪里、下次如何识别…"
              />
              <div className="mistake-note-actions">
                <button
                  type="button"
                  className="btn btn-subtle"
                  disabled={savingCardId === entry.cardId}
                  onClick={() => void saveNote(entry)}
                >
                  <Save size={14} aria-hidden="true" />
                  {savingCardId === entry.cardId ? '正在保存…' : '保存复盘笔记'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => navigate({ name: 'card', cardId: entry.cardId })}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  查看原卡
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>

      <Suspense fallback={null}>
        {printOpen ? (
          <PrintSheetModal
            open={printOpen}
            title="折页错题默写卷"
            cards={mistakes.map((mistake): PrintSheetCard => ({
              conceptName: mistake.conceptName,
              question: mistake.question,
              answer: mistake.answer,
              tags: mistake.tags,
              sourceTitle: mistake.sourceTitle,
              mistakeNote: mistake.mistakeNote,
            }))}
            onClose={() => setPrintOpen(false)}
          />
        ) : null}
      </Suspense>
    </div>
  );
}
