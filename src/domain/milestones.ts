export type MilestoneId =
  | 'first-active'
  | 'day-clear'
  | 'streak-3'
  | 'streak-7'
  | 'mastered-10'
  | 'reviews-50';

export interface MilestoneInput {
  activeCards: number;
  masteredCards: number;
  totalReviews: number;
  streakDays: number;
  completedToday: number;
  dueCount: number;
}

export interface StudyMilestone {
  id: MilestoneId;
  title: string;
  description: string;
  current: number;
  target: number;
  progressPct: number;
  unlocked: boolean;
}

export interface MilestoneSummary {
  milestones: StudyMilestone[];
  unlockedCount: number;
  totalCount: number;
  nextHint: string;
}

const TOTAL_MILESTONES = 6;

function sanitizeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function progress(current: number, target: number): number {
  return Math.round((current / target) * 100);
}

export function computeStudyMilestones(input: MilestoneInput): MilestoneSummary {
  const activeCards = sanitizeCount(input.activeCards);
  const masteredCards = sanitizeCount(input.masteredCards);
  const totalReviews = sanitizeCount(input.totalReviews);
  const streakDays = sanitizeCount(input.streakDays);
  const completedToday = sanitizeCount(input.completedToday);
  const dueCount = sanitizeCount(input.dueCount);

  const milestoneInputs: Omit<StudyMilestone, 'progressPct'>[] = [
    {
      id: 'first-active',
      title: '迈出第一步',
      description: '启用一张卡片或完成一次复习。',
      current: Math.min(1, Math.max(activeCards > 0 ? 1 : 0, totalReviews > 0 ? 1 : 0)),
      target: 1,
      unlocked: activeCards >= 1 || totalReviews >= 1,
    },
    {
      id: 'day-clear',
      title: '今日清空',
      description: '今天完成至少一次复习，并清空当前待到期卡片。',
      current: completedToday >= 1 && dueCount === 0 ? 1 : 0,
      target: 1,
      unlocked: completedToday >= 1 && dueCount === 0,
    },
    {
      id: 'streak-3',
      title: '三日连胜',
      description: '连续学习达到 3 天。',
      current: Math.min(3, streakDays),
      target: 3,
      unlocked: streakDays >= 3,
    },
    {
      id: 'streak-7',
      title: '七日坚持',
      description: '连续学习达到 7 天。',
      current: Math.min(7, streakDays),
      target: 7,
      unlocked: streakDays >= 7,
    },
    {
      id: 'mastered-10',
      title: '稳固掌握',
      description: '掌握至少 10 个概念。',
      current: Math.min(10, masteredCards),
      target: 10,
      unlocked: masteredCards >= 10,
    },
    {
      id: 'reviews-50',
      title: '五十次淬炼',
      description: '累计完成 50 次正式复习。',
      current: Math.min(50, totalReviews),
      target: 50,
      unlocked: totalReviews >= 50,
    },
  ];
  const milestones: StudyMilestone[] = milestoneInputs.map((milestone) => ({
    ...milestone,
    progressPct: progress(milestone.current, milestone.target),
  }));

  const unlockedCount = milestones.filter((milestone) => milestone.unlocked).length;
  const nextMilestone = milestones.find((milestone) => !milestone.unlocked);
  let nextHint = '全部 6 项学习里程碑已达成';

  if (nextMilestone) {
    switch (nextMilestone.id) {
      case 'first-active':
        nextHint = '导入或启用第 1 张卡片即可解锁「迈出第一步」';
        break;
      case 'day-clear':
        if (completedToday < 1 && dueCount > 0) {
          nextHint = `今日再完成 1 次复习并清空 ${dueCount} 张待到期卡片即可解锁「今日清空」`;
        } else if (completedToday < 1) {
          nextHint = '今日再完成 1 次复习即可解锁「今日清空」';
        } else {
          nextHint = `清空 ${dueCount} 张待到期卡片即可解锁「今日清空」`;
        }
        break;
      case 'streak-3':
      case 'streak-7':
        nextHint = `再连续学习 ${nextMilestone.target - nextMilestone.current} 天即可解锁「${nextMilestone.title}」`;
        break;
      case 'mastered-10':
      case 'reviews-50':
        nextHint = `还差 ${nextMilestone.target - nextMilestone.current} 项即可解锁「${nextMilestone.title}」`;
        break;
    }
  }

  return {
    milestones,
    unlockedCount,
    totalCount: TOTAL_MILESTONES,
    nextHint,
  };
}
