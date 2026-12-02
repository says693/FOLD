import { useEffect } from 'react';
import { Check, Flag, ListChecks } from 'lucide-react';
import { Spinner } from '@/components/ui';
import type { IntervalPreviews, ReviewGrade } from '@/domain/types';
import { gradeHint, gradeLabel } from '@/lib/format';

const GRADES = [0, 1, 2, 3] as const;

interface RatingDockProps {
  status: 'feedback' | 'awaiting_self';
  grade: ReviewGrade | null;
  suggestedGrade: ReviewGrade | null;
  intervalPreviews?: IntervalPreviews;
  busy: boolean;
  actionError: string | null;
  modalOpen: boolean;
  onGradeChange: (grade: ReviewGrade) => void;
  onConfirm: () => void;
  onObject: () => void;
}

export function RatingDock({
  status,
  grade,
  suggestedGrade,
  intervalPreviews,
  busy,
  actionError,
  modalOpen,
  onGradeChange,
  onConfirm,
  onObject,
}: RatingDockProps) {
  const canGrade = grade !== null;
  const isFeedback = status === 'feedback';

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (busy || modalOpen || event.altKey || event.isComposing) return;
      const shortcut = event.ctrlKey || event.metaKey;
      const target = event.target;
      const inField = target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (inField) return;
      if (shortcut && event.key === 'Enter' && canGrade) {
        event.preventDefault();
        onConfirm();
        return;
      }
      if (shortcut) return;
      const selected = GRADES.find((value) => String(value) === event.key);
      if (selected !== undefined) {
        event.preventDefault();
        onGradeChange(selected);
      }
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, canGrade, modalOpen, onConfirm, onGradeChange]);

  return (
    <div className="review-action-dock">
      <div className="review-action-dock-inner">
        {isFeedback ? (
          <div className="feedback-block-title">
            <ListChecks size={11} /> 这次由你决定评级（按键 0–3）
          </div>
        ) : null}
        <div className="grade-grid">
          {GRADES.map((value) => (
            <button
              key={value}
              type="button"
              className={`grade-option${grade === value ? ' active' : ''}${
                suggestedGrade === value ? ' suggested is-suggested' : ''
              }`}
              aria-pressed={grade === value}
              disabled={busy}
              onClick={() => onGradeChange(value)}
            >
              <span className="grade-title">{value} · {gradeLabel(value)}</span>
              <span className="grade-desc">{gradeHint(value)}</span>
              {intervalPreviews?.[value] ? (
                <span className="grade-interval">{intervalPreviews[value].label}</span>
              ) : null}
            </button>
          ))}
        </div>
        {isFeedback && suggestedGrade !== null ? (
          <p className="field-hint" style={{ marginTop: 7 }}>
            模型建议 {suggestedGrade} · {gradeLabel(suggestedGrade)}。确认时会保存你选中的评级。
          </p>
        ) : null}
        {actionError ? <div className="form-error">{actionError}</div> : null}
        <div className="review-confirm-row">
          <div className="review-confirm-note">
            {isFeedback ? '确认后会写入下一次到期日。' : '自评也使用同一套调度器。到期日会如实写入。'}
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {isFeedback ? (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onObject}>
                <Flag size={12} /> 对反馈有异议
              </button>
            ) : null}
            <button type="button" className="btn btn-primary" disabled={!canGrade || busy} onClick={onConfirm}>
              {busy ? <Spinner /> : <Check size={14} />}
              确认评级并排期
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
