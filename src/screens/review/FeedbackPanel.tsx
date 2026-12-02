import { useState } from 'react';
import { AlertTriangle, Check, CircleHelp, CornerDownRight, FileWarning, Flag, Quote, RefreshCw, Sparkles } from 'lucide-react';
import { Spinner } from '@/components/ui';
import type { AttemptView, Feedback, PracticeAnswer, Verdict } from '@/domain/types';
import { feedbackVerdictLabel } from '@/lib/format';

const VERDICT_CLASS: Record<Verdict, string> = {
  correct: 'correct',
  partial: 'partial',
  wrong: 'wrong',
  insufficient_evidence: 'insufficient',
};

function feedbackNote(note: string | null, verdictLabel: string) {
  const text = note?.trim() ?? '';
  if (text === verdictLabel) return '';
  if (!text.startsWith(verdictLabel)) return text;
  const rest = text.slice(verdictLabel.length);
  return /^[\s，。；：、,.!:！?？;]/u.test(rest) ? rest.replace(/^[\s，。；：、,.!:！?？;]+/u, '') : text;
}

interface FeedbackPanelProps {
  attempt: AttemptView;
  busy: boolean;
  retrying: boolean;
  hintBusy: boolean;
  practiceBusy: boolean;
  actionError: string | null;
  onRetry: () => void;
  onSwitchSelf: () => void;
  onModelSettings: () => void;
  onRequestHint: () => void;
  onPractice: (answer: string) => Promise<boolean>;
  onObject: () => void;
  onSkip: () => void;
  onOpenCard: () => void;
}

function FeedbackLists({ feedback }: { feedback: Feedback }) {
  const sections = [
    { title: '做到的', items: feedback.hits, icon: Check, className: '' },
    { title: '需要修正', items: feedback.observedErrors, icon: AlertTriangle, className: 'errors' },
    { title: '还缺什么', items: feedback.missingPoints, icon: CircleHelp, className: 'missing' },
  ];

  return sections.filter(({ items }) => items.length > 0).map(({ title, items, icon: Icon, className }) => (
    <div className="feedback-block" key={title}>
      <div className="feedback-block-title">
        <Icon size={11} /> {title}
      </div>
      <ul className={`feedback-list${className ? ` ${className}` : ''}`}>
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  ));
}

