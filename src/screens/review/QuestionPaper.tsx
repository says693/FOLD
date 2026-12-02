import { Clock, CornerDownRight, Timer } from 'lucide-react';
import { ClozeText } from '@/components/ClozeText';
import { SpeakButton } from '@/components/SpeakButton';
import { Spinner } from '@/components/ui';
import { hasCloze } from '@/domain/cloze';
import type { AttemptView } from '@/domain/types';
import { formatDuration, originLabel } from '@/lib/format';

export function QuestionPaper({ attempt, isSelf, revealed = false }: {
  attempt: AttemptView;
  isSelf: boolean;
  revealed?: boolean;
}) {
  return (
    <div className="question-paper paper-card">
      <div className="question-top">
        <span className="question-label">主动回忆</span>
        <span className="chip chip-plain">{originLabel(attempt.card.exerciseOrigin)}</span>
        {attempt.card.sourceTitle ? <span className="chip">{attempt.card.sourceTitle}</span> : null}
        {isSelf ? <span className="chip chip-jade">自评 · 不调用模型</span> : null}
        {attempt.hintUsed ? <span className="chip chip-amber">用过提示</span> : null}
        <SpeakButton key={attempt.id} text={attempt.card.question} clozeMasked={!revealed} label="朗读题目" />
      </div>
      <div className="question-text">
        {hasCloze(attempt.card.question)
          ? <ClozeText text={attempt.card.question} revealed={Boolean(revealed)} />
          : attempt.card.question}
      </div>
      <div className="question-hint">
        {isSelf
          ? '先独立想起。提交后对照原卡内容，由你决定评级。'
          : '先独立想起。提交后会保存首次答案，再请求模型对照证据给出反馈。最终评级由你确认。'}
      </div>
    </div>
  );
}

interface AnswerPanelProps {
  answer: string;
  elapsed: number;
  isSelf: boolean;
  busy: boolean;
  actionError: string | null;
  onAnswerChange: (value: string) => void;
  onLeave: () => void;
  onSkip: () => void;
  onForgot: () => void;
  onSwitchSelf: () => void;
  onSubmit: () => void;
}

export function AnswerPanel({
  answer,
  elapsed,
  isSelf,
  busy,
  actionError,
  onAnswerChange,
  onLeave,
  onSkip,
  onForgot,
  onSwitchSelf,
  onSubmit,
}: AnswerPanelProps) {
  const canSubmit = !busy && Boolean(answer.trim());

  return (
    <div className="answer-panel">
      <textarea
        value={answer}
        onChange={(event) => onAnswerChange(event.target.value)}
        placeholder="用你自己的话回答。写不清楚也没关系，先留下真实的提取痕迹。"
        disabled={busy}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            if (canSubmit) onSubmit();
          }
        }}
      />
      <div className="answer-meta">
        <span>
          <Timer size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
          {formatDuration(elapsed * 1000)} · 首次答案提交后不可改写
        </span>
        <span>{answer.length} 字</span>
      </div>
      {actionError ? <div className="form-error">{actionError}</div> : null}
      <div className="review-actions">
        <div className="left">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onLeave}>
            暂时离开
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onSkip}>
            跳过这张
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onForgot}>
            想不起来
          </button>
          {!isSelf ? (
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onSwitchSelf}>
              改为自评
            </button>
          ) : null}
        </div>
        <div className="right">
          <span className="tiny faint">Ctrl / ⌘ + Enter</span>
          <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={onSubmit}>
            {busy ? <Spinner /> : <CornerDownRight size={14} />}
            {busy ? '保存并批改…' : isSelf ? '保存并自评' : '提交作答'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SavedAnswer({ attempt, elapsed }: { attempt: AttemptView; elapsed: number }) {
  return (
    <div className="answer-saved">
      <div className="eyebrow">你的首次答案</div>
      <div className="answer-saved-text">{attempt.firstAnswer}</div>
      <div className="answer-meta" style={{ marginTop: 8 }}>
        <span>
          <Clock size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
          用时 {formatDuration(attempt.latencyMs ?? elapsed * 1000)}
        </span>
        <span>{attempt.firstAnswer.length} 字</span>
      </div>
    </div>
  );
}
