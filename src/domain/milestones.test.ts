import { describe, expect, it } from 'vitest';
import { computeStudyMilestones } from './milestones';

const emptyInput = {
  activeCards: 0,
  masteredCards: 0,
  totalReviews: 0,
  streakDays: 0,
  completedToday: 0,
  dueCount: 0,
};

describe('computeStudyMilestones', () => {
  it('sanitizes negative and non-finite counts', () => {
    const summary = computeStudyMilestones({
      activeCards: -4,
      masteredCards: Number.NaN,
      totalReviews: Number.POSITIVE_INFINITY,
      streakDays: -1.8,
      completedToday: Number.NEGATIVE_INFINITY,
      dueCount: -2,
    });

    expect(summary.milestones.map(({ current, progressPct }) => [current, progressPct])).toEqual(
      Array.from({ length: 6 }, () => [0, 0]),
    );
    expect(summary.unlockedCount).toBe(0);
    expect(summary.nextHint).toBe('导入或启用第 1 张卡片即可解锁「迈出第一步」');
  });

  it('tracks progress and unlock conditions for each milestone', () => {
    const summary = computeStudyMilestones({
      activeCards: 1,
      masteredCards: 4,
      totalReviews: 25,
      streakDays: 5,
      completedToday: 1,
      dueCount: 2,
    });

    expect(summary.milestones.map(({ id, current, target, progressPct, unlocked }) => ({
      id,
      current,
      target,
      progressPct,
      unlocked,
    }))).toEqual([
      { id: 'first-active', current: 1, target: 1, progressPct: 100, unlocked: true },
      { id: 'day-clear', current: 0, target: 1, progressPct: 0, unlocked: false },
      { id: 'streak-3', current: 3, target: 3, progressPct: 100, unlocked: true },
      { id: 'streak-7', current: 5, target: 7, progressPct: 71, unlocked: false },
      { id: 'mastered-10', current: 4, target: 10, progressPct: 40, unlocked: false },
      { id: 'reviews-50', current: 25, target: 50, progressPct: 50, unlocked: false },
    ]);
    expect(summary.unlockedCount).toBe(2);
    expect(summary.totalCount).toBe(6);
    expect(summary.nextHint).toBe('清空 2 张待到期卡片即可解锁「今日清空」');
  });

  it('uses total reviews for the first-step milestone and reports the next threshold', () => {
    const summary = computeStudyMilestones({
      ...emptyInput,
      totalReviews: 1,
      streakDays: 2,
      masteredCards: 8,
      completedToday: 1,
    });

    expect(summary.milestones[0].unlocked).toBe(true);
    expect(summary.milestones[2].current).toBe(2);
    expect(summary.milestones[3].current).toBe(2);
    expect(summary.milestones[4].progressPct).toBe(80);
    expect(summary.nextHint).toBe('再连续学习 1 天即可解锁「三日连胜」');
  });

  it('describes the remaining work for today and each count milestone', () => {
    expect(computeStudyMilestones({
      ...emptyInput,
      activeCards: 1,
      dueCount: 3,
    }).nextHint).toBe('今日再完成 1 次复习并清空 3 张待到期卡片即可解锁「今日清空」');

    expect(computeStudyMilestones({
      ...emptyInput,
      activeCards: 1,
      completedToday: 1,
      dueCount: 0,
      streakDays: 7,
      masteredCards: 6,
    }).nextHint).toBe('还差 4 项即可解锁「稳固掌握」');

    expect(computeStudyMilestones({
      ...emptyInput,
      activeCards: 1,
      completedToday: 1,
      dueCount: 0,
      masteredCards: 10,
      totalReviews: 47,
      streakDays: 7,
    }).nextHint).toBe('还差 3 项即可解锁「五十次淬炼」');
  });

  it('unlocks every milestone at its threshold and clamps progress at 100 percent', () => {
    const summary = computeStudyMilestones({
      activeCards: 20,
      masteredCards: 11,
      totalReviews: 60,
      streakDays: 9,
      completedToday: 2,
      dueCount: 0,
    });

    expect(summary.milestones.every((milestone) => milestone.unlocked)).toBe(true);
    expect(summary.milestones.map(({ progressPct }) => progressPct)).toEqual([100, 100, 100, 100, 100, 100]);
    expect(summary.unlockedCount).toBe(6);
    expect(summary.totalCount).toBe(6);
    expect(summary.nextHint).toBe('全部 6 项学习里程碑已达成');
  });
});
