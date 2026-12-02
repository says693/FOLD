import { ArrowLeft, X } from 'lucide-react';
import type { QueueStats, ReviewResult, Task } from '@/domain/types';

type ReviewHeaderProps = {
  onLeave: () => void;
  zenMode?: boolean;
  onToggleZen?: () => void;
} & (
  | { task: Task; result?: never }
  | { task?: never; result?: ReviewResult }
);

function reviewProgress(stats: QueueStats) {
  const remaining =
    Math.min(stats.dueCount, stats.reviewRemaining) +
    Math.min(stats.newAvailable, stats.newRemaining);
  return Math.min(100, Math.round((stats.completedToday / Math.max(1, stats.completedToday + remaining)) * 100));
}

export function ReviewHeader({ task, result, onLeave, zenMode, onToggleZen }: ReviewHeaderProps) {
  return (
    <div className="review-top">
      <button type="button" className="icon-btn" aria-label={task ? '离开复习' : '关闭'} onClick={onLeave}>
        {task ? <ArrowLeft size={16} /> : <X size={16} />}
      </button>
      <div className="review-top-title">{task ? task.attempt.card.conceptName : result ? '已确认' : '复习'}</div>
      <div className="review-top-meta">
        {task ? (
          <>
            <span className="chip chip-plain">{task.kind === 'new' ? '新卡' : '到期复习'}</span>
            <span>{task.attempt.isDemo ? '演示' : '本地记录'}</span>
            {onToggleZen ? (
              <button
                type="button"
                className={`btn btn-sm ${zenMode ? 'btn-primary' : 'btn-ghost'} review-zen-btn`}
                aria-pressed={Boolean(zenMode)}
                onClick={onToggleZen}
              >
                {zenMode ? '退出专注' : '专注模式'}
              </button>
            ) : null}
          </>
        ) : result ? (
          <span className="chip chip-jade">{result.mode === 'ai' ? 'AI 参考 · 你确认' : '自评'}</span>
        ) : (
          <span>没有待领任务</span>
        )}
      </div>
      {task ? <div className="review-progress"><i style={{ width: `${reviewProgress(task.stats)}%` }} /></div> : null}
    </div>
  );
}
