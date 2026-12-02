import { useEffect } from 'react';
import { AlertTriangle, ArrowRight, ListChecks } from 'lucide-react';
import type { ReviewSessionStats } from '@/domain/session-summary';
import type { ReviewResult, TaskOutcome } from '@/domain/types';
import { gradeLabel } from '@/lib/format';

interface ReviewResultPanelProps {
  result: ReviewResult;
  sessionStats?: ReviewSessionStats;
  onNext: () => void;
  onToday: () => void;
  onOpenCard: () => void;
}

export function ReviewResultPanel({ result, sessionStats, onNext, onToday, onOpenCard }: ReviewResultPanelProps) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.repeat || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        document.querySelector('[role="dialog"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('[contenteditable="true"], INPUT, TEXTAREA, SELECT, BUTTON, A, SUMMARY'))) return;
      event.preventDefault();
      onNext();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onNext]);

  return (
    <div className="result-screen">
      <div className="result-seal">
        {result.intervalDays}
        <span style={{ position: 'absolute', bottom: 22, fontSize: 11, fontFamily: 'var(--font-mono)', letterSpacing: '0.1em' }}>
          天
        </span>
      </div>
      <h2 className="result-title">这一页折好了。</h2>
      <div className="result-due">
        下次复习
        <strong>{result.nextDueLabel}</strong>
        <span className="faint tiny">{result.dueOn}</span>
      </div>
      <p className="result-copy">
        评级 {result.grade} · {gradeLabel(result.grade)}。
        {result.alreadyExisted ? '已显示这次复习原有的排期。' : ''}
      </p>
      {sessionStats && sessionStats.totalConfirmed > 0 ? (
        <div className="session-summary-pill" role="status">{sessionStats.summaryText}</div>
      ) : null}
      <div className="result-shortcut-hint">按 Enter 或空格进入下一张</div>
      <div className="result-actions">
        <button type="button" className="btn btn-primary" onClick={onNext}>
          下一张 <ArrowRight size={14} />
        </button>
        <button type="button" className="btn btn-ghost" onClick={onToday}>
          回到今日
        </button>
        <button type="button" className="btn btn-ghost" onClick={onOpenCard}>
          查看原卡
        </button>
      </div>
    </div>
  );
}

interface ReviewEmptyProps {
  outcome: TaskOutcome | null;
  sessionStats?: ReviewSessionStats;
  onToday: () => void;
  onLibrary: () => void;
  onPractice?: () => void;
}

export function ReviewEmpty({ outcome, sessionStats, onToday, onLibrary, onPractice }: ReviewEmptyProps) {
  const stats = outcome?.stats;
  const blocked = outcome?.blocked[0];

  return (
    <div className="review-empty">
      <ListChecks size={46} className="faint" style={{ opacity: 0.4 }} />
      <h2>{stats?.dueCount === 0 && stats.newAvailable === 0 ? '今天已经清空' : '这一刻没有可领取的任务'}</h2>
      <p>{outcome?.message ?? '去读一段新材料，或先检查一下被暂停的卡片。'}</p>
      <div className="review-empty-stats">
        <div className="review-empty-stat">
          <strong>{stats?.dueCount ?? 0}</strong>
          <span>到期</span>
        </div>
        <div className="review-empty-stat">
          <strong>{stats?.newAvailable ?? 0}</strong>
          <span>新卡</span>
        </div>
        <div className="review-empty-stat">
          <strong>{stats?.completedToday ?? 0}</strong>
          <span>今日完成</span>
        </div>
      </div>
      {blocked ? (
        <div className="blocked-strip" style={{ maxWidth: 420, textAlign: 'left' }}>
          <AlertTriangle size={15} />
          <div className="blocked-copy">{blocked.name}：{blocked.reason}</div>
        </div>
      ) : null}
      {sessionStats && sessionStats.totalConfirmed > 0 ? (
        <div className="session-summary-card">
          <strong>本轮复习小结</strong>
          <p>{sessionStats.summaryText}</p>
          <div className="session-summary-grades">
            <span>忘记 <strong>{sessionStats.gradeCounts[0]}</strong></span>
            <span>困难 <strong>{sessionStats.gradeCounts[1]}</strong></span>
            <span>正确 <strong>{sessionStats.gradeCounts[2]}</strong></span>
            <span>轻松 <strong>{sessionStats.gradeCounts[3]}</strong></span>
          </div>
        </div>
      ) : null}
      <div className="result-actions">
        <button type="button" className="btn btn-primary" onClick={onToday}>
          回到今日
        </button>
        <button type="button" className="btn btn-ghost" onClick={onLibrary}>
          去读一段
        </button>
        {onPractice ? <button type="button" className="btn btn-ghost" onClick={onPractice}>自由刷题</button> : null}
      </div>
    </div>
  );
}
