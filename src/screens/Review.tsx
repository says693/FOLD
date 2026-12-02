import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorState, Loading } from '@/components/ui';
import { recordSessionEntry, summarizeReviewSession, type ReviewSessionEntry, type ReviewSessionStats } from '@/domain/session-summary';
import type { AttemptView, ReviewGrade, ReviewResult, Task, TaskOutcome } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';
import { FeedbackPanel } from './review/FeedbackPanel';
import { AnswerPanel, QuestionPaper, SavedAnswer } from './review/QuestionPaper';
import { RatingDock } from './review/RatingDock';
import { ReviewHeader } from './review/ReviewHeader';
import { ReviewModals } from './review/ReviewModals';
import { ReviewEmpty, ReviewResultPanel } from './review/ReviewStates';
import { SelfAssessPanel } from './review/SelfAssessPanel';

const FORGOT_ANSWER = '【想不起来】';

type ReviewAction = 'submit' | 'retry' | 'self' | 'hint' | 'practice' | 'confirm' | 'object' | 'abandon';
type ReviewModal = 'objection' | 'abandon';

interface PendingDraft {
  attemptId: string;
  answer: string;
  timer: number;
}

function reviewUuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function idempotencyKey(attemptId: string): string {
  const storageKey = `fold:idem:${attemptId}`;
  const existing = localStorage.getItem(storageKey);
  if (existing) return existing;
  const key = reviewUuid();
  localStorage.setItem(storageKey, key);
  return key;
}

export function ReviewScreen({ attemptId }: { attemptId: string | null }) {
  const [sessionEntries, setSessionEntries] = useState<ReviewSessionEntry[]>([]);
  const sessionStats = useMemo(() => summarizeReviewSession(sessionEntries), [sessionEntries]);
  const onConfirmedEntry = useCallback((entry: ReviewSessionEntry) => {
    setSessionEntries((entries) => recordSessionEntry(entries, entry));
  }, []);

  return <ReviewSession key={attemptId} attemptId={attemptId} onConfirmedEntry={onConfirmedEntry} sessionStats={sessionStats} />;
}

