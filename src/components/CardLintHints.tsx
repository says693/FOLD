import { useMemo } from 'react';

import { lintCardDraft } from '@/domain/card-linter';

export function CardLintHints({ question, answer }: { question: string; answer: string }) {
  const issues = useMemo(() => lintCardDraft({ question, answer }), [question, answer]);

  if (!question.trim() && !answer.trim()) return null;
  if (question.trim() && answer.trim() && issues.length === 0) {
    return <div className="card-lint-ok">✓ 题干与答案结构清晰，适合主动回忆</div>;
  }

  return (
    <div className="card-lint-list" aria-live="polite">
      {issues.map((issue) => (
        <div className={`card-lint-item ${issue.severity}`} key={issue.code}>
          <div>{issue.message}</div>
          <p>{issue.suggestion}</p>
        </div>
      ))}
    </div>
  );
}
