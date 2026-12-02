import { diffDaysIso, parseIsoDate } from './scheduler';
import type { ExamGoal, ExamPacing, LearningInsights } from './types';

export const EXAM_GOAL_STORAGE_KEY = 'fold.examGoal';

function isExamGoal(value: unknown): value is ExamGoal {
  if (typeof value !== 'object' || value === null) return false;
  const goal = value as Partial<ExamGoal>;
  if (typeof goal.title !== 'string' || !goal.title.trim()
    || typeof goal.targetDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(goal.targetDate)
    || typeof goal.updatedAt !== 'string') return false;
  try {
    parseIsoDate(goal.targetDate);
    return true;
  } catch {
    return false;
  }
}

export function loadExamGoal(): ExamGoal | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(EXAM_GOAL_STORAGE_KEY);
    const goal: unknown = raw ? JSON.parse(raw) : null;
    return isExamGoal(goal) ? { ...goal, title: goal.title.trim() } : null;
  } catch {
    return null;
  }
}

export function saveExamGoal(goal: ExamGoal | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (goal === null) {
      window.localStorage.removeItem(EXAM_GOAL_STORAGE_KEY);
    } else if (isExamGoal(goal)) {
      window.localStorage.setItem(EXAM_GOAL_STORAGE_KEY, JSON.stringify({ ...goal, title: goal.title.trim() }));
    }
  } catch {
    // Exam goals remain optional when browser storage is blocked or full.
  }
}

export function computeExamPacing(
  goal: ExamGoal,
  insights: Pick<LearningInsights, 'activeCardCount' | 'draftCount' | 'overdueCount' | 'mastery'>,
  studySettings: { dailyNew: number; dailyReview: number },
  localDate: string,
): ExamPacing {
  const daysLeft = diffDaysIso(localDate, goal.targetDate);
  const isPast = daysLeft < 0;
  const days = Math.max(1, daysLeft);
  const totalPending = insights.mastery.fresh + insights.mastery.weak + insights.draftCount;
  const recommendedDailyNew = Math.ceil((insights.mastery.fresh + insights.draftCount) / days);
  // Without a future schedule in this input, spread existing review cards across
  // the available days and give the known overdue backlog priority today.
  const reviewCards = Math.max(
    0,
    insights.activeCardCount - insights.mastery.fresh,
    insights.mastery.weak,
    insights.overdueCount,
  );
  const recommendedDailyReview = Math.max(insights.overdueCount, Math.ceil(reviewCards / days));
  const newLoad = recommendedDailyNew / Math.max(1, studySettings.dailyNew);
  const reviewLoad = recommendedDailyReview / Math.max(1, studySettings.dailyReview);
  const load = Math.max(newLoad, reviewLoad);
  const feasibility: ExamPacing['feasibility'] = isPast
    ? 'overdue'
    : load > 1 || (daysLeft === 0 && totalPending > 0)
      ? 'intense'
      : load > 0.6 ? 'steady' : 'comfortable';
  const statusLabel = isPast
    ? `目标日期已过 ${Math.abs(daysLeft)} 天，可以调整日期后继续复习。`
    : daysLeft === 0
      ? '今天就是目标日，优先复盘错题和到期卡片。'
      : feasibility === 'intense'
        ? `还剩 ${daysLeft} 天，任务较紧，建议增加每日学习量或缩小范围。`
        : feasibility === 'steady'
          ? `还剩 ${daysLeft} 天，按当前节奏稳步推进。`
          : `还剩 ${daysLeft} 天，时间较充裕，保持复习节奏。`;
  return {
    daysLeft,
    isPast,
    totalPending,
    activeCards: insights.activeCardCount,
    draftCount: insights.draftCount,
    dueOrOverdueCount: insights.overdueCount,
    recommendedDailyNew,
    recommendedDailyReview,
    statusLabel,
    feasibility,
  };
}
