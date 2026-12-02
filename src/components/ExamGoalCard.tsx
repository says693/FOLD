import { useMemo, useState, type FormEvent } from 'react';
import { CalendarDays, Check, Pencil, Target, Trash2 } from 'lucide-react';

import { computeExamPacing, loadExamGoal, saveExamGoal } from '@/domain/study-plan';
import type { ExamGoal, LearningInsights } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

type StudyQuota = { dailyNew: number; dailyReview: number };

export function ExamGoalCard({
  insights,
  studySettings,
  localDate,
  onAppliedSettings,
}: {
  insights: LearningInsights;
  studySettings: StudyQuota | null;
  localDate: string;
  onAppliedSettings?: () => void | Promise<void>;
}) {
  const toast = useApp((state) => state.toast);
  const timezone = useApp((state) => state.settings?.timezone ?? 'Asia/Shanghai');
  const [goal, setGoal] = useState<ExamGoal | null>(() => loadExamGoal());
  const [isEditing, setIsEditing] = useState(false);
  const [title, setTitle] = useState(() => loadExamGoal()?.title ?? '');
  const [targetDate, setTargetDate] = useState(() => loadExamGoal()?.targetDate ?? '');
  const [savingSettings, setSavingSettings] = useState(false);
  const [appliedSettings, setAppliedSettings] = useState<StudyQuota | null>(null);

  const activeSettings = appliedSettings ?? studySettings ?? { dailyNew: 10, dailyReview: 50 };
  const pacing = useMemo(
    () => goal ? computeExamPacing(goal, insights, activeSettings, localDate) : null,
    [activeSettings, goal, insights, localDate],
  );

  function openEditForm() {
    setTitle(goal?.title ?? '');
    setTargetDate(goal?.targetDate ?? '');
    setIsEditing(true);
  }

  function saveGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle || !targetDate) return;
    const nextGoal: ExamGoal = {
      title: trimmedTitle,
      targetDate,
      updatedAt: new Date().toISOString(),
    };
    saveExamGoal(nextGoal);
    setGoal(nextGoal);
    setIsEditing(false);
    toast('success', '目标已保存', `${trimmedTitle} · ${targetDate}`);
  }

  async function applyPacing() {
    if (!pacing || savingSettings) return;
    setSavingSettings(true);
    const recommended: StudyQuota = {
      dailyNew: pacing.recommendedDailyNew,
      dailyReview: pacing.recommendedDailyReview,
    };
    try {
      const saved = await appService.saveStudySettings({ ...recommended, timezone });
      const savedQuotas = { dailyNew: saved.dailyNew, dailyReview: saved.dailyReview };
      setAppliedSettings(savedQuotas);
      await onAppliedSettings?.();
      toast('success', '每日配额已套用', `新学 ${saved.dailyNew} 张 · 复习 ${saved.dailyReview} 张`);
    } catch (error) {
      toast('error', '配额未保存', normalizeError(error).message);
    } finally {
      setSavingSettings(false);
    }
  }

  function clearGoal() {
    saveExamGoal(null);
    setGoal(null);
    setTitle('');
    setTargetDate('');
    setIsEditing(false);
    toast('success', '目标已清除');
  }

  return (
    <section className="exam-goal-card" aria-label="考试目标与每日节奏">
      {goal && pacing ? (
        <>
          <div className="exam-goal-head">
            <div className="exam-goal-title">
              <Target size={17} aria-hidden="true" />
              <div>
                <div className="eyebrow">考试目标</div>
                <h2>{goal.title}</h2>
                <span className="exam-goal-date"><CalendarDays size={13} aria-hidden="true" />{goal.targetDate}</span>
              </div>
            </div>
            <span className={`exam-countdown${pacing.isPast ? ' overdue' : ''}`}>
              {pacing.isPast ? '已过目标日' : `还剩 ${pacing.daysLeft} 天`}
            </span>
          </div>

          <div className="exam-pacing-grid">
            <div className="exam-pacing-item">
              <span>待完成内容</span>
              <strong>{pacing.totalPending}</strong>
            </div>
            <div className="exam-pacing-item">
              <span>建议每日新学</span>
              <strong>{pacing.recommendedDailyNew}</strong>
            </div>
            <div className="exam-pacing-item">
              <span>建议每日复习</span>
              <strong>{pacing.recommendedDailyReview}</strong>
            </div>
            <div className={`exam-feasibility ${pacing.feasibility}`}>
              <span>当前节奏</span>
              <strong>{pacing.statusLabel}</strong>
            </div>
          </div>

          <div className="exam-goal-actions">
            <button type="button" className="btn btn-primary" disabled={savingSettings} onClick={() => void applyPacing()}>
              <Check size={14} aria-hidden="true" />
              {savingSettings ? '正在套用…' : '套用推荐每日配额'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={openEditForm}>
              <Pencil size={14} aria-hidden="true" />
              修改目标
            </button>
            <button type="button" className="btn btn-ghost" onClick={clearGoal}>
              <Trash2 size={14} aria-hidden="true" />
              清除目标
            </button>
          </div>
        </>
      ) : (
        <div className="exam-goal-empty">
          <div>
            <div className="eyebrow">考试倒计时</div>
            <h2>设定一个目标</h2>
            <p>设定目标日期，自动推算每日建议新学与复习量</p>
          </div>
          <button type="button" className="btn btn-subtle" onClick={() => setIsEditing((current) => !current)}>
            <Target size={14} aria-hidden="true" />
            {isEditing ? '收起' : '设定目标'}
          </button>
        </div>
      )}

      {isEditing ? (
        <form className="exam-goal-form" onSubmit={saveGoal}>
          <label>
            <span>目标名称</span>
            <input
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="四六级 / 考研 / 期末考"
              required
              maxLength={80}
            />
          </label>
          <label>
            <span>目标日期</span>
            <input
              type="date"
              value={targetDate}
              onChange={(event) => setTargetDate(event.target.value)}
              required
            />
          </label>
          <div className="exam-goal-form-actions">
            <button type="submit" className="btn btn-primary">保存目标</button>
            {goal ? <button type="button" className="btn btn-ghost" onClick={() => setIsEditing(false)}>取消</button> : null}
          </div>
        </form>
      ) : null}
    </section>
  );
}
