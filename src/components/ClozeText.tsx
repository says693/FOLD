import { Fragment } from 'react';
import { parseClozeSegments } from '@/domain/cloze';

export function ClozeText({ text, revealed }: { text: string; revealed: boolean }) {
  return (
    <>
      {parseClozeSegments(text).map((seg, index) => {
        if (seg.type === 'text') {
          return <Fragment key={index}>{seg.value}</Fragment>;
        }

        if (!revealed) {
          return (
            <span key={index} className="cloze-blank" aria-label="待填空">
              {seg.hint ? `[ ____（${seg.hint}）]` : '[ ____ ]'}
            </span>
          );
        }

        return (
          <mark key={index} className="cloze-reveal">
            {seg.answer}
            {seg.hint ? <span className="cloze-hint"> · {seg.hint}</span> : null}
          </mark>
        );
      })}
    </>
  );
}
