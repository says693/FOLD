import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Layers } from 'lucide-react';

import { AnswerDiffBox } from '@/components/AnswerDiffBox';
import { ClozeText } from '@/components/ClozeText';
import { FocusTimerPill } from '@/components/FocusTimerPill';
import { SpeakButton } from '@/components/SpeakButton';
import { EmptyState, Loading } from '@/components/ui';
import { hasCloze } from '@/domain/cloze';
import { deleteCramPreset, loadCramPresets, saveCramPreset, type CramPreset } from '@/domain/cram-presets';
import { buildMultipleChoiceQuestion } from '@/domain/quiz';
import type { LearningInsights, PracticeCardItem, PracticeScope, TagCount } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { isSpeechSupported, speakText, stopSpeaking } from '@/lib/speech';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

type PracticeMode = 'recall' | 'quiz';

const ContrastModal = lazy(() => import('@/components/ContrastModal').then((module) => ({ default: module.ContrastModal })));

export function PracticeScreen({ scope }: { scope?: PracticeScope }) {
  const navigate = useApp((state) => state.navigate);
  const goBack = useApp((state) => state.goBack);
  const toast = useApp((state) => state.toast);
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
  const [quizPool, setQuizPool] = useState<PracticeCardItem[]>([]);
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<PracticeMode>('recall');
  const [presets, setPresets] = useState<CramPreset[]>(loadCramPresets);
  const [presetSaveOpen, setPresetSaveOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [recall, setRecall] = useState('');
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const [mastered, setMastered] = useState(0);
  const [requeued, setRequeued] = useState(0);
  const [quizCorrectCount, setQuizCorrectCount] = useState(0);
  const [quizAttemptCount, setQuizAttemptCount] = useState(0);
  const [quizSkippedCount, setQuizSkippedCount] = useState(0);
  const [quizSeed, setQuizSeed] = useState(0);
  const [missedCardIds, setMissedCardIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const loadSeqRef = useRef(0);
  const autoAudioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoAudioStepRef = useRef(0);
  const autoAudioScopeRef = useRef(currentScope);
  const [autoAudio, setAutoAudio] = useState(false);
  const [autoAudioStatus, setAutoAudioStatus] = useState('');
  const [contrastOpen, setContrastOpen] = useState(false);

  const cancelAutoAudio = useCallback(() => {
    autoAudioStepRef.current += 1;
    if (autoAudioTimerRef.current !== null) clearTimeout(autoAudioTimerRef.current);
    autoAudioTimerRef.current = null;
    setAutoAudioStatus('');
    stopSpeaking();
  }, []);

  useEffect(() => {
    setKind(scope?.kind ?? 'all');
    setSourceId(scope?.sourceId ?? '');
    setTag(scope?.tag ?? '');
    setShuffle(Boolean(scope?.shuffle));
  }, [scope?.kind, scope?.sourceId, scope?.tag, scope?.shuffle]);

  const load = useCallback(async () => {
    const reqId = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setMissedCardIds([]);
    touchStart.current = null;
    try {
      const [insights, tags, rows, allActivePool] = await Promise.all([
        appService.learningInsights(),
        appService.listTags(),
        appService.listPracticeCards(currentScope),
        currentScope.kind === 'all' ? Promise.resolve(null) : appService.listPracticeCards({ kind: 'all' }),
      ]);
      if (reqId !== loadSeqRef.current) return;
      setPracticeSources(insights.practiceSources);
      setPracticeTags(tags);
      setCards(rows);
      setQuizPool(allActivePool ?? rows);
      setIndex(0);
      setRevealed(false);
      setSelectedChoiceId(null);
      setRecall('');
      setMastered(0);
      setRequeued(0);
      setQuizCorrectCount(0);
      setQuizAttemptCount(0);
      setQuizSkippedCount(0);
    } catch (err) {
      if (reqId === loadSeqRef.current) setError(normalizeError(err).message);
    } finally {
      if (reqId === loadSeqRef.current) setLoading(false);
    }
  }, [currentScope]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => { loadSeqRef.current += 1; }, []);

  const currentCard = cards[index];
  const quizQuestion = useMemo(
    () => (mode === 'quiz' && currentCard ? buildMultipleChoiceQuestion(currentCard, quizPool, quizSeed + index) : null),
    [mode, currentCard, quizPool, quizSeed, index],
  );
  const isQuizQuestion = mode === 'quiz' && quizQuestion !== null;
  const selectedChoice = quizQuestion?.choices.find((choice) => choice.id === selectedChoiceId) ?? null;
  const finished = !loading && !error && cards.length > 0 && index >= cards.length;
  const practicedCount = mastered + requeued + quizSkippedCount;

  useEffect(() => {
    if (!autoAudio) {
      autoAudioScopeRef.current = currentScope;
      return undefined;
    }
    if (autoAudioScopeRef.current !== currentScope) {
      autoAudioScopeRef.current = currentScope;
      setAutoAudio(false);
      cancelAutoAudio();
      return undefined;
    }
    if (mode !== 'recall' || !isSpeechSupported() || !currentCard || loading || finished || contrastOpen) {
      setAutoAudio(false);
      cancelAutoAudio();
      return undefined;
    }

    const stepToken = ++autoAudioStepRef.current;
    let stage: 'question' | 'thinking' | 'answer' | 'done' = 'question';
    const current = () => autoAudioStepRef.current === stepToken;
    const clearTimer = () => {
      if (autoAudioTimerRef.current !== null) clearTimeout(autoAudioTimerRef.current);
      autoAudioTimerRef.current = null;
    };
    const pauseOnSpeechError = () => {
      if (!current()) return;
      stage = 'done';
      setAutoAudio(false);
      cancelAutoAudio();
    };
    const scheduleNext = () => {
      if (!current() || stage !== 'answer') return;
      stage = 'done';
      setAutoAudioStatus('即将进入下一题…');
      autoAudioTimerRef.current = setTimeout(() => {
        if (!current()) return;
        autoAudioTimerRef.current = null;
        setMastered((count) => count + 1);
        setIndex((value) => value + 1);
        setRevealed(false);
        setRecall('');
        setAutoAudioStatus('');
      }, 2000);
    };
    const speakAnswer = () => {
      if (!current() || stage !== 'thinking') return;
      stage = 'answer';
      setAutoAudioStatus('正在朗读答案…');
      const started = speakText(currentCard.answer, {
        onStart: () => {
          if (current() && stage === 'answer') setRevealed(true);
        },
        onEnd: scheduleNext,
        onError: pauseOnSpeechError,
      });
      if (!started) pauseOnSpeechError();
    };
    const scheduleThinking = () => {
      if (!current() || stage !== 'question') return;
      stage = 'thinking';
      clearTimer();
      setAutoAudioStatus('思考中（3 秒后揭晓答案）…');
      autoAudioTimerRef.current = setTimeout(speakAnswer, 3000);
    };

    setAutoAudioStatus('正在朗读题目…');
    const started = speakText(currentCard.question, {
      clozeMasked: true,
      onEnd: scheduleThinking,
      onError: pauseOnSpeechError,
    });
    if (!started) pauseOnSpeechError();

    return () => {
      clearTimer();
      if (autoAudioStepRef.current === stepToken) autoAudioStepRef.current += 1;
      setAutoAudioStatus('');
      stopSpeaking();
    };
  }, [autoAudio, mode, currentScope, currentCard?.cardId, index, loading, finished, contrastOpen, cancelAutoAudio]);

  useEffect(() => () => stopSpeaking(), [currentCard?.cardId, index, currentScope]);

  const answerCurrent = useCallback(() => {
    if (!currentCard) return;
    setAutoAudio(false);
    cancelAutoAudio();
    touchStart.current = null;
    if (!revealed) {
      setRevealed(true);
      return;
    }
    setMastered((count) => count + 1);
    setIndex((value) => value + 1);
    setRevealed(false);
    setSelectedChoiceId(null);
    setRecall('');
  }, [cancelAutoAudio, currentCard, revealed]);

  const requeueCurrent = useCallback(() => {
    if (!revealed || !currentCard) return;
    setAutoAudio(false);
    cancelAutoAudio();
    touchStart.current = null;
    setMissedCardIds((ids) => ids.includes(currentCard.cardId) ? ids : [...ids, currentCard.cardId]);
    setCards((queue) => [...queue, currentCard]);
    setRequeued((count) => count + 1);
    setIndex((value) => value + 1);
    setRevealed(false);
    setSelectedChoiceId(null);
    setRecall('');
  }, [cancelAutoAudio, currentCard, revealed]);

  const skipCurrent = useCallback(() => {
    if (!revealed || !currentCard) return;
    setAutoAudio(false);
    cancelAutoAudio();
    touchStart.current = null;
    setQuizSkippedCount((count) => count + 1);
    setIndex((value) => value + 1);
    setRevealed(false);
    setSelectedChoiceId(null);
    setRecall('');
  }, [cancelAutoAudio, currentCard, revealed]);

  const selectChoice = useCallback((choiceId: string) => {
    if (!currentCard || !quizQuestion || selectedChoiceId !== null) return;
    const choice = quizQuestion.choices.find((item) => item.id === choiceId);
    if (!choice) return;
    stopSpeaking();
    touchStart.current = null;
    setSelectedChoiceId(choiceId);
    setRevealed(true);
    setQuizAttemptCount((count) => count + 1);
    if (choice.isCorrect) {
      setQuizCorrectCount((count) => count + 1);
    } else {
      setMissedCardIds((ids) => ids.includes(currentCard.cardId) ? ids : [...ids, currentCard.cardId]);
    }
  }, [currentCard, quizQuestion, selectedChoiceId]);

  const setPracticeMode = (nextMode: PracticeMode) => {
    if (nextMode === mode) return;
    setAutoAudio(false);
    cancelAutoAudio();
    setMode(nextMode);
    setSelectedChoiceId(null);
    setRevealed(false);
    setRecall('');
    touchStart.current = null;
  };

  function applyPreset(preset: CramPreset) {
    setAutoAudio(false);
    cancelAutoAudio();
    setSelectedChoiceId(null);
    setRevealed(false);
    setRecall('');
    touchStart.current = null;
    setMode(preset.mode);
    setKind(preset.scope.kind);
    setSourceId(preset.scope.sourceId ?? '');
    setTag(preset.scope.tag ?? '');
    setShuffle(Boolean(preset.scope.shuffle));
  }

  function savePreset() {
    try {
      setPresets(saveCramPreset({ name: presetName, scope: currentScope, mode }));
      setPresetSaveOpen(false);
      setPresetName('');
      toast('success', '练习预设已保存');
    } catch (err) {
      toast('error', '预设没有保存', normalizeError(err).message);
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (document.querySelector('[role="dialog"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return;
      if (!currentCard) return;

      if (isQuizQuestion) {
        if (selectedChoiceId === null) {
          if (/^[1-4]$/.test(event.key)) {
            event.preventDefault();
            const choice = quizQuestion?.choices[Number(event.key) - 1];
            if (choice) selectChoice(choice.id);
          }
          return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (selectedChoice?.isCorrect) answerCurrent();
          else requeueCurrent();
        } else if (event.key === '1') {
          event.preventDefault();
          if (selectedChoice?.isCorrect) answerCurrent();
          else skipCurrent();
        } else if (event.key === '2') {
          event.preventDefault();
          requeueCurrent();
        }
        return;
      }

      if (event.key === ' ' && !revealed) {
        event.preventDefault();
        setRevealed(true);
      } else if (event.key === '1' && revealed) {
        event.preventDefault();
        answerCurrent();
      } else if (event.key === '2' && revealed) {
        event.preventDefault();
        requeueCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [answerCurrent, currentCard, isQuizQuestion, quizQuestion, requeueCurrent, revealed, selectedChoice, selectedChoiceId, selectChoice, skipCurrent]);

  function restart() {
    cancelAutoAudio();
    setQuizSeed((seed) => seed + 1);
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
    cancelAutoAudio();
    // A36: a focused cram round only changes the in-memory queue.
    setQuizSeed((seed) => seed + 1);
    setCards(missedCards);
    setIndex(0);
    setMastered(0);
    setRequeued(0);
    setQuizCorrectCount(0);
    setQuizAttemptCount(0);
    setQuizSkippedCount(0);
    setRevealed(false);
    setSelectedChoiceId(null);
    setRecall('');
    setMissedCardIds([]);
    touchStart.current = null;
    stopSpeaking();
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
        {mode === 'quiz' && quizAttemptCount > 0 ? <span className="quiz-score-pill">正确率 {Math.round((quizCorrectCount / quizAttemptCount) * 100)}% · {quizCorrectCount}/{quizAttemptCount}</span> : null}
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
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { cancelAutoAudio(); setAutoAudio(false); setContrastOpen(true); }}>易混对比</button>
        {mode === 'recall' && isSpeechSupported() ? (
          <button type="button" className={`btn btn-sm practice-audio-toggle${autoAudio ? ' active' : ''}`} aria-pressed={autoAudio} onClick={() => {
            if (autoAudio) { setAutoAudio(false); cancelAutoAudio(); }
            else setAutoAudio(true);
          }}>自动跟读 {autoAudio ? '开' : '关'}</button>
        ) : null}
        <div className="practice-mode-toggle" aria-label="练习模式">
          <button type="button" aria-pressed={mode === 'recall'} className={mode === 'recall' ? 'active' : ''} onClick={() => setPracticeMode('recall')}>主动回忆</button>
          <button type="button" aria-pressed={mode === 'quiz'} className={mode === 'quiz' ? 'active' : ''} onClick={() => setPracticeMode('quiz')}>四选一速测</button>
        </div>
      </div>

      <div className="cram-presets-bar">
        {presets.map((preset) => (
          <span key={preset.id} className="cram-preset-pill">
            <button type="button" className="cram-preset-apply" onClick={() => applyPreset(preset)}>{preset.name}</button>
            <button
              type="button"
              className="cram-preset-del"
              aria-label={`删除预设 ${preset.name}`}
              onClick={() => {
                setPresets(deleteCramPreset(preset.id));
                toast('info', '练习预设已删除', preset.name);
              }}
            >×</button>
          </span>
        ))}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-expanded={presetSaveOpen}
          onClick={() => {
            setPresetSaveOpen((open) => !open);
            setPresetName('');
          }}
        >保存当前组合</button>
        {presetSaveOpen ? (
          <form className="cram-preset-save-row" onSubmit={(event) => { event.preventDefault(); savePreset(); }}>
            <input
              className="input"
              aria-label="预设名称"
              placeholder="给当前组合起个名字"
              maxLength={40}
              value={presetName}
              onChange={(event) => setPresetName(event.target.value)}
            />
            <button type="submit" className="btn btn-sm btn-primary" disabled={!presetName.trim()}>保存</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setPresetSaveOpen(false); setPresetName(''); }}>取消</button>
          </form>
        ) : null}
      </div>

      <div className="practice-scroll">
        {autoAudioStatus ? <div className="practice-audio-status" role="status">{autoAudioStatus}</div> : null}
        {loading ? <Loading label="正在准备练习卡片…" /> : error ? (
          <EmptyState icon={AlertTriangle} title="练习卡片加载失败" copy={error}>
            <button type="button" className="btn btn-ghost" onClick={() => void load()}>重试</button>
          </EmptyState>
        ) : cards.length === 0 ? (
          <EmptyState icon={Layers} title="当前范围没有启用卡片" copy="切换练习范围，或先到卡片库收下草稿。">
            <button type="button" className="btn btn-primary" onClick={() => navigate({ name: 'cards' })}>去卡片库</button>
            {kind !== 'all' ? <button type="button" className="btn btn-ghost" onClick={() => { setKind('all'); setSourceId(''); setTag(''); }}>全部启用卡</button> : null}
            <button type="button" className="btn btn-ghost" onClick={() => navigate({ name: 'today' })}>回到今日</button>
          </EmptyState>
        ) : finished ? (
          <div className="practice-summary">
            <h2>本轮完成</h2>
            <p>已练习 {practicedCount} 题 · 已掌握 {mastered} 题 · 再练一遍 {requeued} 题</p>
            {mode === 'quiz' && quizAttemptCount > 0 ? <p>四选一正确率 {Math.round((quizCorrectCount / quizAttemptCount) * 100)}% · 答对 {quizCorrectCount}/{quizAttemptCount} 题 · 跳过 {quizSkippedCount} 题</p> : null}
            <div className="practice-controls">
              <button type="button" className="btn btn-primary" onClick={restart}>再来一轮</button>
              {missedCardIds.length > 0 ? <button type="button" className="btn btn-ghost" onClick={redrillMissed}>只重刷本轮未掌握 ({missedCardIds.length})</button> : null}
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
                if (dx > 0) {
                  if (isQuizQuestion && selectedChoice && !selectedChoice.isCorrect) skipCurrent();
                  else answerCurrent();
                } else requeueCurrent();
              }
            }}
          >
            <div className="practice-card-meta">
              <strong>{currentCard.conceptName}</strong>
              {currentCard.sourceTitle ? <span className="chip chip-plain">{currentCard.sourceTitle}</span> : null}
              {currentCard.lapses > 0 ? <span className="chip chip-amber">遗忘 {currentCard.lapses} 次</span> : null}
            </div>
            {mode === 'quiz' && !quizQuestion ? <p className="quiz-fallback-note">当前词库不同答案不足 4 项，本题自动使用主动回忆模式</p> : null}
            {isQuizQuestion ? (
              <>
                <div className="practice-question">
                  {hasCloze(currentCard.question) ? <ClozeText text={currentCard.question} revealed={revealed} /> : currentCard.question}
                </div>
                <div className="practice-speech-row">
                  <SpeakButton key={`${currentCard.cardId}:${index}:quiz`} text={currentCard.question} clozeMasked={!revealed} label="朗读题目" />
                </div>
                {currentCard.tags?.length ? <div className="detail-tags-row practice-tags">{currentCard.tags.map((item) => <span key={item} className="tag-chip">{item}</span>)}</div> : null}
                {selectedChoiceId === null ? (
                  <div className="quiz-choices">
                    {quizQuestion.choices.map((choice, choiceIndex) => (
                      <button key={choice.id} type="button" className="quiz-choice" onClick={() => selectChoice(choice.id)}>
                        <span className="quiz-choice-label">{'ABCD'[choiceIndex]}</span>
                        <span className="quiz-choice-text">{choice.text}</span>
                        <kbd>{choiceIndex + 1}</kbd>
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="quiz-choices" aria-label="答题结果">
                      {quizQuestion.choices.map((choice, choiceIndex) => (
                        <button
                          key={choice.id}
                          type="button"
                          disabled
                          aria-pressed={choice.id === selectedChoiceId}
                          className={`quiz-choice${choice.isCorrect ? ' correct' : choice.id === selectedChoiceId ? ' wrong' : ' dimmed'}`}
                        >
                          <span className="quiz-choice-label">{'ABCD'[choiceIndex]}</span>
                          <span className="quiz-choice-text">{choice.text}</span>
                          <kbd>{choiceIndex + 1}</kbd>
                        </button>
                      ))}
                    </div>
                    <div className="practice-answer-box">
                      <div className="practice-answer-head"><strong>参考答案</strong><SpeakButton text={currentCard.answer} label="朗读答案" /></div>
                      <p>{currentCard.answer}</p>
                      {currentCard.evidenceExcerpt ? <blockquote>{currentCard.evidenceExcerpt}</blockquote> : null}
                    </div>
                    <div className="practice-controls">
                      {selectedChoice?.isCorrect ? (
                        <>
                          <button type="button" className="btn btn-primary" onClick={answerCurrent}>下一题 <kbd>Enter</kbd></button>
                          <button type="button" className="btn btn-ghost" onClick={requeueCurrent}>再练一遍 <kbd>2</kbd></button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="btn btn-primary" onClick={requeueCurrent}>加入末尾重练 <kbd>Enter</kbd></button>
                          <button type="button" className="btn btn-ghost" onClick={skipCurrent}>跳过进入下一题 <kbd>1</kbd></button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <div className="practice-question">
                  {hasCloze(currentCard.question) ? <ClozeText text={currentCard.question} revealed={revealed} /> : currentCard.question}
                </div>
                <div className="practice-speech-row"><SpeakButton key={`${currentCard.cardId}:${index}`} text={currentCard.question} clozeMasked={!revealed} label="朗读题目" /></div>
                {currentCard.tags?.length ? <div className="detail-tags-row practice-tags">{currentCard.tags.map((item) => <span key={item} className="tag-chip">{item}</span>)}</div> : null}
                <textarea className="textarea" aria-label="试着先写出要点（可选）" placeholder="试着先写出要点（可选）" rows={3} value={recall} onChange={(event) => setRecall(event.target.value)} />
                {revealed ? (
                  <>
                    <div className="practice-answer-box">
                      <div className="practice-answer-head"><strong>参考答案</strong><SpeakButton text={currentCard.answer} label="朗读答案" /></div>
                      <p>{currentCard.answer}</p>
                      {mode === 'recall' && revealed && recall.trim().length > 0 ? (
                        <AnswerDiffBox userAnswer={recall} referenceAnswer={currentCard.answer} />
                      ) : null}
                      {currentCard.evidenceExcerpt ? <blockquote>{currentCard.evidenceExcerpt}</blockquote> : null}
                    </div>
                    <div className="practice-controls">
                      <button type="button" className="btn btn-primary" onClick={answerCurrent}>已掌握 <kbd>1</kbd></button>
                      <button type="button" className="btn btn-ghost" onClick={requeueCurrent}>再练一遍 <kbd>2</kbd></button>
                    </div>
                  </>
                ) : (
                  <div className="practice-controls"><button type="button" className="btn btn-primary" onClick={() => setRevealed(true)}>显示参考答案 <kbd>Space</kbd></button></div>
                )}
                <p className="practice-swipe-hint">揭示后可右滑已掌握 / 左滑再练一遍</p>
                <p className="practice-kbd-hint">快捷键：空格揭示 · 1 已掌握 · 2 再练一遍</p>
              </>
            )}
          </article>
        ) : null}
      </div>
      <Suspense fallback={null}>{contrastOpen ? <ContrastModal open={contrastOpen} cards={quizPool} onClose={() => setContrastOpen(false)} /> : null}</Suspense>
    </div>
  );
}