function Evidence({ items }: { items: Feedback['evidence'] }) {
  if (items.length === 0) {
    return (
      <div className="feedback-block">
        <div className="feedback-block-title">
          <FileWarning size={11} /> 证据
        </div>
        <div className="settings-note">这次没有可核对的原文证据，无法据此评级或排期。</div>
      </div>
    );
  }

  return (
    <div className="feedback-block">
      <div className="feedback-block-title">
        <Quote size={11} /> 可核对证据
      </div>
      {items.map((item) => (
        <div key={`${item.chunkId}-${item.excerpt}`} className="evidence-box">
          <div className="evidence-excerpt">“{item.excerpt}”</div>
          <div className="evidence-meta">
            <span>{item.sourceTitle ?? '来源未提供'}</span>
            {item.label ? <><span>·</span><span>{item.label}</span></> : null}
            <span className={`chip ${item.matched ? 'chip-jade' : 'chip-danger'}`}>
              {item.matched ? '逐字定位成功' : '未能在当前版本定位'}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function PracticeBox({
  answers,
  busy,
  saving,
  onPractice,
}: {
  answers: PracticeAnswer[];
  busy: boolean;
  saving: boolean;
  onPractice: FeedbackPanelProps['onPractice'];
}) {
  const [practice, setPractice] = useState('');

  async function save() {
    if (await onPractice(practice.trim())) setPractice('');
  }

  return (
    <div className="practice-box">
      <div className="field-label">
        <span>再写一遍（可选）</span>
        <span className="tiny faint">{answers.length} 次练习</span>
      </div>
      <textarea
        className="textarea"
        value={practice}
        onChange={(event) => setPractice(event.target.value)}
        placeholder="看完反馈后，用自己的话重写一次。练习会附在本次记录里。"
        disabled={saving}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
        <button
          type="button"
          className="btn btn-sm btn-subtle"
          disabled={busy || !practice.trim()}
          onClick={() => void save()}
        >
          {saving ? <Spinner size={12} /> : <CornerDownRight size={12} />}
          记录练习
        </button>
      </div>
      {answers.length > 0 ? (
        <div className="practice-list">
          {answers.map((item) => (
            <div key={item.at} className="practice-row">
              <span className="faint tiny">
                {new Date(item.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
              </span>
              <span>{item.answer}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function FeedbackPanel({
  attempt,
  busy,
  retrying,
  hintBusy,
  practiceBusy,
  actionError,
  onRetry,
  onSwitchSelf,
  onModelSettings,
  onRequestHint,
  onPractice,
  onObject,
  onSkip,
  onOpenCard,
}: FeedbackPanelProps) {
  const { status, feedback } = attempt;

  if (status === 'grading' || retrying) {
    return (
      <div className="insight-card" style={{ alignItems: 'center' }}>
        <Spinner size={16} />
        <div>
          <div className="step-title">正在对照证据…</div>
          <div className="step-copy">你的首次答案已保存。</div>
        </div>
      </div>
    );
  }

  if (status === 'ai_failed') {
    return (
      <div className="ai-error-box">
        <div className="ai-error-title">
          <FileWarning size={14} /> AI 反馈没有完成
        </div>
        <div className="ai-error-copy">
          {actionError || attempt.aiError || '没有拿到有效反馈。'} 首次答案仍然保留。
        </div>
        <div className="ai-error-actions">
          <button type="button" className="btn btn-sm btn-subtle" disabled={busy} onClick={onRetry}>
            <RefreshCw size={12} /> 重试批改
          </button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onSwitchSelf}>
            改为自评
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onModelSettings}>
            检查模型设置
          </button>
        </div>
      </div>
    );
  }

  if (status !== 'feedback' && status !== 'insufficient' && status !== 'objected') return null;

  const objection = status === 'objected' ? (
    <div className="ai-error-box" style={feedback ? { marginTop: 12 } : undefined}>
      <div className="ai-error-title">
        <Flag size={14} /> {feedback ? '已对这次反馈提出异议' : '你已提出异议'}
      </div>
      <div className="ai-error-copy">
        {actionError || '请转为自评重评，或重新请求 AI 批改后再确认评级。'}
      </div>
      <div className="ai-error-actions">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={onSwitchSelf}>
          改为自评重评
        </button>
        <button type="button" className="btn btn-sm btn-subtle" disabled={busy} onClick={onRetry}>
          <RefreshCw size={12} /> 重新请求批改
        </button>
      </div>
    </div>
  ) : null;

  if (!feedback) return objection;

  const hint = attempt.hintUsed ? attempt.hintText ?? feedback.hint : null;
  const verdictLabel = feedbackVerdictLabel(feedback.verdict);
  const note = feedbackNote(feedback.note, verdictLabel);

  return (
    <div className="feedback-card">
      <div className="verdict-row">
        <span className={`verdict-stamp ${VERDICT_CLASS[feedback.verdict]}`}>
          {verdictLabel}
        </span>
        <div className="verdict-model">
          {feedback.model ?? '模型未标注'}
          <br />
          {attempt.feedbackMode === 'self' ? '自评 · 未使用模型' : '仅作参考 · 评级由你决定'}
        </div>
      </div>

      <FeedbackLists feedback={feedback} />
      <Evidence items={feedback.evidence} />
      {note ? <p className="field-hint" style={{ marginTop: 10 }}>{note}</p> : null}

      <div className="feedback-block">
        <div className="feedback-block-title">
          <Quote size={11} /> 参考答案
        </div>
        <div className="self-answer">{attempt.revision.answer}</div>
      </div>

      {objection}
      {status === 'feedback' ? (
        <>
          <div className="feedback-block">
            <div className="feedback-block-title">
              <Sparkles size={11} /> 需要一句提示？
            </div>
            {hint ? (
              <div className="hint-box">{hint}</div>
            ) : (
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={onRequestHint}>
                {hintBusy ? <Spinner size={12} /> : <CircleHelp size={12} />}
                看提示（会记入本次）
              </button>
            )}
          </div>
          <PracticeBox answers={attempt.practiceAnswers} busy={busy} saving={practiceBusy} onPractice={onPractice} />
        </>
      ) : null}
      {status === 'insufficient' ? (
        <div className="review-confirm-row">
          <div className="review-confirm-note">证据不足时无法确认评级或写入排期。</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onObject}>
              提出异议
            </button>
            <button type="button" className="btn btn-subtle btn-sm" disabled={busy} onClick={onSkip}>
              结束本次，不改排期
            </button>
          </div>
        </div>
      ) : null}
      <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={onOpenCard}>
        查看原卡
      </button>
    </div>
  );
}
