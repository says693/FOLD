import { Sparkles } from 'lucide-react';
import { AnswerDiffBox } from '@/components/AnswerDiffBox';
import { SpeakButton } from '@/components/SpeakButton';
import type { AttemptView } from '@/domain/types';

export function SelfAssessPanel({ attempt, onOpenCard }: { attempt: AttemptView; onOpenCard: () => void }) {
  if (attempt.status !== 'awaiting_self') return null;
  const forgot = attempt.firstAnswer === '【想不起来】';

  return (
    <div className="self-assess">
      <div className="self-assess-title">
        <Sparkles size={16} /> 对照参考答案，自己评级
      </div>
      <div className="self-assess-copy">
        {forgot
          ? '你标记了「想不起来」，建议选 0 · 没想起。'
          : '这张卡是自评模式。请先看自己的答案，再展开参考答案。'}
      </div>
      <details open={forgot} style={{ marginTop: 10 }}>
        <summary className="link" style={{ cursor: 'pointer', display: 'inline-block' }}>
          展开参考答案
        </summary>
        <div className="self-answer-head">
          <strong>参考答案</strong>
          <SpeakButton key={attempt.id} text={attempt.revision.answer} label="朗读参考答案" />
        </div>
        <div className="self-answer">{attempt.revision.answer}</div>
        <AnswerDiffBox userAnswer={attempt.firstAnswer} referenceAnswer={attempt.revision.answer} />
      </details>
      <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={onOpenCard}>
        查看原卡
      </button>
    </div>
  );
}
