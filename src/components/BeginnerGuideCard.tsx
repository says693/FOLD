import { useState } from 'react';

import type { View } from '@/domain/types';

const DISMISSED_KEY = 'fold.beginnerGuideDismissed';

function readDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function BeginnerGuideCard({
  sourcesCount,
  activeCards,
  completedToday,
  streak,
  onNavigate,
}: {
  sourcesCount: number;
  activeCards: number;
  completedToday: number;
  streak: number;
  onNavigate: (view: View) => void;
}) {
  const [dismissed, setDismissed] = useState(readDismissed);

  if (dismissed || (activeCards >= 3 && (streak >= 1 || completedToday >= 1))) {
    return null;
  }

  const steps = [
    {
      title: '导入笔记或选主题',
      done: sourcesCount > 0,
      action: '去导入',
      target: { name: 'library', openImport: true } as const,
    },
    {
      title: '批量导入或启用卡片',
      done: activeCards > 0,
      action: '去卡片库',
      target: { name: 'cards' } as const,
    },
    {
      title: '开始回忆或自由刷题',
      done: completedToday > 0,
      action: '去复习',
      target: { name: 'review' } as const,
    },
  ];

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // The guide remains dismissed for this page even when storage is unavailable.
    }
  }

  return (
    <section className="beginner-guide" aria-label="新手指引">
      <div className="beginner-guide-head">
        <div>
          <div className="eyebrow">从第一步开始</div>
          <h2>新手指引</h2>
        </div>
        <button
          type="button"
          className="link small"
          aria-label="收起新手指引"
          onClick={dismiss}
        >
          收起指引
        </button>
      </div>
      <div className="beginner-steps">
        {steps.map((step, index) => (
          <article
            key={step.title}
            className={`beginner-step-card ${step.done ? 'is-done' : 'is-todo'}`}
            data-state={step.done ? 'done' : 'todo'}
          >
            <div className="beginner-step-state" aria-label={step.done ? '已完成' : '待完成'}>
              <span aria-hidden="true">{step.done ? '✓' : index + 1}</span>
              <span>{step.done ? '已完成' : '待完成'}</span>
            </div>
            <h3>{step.title}</h3>
            <div className="beginner-step-actions">
              <button
                type="button"
                className="btn btn-subtle"
                onClick={() => onNavigate(step.target)}
              >
                {step.action}
              </button>
              {index === 2 && activeCards > 0 ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onNavigate({ name: 'practice', scope: { kind: 'all' } })}
                >
                  自由刷题
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