function ReviewSession({ attemptId, onConfirmedEntry, sessionStats }: {
  attemptId: string | null;
  onConfirmedEntry: (entry: ReviewSessionEntry) => void;
  sessionStats: ReviewSessionStats;
}) {
  const navigate = useApp((state) => state.navigate);
  const overview = useApp((state) => state.overview);
  const reviewNavTick = useApp((state) => state.reviewNavTick);
  const goBack = useApp((state) => state.goBack);
  const toast = useApp((state) => state.toast);
  const applyOverview = useApp((state) => state.applyOverview);
  const refreshOverview = useApp((state) => state.refreshOverview);
  const requestCloudConsent = useApp((state) => state.requestCloudConsent);

  const [task, setTask] = useState<Task | null>(null);
  const [zenMode, setZenMode] = useState(() => {
    try {
      return localStorage.getItem('fold.reviewZenMode') === '1';
    } catch {
      return false;
    }
  });
  const [emptyOutcome, setEmptyOutcome] = useState<TaskOutcome | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [pendingAction, setPendingAction] = useState<ReviewAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [grade, setGrade] = useState<ReviewGrade | null>(null);
  const [result, setResult] = useState<ReviewResult | null>(null);
  const [modal, setModal] = useState<ReviewModal | null>(null);
  const [startedAt, setStartedAt] = useState(Date.now);
  const [elapsed, setElapsed] = useState(0);
  const idemRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const draftRef = useRef<PendingDraft | null>(null);
  const lastReviewNavTick = useRef(reviewNavTick);

  const attempt = task?.attempt;
  const awaiting = attempt?.status === 'awaiting';
  const answered = Boolean(attempt?.firstAnswer.trim()) && !awaiting;
  const isSelf = attempt?.card.mode === 'self' || attempt?.feedbackMode === 'self';
  const busy = pendingAction !== null;
  const status = attempt?.status;
  const dockActive = status === 'feedback' || status === 'awaiting_self';

  useEffect(() => {
    if (zenMode && task && !result) document.documentElement.dataset.reviewZen = '1';
    else delete document.documentElement.dataset.reviewZen;
    return () => { delete document.documentElement.dataset.reviewZen; };
  }, [zenMode, task, result]);

  function toggleZen() {
    const next = !zenMode;
    setZenMode(next);
    try {
      localStorage.setItem('fold.reviewZenMode', next ? '1' : '0');
    } catch {
      // Keep the preference for this session if local storage is unavailable.
    }
  }

  const flushDraft = useCallback(() => {
    const pending = draftRef.current;
    if (!pending) return;
    draftRef.current = null;
    window.clearTimeout(pending.timer);
    void appService.saveReviewDraft(pending.attemptId, pending.answer).catch((err) => {
      toast('error', '草稿没有保存', normalizeError(err).message);
    });
  }, [toast]);

  useEffect(() => () => flushDraft(), [flushDraft]);

  function updateAnswer(value: string) {
    if (!attempt || !awaiting) return;
    const pending = draftRef.current;
    if (pending) window.clearTimeout(pending.timer);
    draftRef.current = {
      attemptId: attempt.id,
      answer: value,
      timer: window.setTimeout(flushDraft, 350),
    };
    setAnswer(value);
  }

  const open = useCallback(async (specific: string | null) => {
    flushDraft();
    setLoading(true);
    setError(null);
    setResult(null);
    setTask(null);
    setEmptyOutcome(null);
    setActionError(null);
    setModal(null);
    try {
      let next = specific ? await appService.getTaskByAttemptId(specific) : null;
      if (!next) {
        const outcome = await appService.nextReviewTask();
        next = outcome.task;
        if (!next) setEmptyOutcome(outcome);
      }
      if (next) {
        setTask(next);
        setAnswer(next.attempt.firstAnswer || next.attempt.draft || '');
        setGrade(next.attempt.suggestedGrade);
        setStartedAt(Date.now());
        setElapsed(0);
        idemRef.current = null;
      }
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setLoading(false);
    }
  }, [flushDraft]);

  useEffect(() => {
    void open(attemptId);
  }, [attemptId, open]);

  useEffect(() => {
    if (lastReviewNavTick.current === reviewNavTick) return;
    lastReviewNavTick.current = reviewNavTick;
    if (result !== null || (!task && !loading)) {
      void open(null);
    }
  }, [reviewNavTick, result, task, loading, open]);

  useEffect(() => {
    if (!awaiting) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [awaiting, startedAt]);

  const closeModal = useCallback(() => setModal(null), []);

  function applyAttempt(next: AttemptView) {
    setTask((current) => current?.attempt.id === next.id ? { ...current, attempt: next } : current);
  }

  async function runAction(
    action: ReviewAction,
    perform: () => Promise<void>,
    onError: (message: string) => void = setActionError,
  ): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setPendingAction(action);
    setActionError(null);
    try {
      await perform();
      return true;
    } catch (err) {
      onError(normalizeError(err).message);
      return false;
    } finally {
      busyRef.current = false;
      setPendingAction(null);
    }
  }

  function submit(text: string) {
    if (!attempt || !awaiting || !text.trim()) return;
    void runAction('submit', async () => {
      flushDraft();
      const next = await appService.submitReviewAnswer({
        attemptId: attempt.id,
        answer: text.trim(),
        latencyMs: Math.max(0, Date.now() - startedAt),
        consent: requestCloudConsent,
        onSubmitted: applyAttempt,
      });
      applyAttempt(next);
      setGrade(text === FORGOT_ANSWER ? 0 : next.suggestedGrade);
    });
  }

  function retryGrade() {
    if (!attempt) return;
    void runAction('retry', async () => {
      const next = await appService.gradeReviewAttempt(attempt.id, requestCloudConsent);
      applyAttempt(next);
      setGrade(next.suggestedGrade);
    });
  }

  function switchSelf() {
    if (!attempt) return;
    void runAction('self', async () => {
      const next = await appService.switchToSelf(attempt.id);
      applyAttempt(next);
      setGrade(next.suggestedGrade);
      toast('info', '已改为自评', '提交后由你决定评级。');
    });
  }

  function requestHint() {
    if (!attempt) return;
    void runAction('hint', async () => {
      const hint = await appService.requestHint(attempt.id);
      if (hint) {
        applyAttempt({ ...attempt, hintUsed: true, hintText: hint });
      } else {
        toast('info', '这次没有额外提示');
      }
    }, (message) => toast('error', '没有取到提示', message));
  }

  function savePractice(text: string) {
    if (!attempt || !text.trim()) return Promise.resolve(false);
    return runAction('practice', async () => {
      applyAttempt(await appService.practiceAnswer(attempt.id, text));
      toast('success', '练习已附在本次记录里');
    }, (message) => toast('error', '练习没有保存', message));
  }

  function confirm() {
    if (!attempt || !dockActive || modal || grade === null || result) return;
    void runAction('confirm', async () => {
      idemRef.current ??= idempotencyKey(attempt.id);
      const next = await appService.confirmReview({
        attemptId: attempt.id,
        grade,
        idempotencyKey: idemRef.current,
      });
      onConfirmedEntry({
        attemptId: attempt.id,
        cardId: attempt.cardId,
        conceptName: attempt.card.conceptName,
        grade,
        latencyMs: attempt.latencyMs ?? null,
        intervalDays: next.intervalDays,
        alreadyExisted: next.alreadyExisted,
      });
      setResult(next);
      applyOverview(next.overview);
      void refreshOverview();
      toast(
        'success',
        next.alreadyExisted ? '这次结果已经存在' : '已写入下一次',
        `下次复习：${next.nextDueLabel}`,
      );
    });
  }

  function submitObjection(reason: string) {
    if (!attempt || !reason.trim()) return;
    void runAction('object', async () => {
      const outcome = await appService.raiseObjection(attempt.id, reason);
      if (outcome.changed) applyAttempt({ ...attempt, status: 'objected' });
      closeModal();
      toast('success', '异议已记录', '原始反馈会保留在本次复习记录中。');
    }, (message) => toast('error', '异议没有保存', message));
  }

  function abandon() {
    if (!attempt) return;
    void runAction('abandon', async () => {
      flushDraft();
      await appService.abandonAttempt(attempt.id);
      toast('info', '已跳过这张', '到期日保持原样。');
      await open(null);
    }, (message) => toast('error', '没有跳过', message));
  }

  function goToday() {
    navigate({ name: 'today' });
  }

  function openCard() {
    if (attempt) navigate({ name: 'card', cardId: attempt.cardId });
  }

  if (loading) {
    return <div className="review-screen"><Loading label="正在取下一张…" /></div>;
  }

  if (error) {
    return <div className="review-screen"><ErrorState message={error} onRetry={() => void open(attemptId)} /></div>;
  }

  if (result) {
    return (
      <div className="review-screen">
        <ReviewHeader result={result} onLeave={goBack} />
        <ReviewResultPanel result={result} sessionStats={sessionStats} onNext={() => void open(null)} onToday={goToday} onOpenCard={openCard} />
      </div>
    );
  }

  if (!task || !attempt) {
    return (
      <div className="review-screen">
        <ReviewHeader onLeave={goBack} />
        <ReviewEmpty
          outcome={emptyOutcome}
          sessionStats={sessionStats}
          onToday={goToday}
          onLibrary={() => navigate({ name: 'library' })}
          onPractice={(overview?.activeCards ?? 0) > 0 ? () => navigate({ name: 'practice', scope: { kind: 'all' } }) : undefined}
        />
      </div>
    );
  }

  return (
    <div className="review-screen">
      <ReviewHeader task={task} onLeave={goBack} zenMode={zenMode} onToggleZen={toggleZen} />
      <div className="review-body">
        <div className="review-inner">
          <QuestionPaper attempt={attempt} isSelf={isSelf} revealed={!awaiting} />
          {awaiting ? (
            <AnswerPanel
              answer={answer}
              elapsed={elapsed}
              isSelf={isSelf}
              busy={busy}
              actionError={actionError}
              onAnswerChange={updateAnswer}
              onLeave={goBack}
              onSkip={() => setModal('abandon')}
              onForgot={() => submit(FORGOT_ANSWER)}
              onSwitchSelf={switchSelf}
              onSubmit={() => submit(answer)}
            />
          ) : null}
          {answered ? (
            <>
              <SavedAnswer attempt={attempt} elapsed={elapsed} />
              {attempt.status === 'awaiting_self' ? (
                <SelfAssessPanel attempt={attempt} onOpenCard={openCard} />
              ) : (
                <FeedbackPanel
                  attempt={attempt}
                  busy={busy}
                  retrying={pendingAction === 'retry'}
                  hintBusy={pendingAction === 'hint'}
                  practiceBusy={pendingAction === 'practice'}
                  actionError={actionError}
                  onRetry={retryGrade}
                  onSwitchSelf={switchSelf}
                  onModelSettings={() => navigate({ name: 'settings', section: 'model' }, {
                    returnTo: { name: 'review', attemptId: attempt.id },
                  })}
                  onRequestHint={requestHint}
                  onPractice={savePractice}
                  onObject={() => setModal('objection')}
                  onSkip={() => setModal('abandon')}
                  onOpenCard={openCard}
                />
              )}
            </>
          ) : null}
        </div>
      </div>
      {dockActive ? (
        <RatingDock
          status={status}
          grade={grade}
          suggestedGrade={attempt.suggestedGrade}
          intervalPreviews={task.intervalPreviews}
          busy={busy}
          actionError={actionError}
          modalOpen={modal !== null}
          onGradeChange={setGrade}
          onConfirm={confirm}
          onObject={() => setModal('objection')}
        />
      ) : null}
      <ReviewModals
        modal={modal}
        answered={answered}
        busy={busy}
        onClose={closeModal}
        onObjection={submitObjection}
        onAbandon={abandon}
      />
    </div>
  );
}
