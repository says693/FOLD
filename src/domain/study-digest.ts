import { redactSecretText } from './export';
import { stripClozeToPlainAnswer } from './cloze';
import type { DayCount, LearningInsights, MistakeEntry } from './types';

export type DayActivity = Pick<DayCount, 'date' | 'reviews'> & Partial<Pick<DayCount, 'label'>>;

export function exportStudyDigestMarkdown(input: {
  localDate: string;
  streak: number;
  completedToday: number;
  insights: LearningInsights;
  week: DayActivity[];
  mistakes: MistakeEntry[];
}): string {
  const { insights } = input;
  const mastery = insights.mastery;
  const percent = (count: number) => mastery.total > 0 ? Math.round((count / mastery.total) * 100) : 0;
  const lines = [
    `# 折页学习周报（${redactSecretText(input.localDate)}）`,
    '',
    `- 连续坚持 ${input.streak} 天`,
    `- 今日完成 ${input.completedToday}`, 
    `- 卡片：启用 ${insights.activeCardCount} · 草稿 ${insights.draftCount} · 逾期 ${insights.overdueCount}`,
    `- 掌握度：新学 ${percent(mastery.fresh)}% · 巩固 ${percent(mastery.consolidating)}% · 已掌握 ${percent(mastery.mastered)}% · 薄弱 ${percent(mastery.weak)}%`,
    '',
    '## 近 7 天已确认学习',
    '',
    '| 日期 | 已确认复习 |',
    '| --- | ---: |',
    ...input.week.map((day) => `| ${redactSecretText(day.label?.trim() || day.date)} | ${day.reviews} |`),
    '',
    '## 未来 7 天到期预测',
    '',
    '| 日期 | 待复习 |',
    '| --- | ---: |',
    ...insights.next7.map((day) => `| ${redactSecretText(day.label || day.date)} | ${day.count} |`),
    '',
    '## 关键错题与薄弱点',
    '',
  ];

  const mistakes = input.mistakes.slice(0, 10);
  if (mistakes.length === 0) {
    lines.push('本周没有记录到错题。', '');
  } else {
    mistakes.forEach((mistake: MistakeEntry, index) => {
      lines.push(
        `### ${index + 1}. ${redactSecretText(mistake.conceptName)}`,
        '',
        `- 错误 ${mistake.wrongCount} 次 · 部分正确 ${mistake.partialCount} 次 · 遗忘 ${mistake.lapses} 次`,
      );
      const question = redactSecretText(stripClozeToPlainAnswer(mistake.question).trim());
      const answer = redactSecretText(stripClozeToPlainAnswer(mistake.answer).trim());
      if (question) lines.push(`- 问题：${question}`);
      if (answer) lines.push(`- 要点：${answer}`);
      for (const error of mistake.latestObservedErrors) lines.push(`- 薄弱点：${redactSecretText(error)}`);
      if (mistake.mistakeNote?.trim()) lines.push(`- 个人笔记：${redactSecretText(mistake.mistakeNote.trim())}`);
      lines.push('');
    });
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
