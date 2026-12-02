import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Layers } from 'lucide-react';

import { ClozeText } from '@/components/ClozeText';
import { FocusTimerPill } from '@/components/FocusTimerPill';
import { SpeakButton } from '@/components/SpeakButton';
import { EmptyState, Loading } from '@/components/ui';
import { hasCloze } from '@/domain/cloze';
import type { LearningInsights, PracticeCardItem, PracticeScope, TagCount } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { stopSpeaking } from '@/lib/speech';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

export function PracticeScreen({ scope }: { scope?: PracticeScope }) {
  const navigate = useApp((state) => state.navigate);
  const goBack = useApp((state) => state.goBack);
  const initialScope = scope ?? { kind: 'all' as const };
  const [kind, setKind] = useState<PracticeScope['kind']>(initialScope.kind);
  const [sourceId, setSourceId] = useState(initialScope.sourceId ?? '');
  const [tag, setTag] = useState(initialScope.tag ?? '');
  const [shuffle, setShuffle] = useState(Boolean(initialScope.shuffle));
  const currentScope = useMemo<PracticeScope>(() => ({
    kind,
    sourceId: kind === 'source' ? sourceId || null : null,
    tag: kind === 'tag' ? tag || null : null,
    shuffle,
  }), [kind, sourceId, tag, shuffle]);
  const [practiceSources, setPracticeSources] = useState<LearningInsights['practiceSources']>([]);
  const [practiceTags, setPracticeTags] = useState<TagCount[]>([]);
  const [cards, setCards] = useState<PracticeCardItem[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [recall, setRecall] = useState('');
  const [mastered, setMastered] = useState(0);
  const [requeued, setRequeued] = useState(0);
  const [missedCardIds, setMissedCardIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setKind(scope?.kind ?? 'all');
    setSourceId(scope?.sourceId ?? '');
    setTag(scope?.tag ?? '');
    setShuffle(Boolean(scope?.shuffle));
  }, [scope?.kind, scope?.sourceId, scope?.tag, scope?.shuffle]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMissedCardIds([]);
    touchStart.current = null;
    try {
      const [insights, tags, rows] = await Promise.all([
        appService.learningInsights(),
        appService.listTags(),
        appService.listPracticeCards(currentScope),
      ]);
      setPracticeSources(insights.practiceSources);
      setPracticeTags(tags);
      setCards(rows);
      setIndex(0);
      setRevealed(false);
      setRecall('');
      setMastered(0);
      setRequeued(0);
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setLoading(false);
    }
  }, [currentScope]);

  useEffect(() => { void load(); }, [load]);

  const currentCard = cards[index];
  const finished = !loading && !error && cards.length > 0 && index >= cards.length;
  const practicedCount = mastered + requeued;

  useEffect(() => () => stopSpeaking(), [currentCard?.cardId, index, currentScope]);

  const answerCurrent = useCallback(() => {
    if (!currentCard) return;
    touchStart.current = null;
    if (!revealed) {
      setRevealed(true);
      return;
    }
    setMastered((count) => count + 1);
    setIndex((value) => value + 1);
    setRevealed(false);
    setRecall('');
  }, [currentCard, revealed]);

  const requeueCurrent = useCallback(() => {
    if (!revealed || !currentCard) return;
    touchStart.current = null;
    setMissedCardIds((ids) => ids.includes(currentCard.cardId) ? ids : [...ids, currentCard.cardId]);
    setCards((queue) => [...queue, currentCard]);
    setRequeued((count) => count + 1);
    setIndex((value) => value + 1);
    setRevealed(false);
    setRecall('');
  }, [currentCard, revealed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return;
      if (event.key === ' ' && !revealed && currentCard) {
        event.preventDefault();
        setRevealed(true);
      } else if (event.key === '1' && revealed && currentCard) {
        event.preventDefault();
        answerCurrent();
      } else if (event.key === '2' && revealed && currentCard) {
        event.preventDefault();
        requeueCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [answerCurrent, currentCard, requeueCurrent, revealed]);

  function restart() {
    void load();
  }

  function redrillMissed() {
    const remaining = new Set(missedCardIds);
    const missedCards = cards.filter((card) => {
      if (!remaining.has(card.cardId)) return false;
      remaining.delete(card.cardId);
      return true;
    });
    if (missedCards.length === 0) return;
    // A36: a focused cram round only changes the in-memory queue.
    setCards(missedCards);
    setIndex(0);
    setMastered(0);
    setRequeued(0);
    setRevealed(false);
    setRecall('');
    setMissedCardIds([]);
    touchStart.current = null;
  }

  return (
    <div className="practice-screen">
      <header className="practice-head">
        <button type="button" className="btn btn-ghost" onClick={() => (history.length > 1 ? goBack() : navigate({ name: 'today' }))}>
          <ArrowLeft size={14} /> 返回
        </button>
        <div>
          <h1>自由刷题</h1>
          <div>{cards.length > 0 && !finished ? `第 ${index + 1} / ${cards.length} 题` : finished ? `已完成 ${practicedCount} 题` : ''}</div>
        </div>
        <FocusTimerPill compact />
        <span className="chip chip-plain">自由刷题 · 不修改 SM-2 排期与今日复习额度</span>
      </header>

      <div className="practice-scope-bar">
        <button type="button" className={`btn btn-sm ${kind === 'all' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setKind('all'); setSourceId(''); setTag(''); }}>全部启用卡</button>
        <button type="button" className={`btn btn-sm ${kind === 'weak' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setKind('weak'); setSourceId(''); setTag(''); }}>薄弱题专项</button>
        <select aria-label="按标签筛选" className="input" value={kind === 'tag' ? tag : ''} onChange={(event) => { const nextTag = event.target.value; setTag(nextTag); setSourceId(''); setKind(nextTag ? 'tag' : 'all'); }}>
          <option value="">全部标签</option>
          {practiceTags.map((item) => <option key={item.tag} value={item.tag}>{item.tag}（{item.count}）</option>)}
        </select>
        <select aria-label="按来源筛选" className="input" value={kind === 'source' ? sourceId : ''} onChange={(event) => { setSourceId(event.target.value); setTag(''); setKind(event.target.value ? 'source' : 'all'); }}>
          <option value="">全部来源</option>
          {practiceSources.map((source) => <option key={source.id} value={source.id}>{source.title}（{source.count}）</option>)}
        </select>
        <button type="button" className={`btn btn-sm ${shuffle ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={shuffle} onClick={() => setShuffle((value) => !value)}>乱序</button>
      </div>

      <div className="practice-scroll">
        {loading ? <Loading label="正在准备练习卡片…" /> : error ? (
          <EmptyState icon={AlertTriangle} title="练习卡片加载失败" copy={error}>
            <button type="button" className="btn btn-ghost" onClick={() => void load()}>重试</button>
          </EmptyState>
        ) : cards.length === 0 ? (
          <EmptyState icon={Layers} title="当前范围没有启用卡片" copy="切换练习范围，或先到卡片库收下草稿。">
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'cards' })}>去卡片库</button>
            {kind !== 'all' ? <button type="button" className="btn btn-ghost" onClick={() => { setKind('all'); setSourceId(''); setTag(''); }}>全部启用卡</button> : null}
          </EmptyState>
        ) : finished ? (
          <div className="practice-summary">
            <h2>本轮完成</h2>
            <p>已练习 {practicedCount} 题 · 已掌握 {mastered} 题 · 再练一遍 {requeued} 题</p>
            <div className="practice-controls">
              <button type="button" className="btn btn-primary" onClick={restart}>再来一轮</button>
              {missedCardIds.length > 0 ? (
                <button type="button" className="btn btn-ghost" onClick={redrillMissed}>只重刷本轮未掌握 ({missedCardIds.length})</button>
              ) : null}
              <button type="button" className="btn btn-ghost" onClick={() => navigate({ name: 'today' })}>回到今日</button>
            </div>
          </div>
        ) : currentCard ? (
          <article
            className="practice-card"
            onTouchStart={(event) => {
              const target = event.target;
              const touch = event.touches[0];
              if (!revealed || event.touches.length !== 1 || !touch ||
                (target instanceof Element && target.closest('button, input, textarea, select, a, [contenteditable]'))) {
                touchStart.current = null;
                return;
              }
              touchStart.current = { x: touch.clientX, y: touch.clientY };
            }}
            onTouchCancel={() => { touchStart.current = null; }}
            onTouchEnd={(event) => {
              const start = touchStart.current;
              touchStart.current = null;
              const touch = event.changedTouches[0];
              if (!revealed || !start || !touch || event.touches.length > 0 || document.querySelector('[role="dialog"]')) return;
              const dx = touch.clientX - start.x;
              const dy = touch.clientY - start.y;
              if (Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                if (dx > 0) answerCurrent();
                else requeueCurrent();
              }
            }}
          >
            <div className="practice-card-meta">
              <strong>{currentCard.conceptName}</strong>
              {currentCard.sourceTitle ? <span className="chip chip-plain">{currentCard.sourceTitle}</span> : null}
              {currentCard.lapses > 0 ? <span className="chip chip-amber">遗忘 {currentCard.lapses} 次</span> : null}
            </div>
            <div className="practice-question">
              {hasCloze(currentCard.question)
                ? <ClozeText text={currentCard.question} revealed={revealed} />
                : currentCard.question}
            </div>
            <div className="practice-speech-row">
              <SpeakButton key={`${currentCard.cardId}:${index}`} text={currentCard.question} clozeMasked={!revealed} label="朗读题目" />
            </div>
            {currentCard.tags?.length ? (
              <div className="detail-tags-row practice-tags">
                {currentCard.tags.map((item) => <span key={item} className="tag-chip">{item}</span>)}
              </div>
            ) : null}
            <textarea className="textarea" aria-label="试着先写出要点（可选）" placeholder="试着先写出要点（可选）" rows={3} value={recall} onChange={(event) => setRecall(event.target.value)} />
            {revealed ? (
              <>
                <div className="practice-answer-box">
                  <div className="practice-answer-head">
                    <strong>参考答案</strong>
                    <SpeakButton text={currentCard.answer} label="朗读答案" />
                  </div>
                  <p>{currentCard.answer}</p>
                  {currentCard.evidenceExcerpt ? <blockquote>{currentCard.evidenceExcerpt}</blockquote> : null}
                </div>
                <div className="practice-controls">
                  <button type="button" className="btn btn-primary" onClick={answerCurrent}>已掌握 <kbd>1</kbd></button>
                  <button type="button" className="btn btn-ghost" onClick={requeueCurrent}>再练一遍 <kbd>2</kbd></button>
                </div>
              </>
            ) : (
              <div className="practice-controls">
                <button type="button" className="btn btn-primary" onClick={() => setRevealed(true)}>显示参考答案 <kbd>Space</kbd></button>
              </div>
            )}
            <p className="practice-swipe-hint">揭示后可右滑已掌握 / 左滑再练一遍</p>
            <p className="practice-kbd-hint">快捷键：空格揭示 · 1 已掌握 · 2 再练一遍</p>
          </article>
        ) : null}
      </div>
    </div>
  );
}
