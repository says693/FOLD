import { describe, expect, it } from 'vitest';

import { exportStudyDigestMarkdown } from './study-digest';
import type { LearningInsights, MistakeEntry } from './types';

const insights: LearningInsights = {
  localDate: '2026-12-03', activeCardCount: 12, draftCount: 3, pausedCount: 1, weakCount: 1, overdueCount: 2,
  mastery: { fresh: 2, consolidating: 3, mastered: 4, weak: 1, total: 10 },
  next7: Array.from({ length: 7 }, (_, index) => ({ date: `2026-12-0${index + 3}`, label: `D${index + 1}`, count: index })),
  practiceSources: [], heatmap: [], mistakeCount: 1,
};

function mistake(overrides: Partial<MistakeEntry> = {}): MistakeEntry {
  return {
    cardId: 'card-1', conceptId: 'concept-1', conceptName: '网络概念', question: '记住 {{c1::TCP}}',
    answer: '{{c1::TCP}} 使用连接管理', evidenceExcerpt: '', sourceTitle: null, tags: [], lapses: 2,
    state: 'review', wrongCount: 1, partialCount: 1, latestObservedErrors: ['混淆协议'],
    mistakeNote: '先判断是否需要连接', lastAttemptAt: null, ...overrides,
  };
}

describe('exportStudyDigestMarkdown', () => {
  it('includes summary percentages, actual activity, due forecasts, and readable cloze mistakes', () => {
    const markdown = exportStudyDigestMarkdown({
      localDate: '2026-12-03', streak: 8, completedToday: 5, insights,
      week: [{ date: '2026-11-27', label: '周五', reviews: 4 }, { date: '2026-11-28', reviews: 2 }],
      mistakes: [mistake()],
    });
    expect(markdown).toContain('# 折页学习周报（2026-12-03）');
    expect(markdown).toContain('连续坚持 8 天');
    expect(markdown).toContain('启用 12 · 草稿 3 · 逾期 2');
    expect(markdown).toContain('新学 20% · 巩固 30% · 已掌握 40% · 薄弱 10%');
    expect(markdown).toContain('| 周五 | 4 |');
    expect(markdown).toContain('| 2026-11-28 | 2 |');
    expect(markdown).toContain('| D7 | 6 |');
    expect(markdown).toContain('记住 TCP');
    expect(markdown).toContain('要点：TCP 使用连接管理');
    expect(markdown).toContain('个人笔记：先判断是否需要连接');
    expect(markdown).not.toContain('{{c1::');
  });

  it('limits mistakes to ten, handles zero mastery, and redacts credential-like content', () => {
    const markdown = exportStudyDigestMarkdown({
      localDate: '2026-12-03', streak: 0, completedToday: 0,
      insights: { ...insights, mastery: { fresh: 0, consolidating: 0, mastered: 0, weak: 0, total: 0 } },
      week: [],
      mistakes: Array.from({ length: 11 }, (_, index) => mistake({
        conceptName: index === 0 ? 'token=supersecret123' : `Concept ${index}`,
      })),
    });
    expect(markdown).toContain('新学 0% · 巩固 0% · 已掌握 0% · 薄弱 0%');
    expect(markdown).toContain('token=[密钥已隐藏]');
    expect(markdown).not.toContain('supersecret123');
    expect(markdown.match(/^### \d+\./gm)).toHaveLength(10);
    expect(markdown).not.toContain('Concept 10');
  });
});
