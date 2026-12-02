import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Download, Dumbbell, ExternalLink, Save } from 'lucide-react';

import { ClozeText } from '@/components/ClozeText';
import type { PrintSheetCard } from '@/domain/print-sheet';
import { exportMistakeNotebookMarkdown } from '@/domain/mistakes';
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

export function MistakesScreen() {
  const navigate = useApp((state) => state.navigate);
  const toast = useApp((state) => state.toast);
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
