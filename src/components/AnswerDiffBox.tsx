import { useMemo } from 'react';
import { compareRecallAnswer } from '@/domain/answer-diff';

export function AnswerDiffBox({ userAnswer, referenceAnswer }: { userAnswer: string; referenceAnswer: string }) {
  const diff = useMemo(() => compareRecallAnswer(userAnswer, referenceAnswer), [userAnswer, referenceAnswer]);

  return (
    <div className="answer-diff-box" aria-label="作答关键词核对">
      <div className="answer-diff-head">
        <span className="answer-diff-badge">{diff.skipped ? '未作答' : `要点覆盖 ${diff.coveragePct}%`}</span>
        <span>{diff.summaryLabel}</span>
      </div>
      <div className="answer-diff-text">
        {diff.referenceSegments.map((segment, idx) => segment.matched
          ? <mark className="diff-hit" key={idx}>{segment.text}</mark>
          : <span className="diff-miss" key={idx}>{segment.text}</span>)}
      </div>
      {diff.missingKeywords.length > 0 ? (
        <div className="answer-diff-missing">
          <span>可重点核对：</span>
          {diff.missingKeywords.map((kw) => <span className="chip chip-plain" key={kw}>{kw}</span>)}
        </div>
      ) : null}
    </div>
  );
}
