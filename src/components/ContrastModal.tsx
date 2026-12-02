import { useEffect, useMemo, useRef, useState } from 'react';
import { Layers } from 'lucide-react';

import { ClozeText } from '@/components/ClozeText';
import { Modal } from '@/components/Modal';
import { SpeakButton } from '@/components/SpeakButton';
import { EmptyState, Loading } from '@/components/ui';
import { findConfusedCardPairs } from '@/domain/contrast';
import { hasCloze } from '@/domain/cloze';
import type { PracticeCardItem } from '@/domain/types';
import { stopSpeaking } from '@/lib/speech';
import { appService } from '@/services/app-service';

export function ContrastModal({
  open,
  cards,
  onClose,
}: {
  open: boolean;
  cards?: PracticeCardItem[];
  onClose: () => void;
}) {
  const [loadedCards, setLoadedCards] = useState<PracticeCardItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [pairIndex, setPairIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const loadSeqRef = useRef(0);
  const sourceCards = cards ?? loadedCards;
  const pairs = useMemo(() => findConfusedCardPairs(sourceCards), [sourceCards]);
  const pair = pairs[pairIndex];

  useEffect(() => {
    setPairIndex(0);
    setRevealed(false);
    stopSpeaking();

    if (!open || cards !== undefined) {
      loadSeqRef.current += 1;
      setLoading(false);
      return;
    }

    const reqId = ++loadSeqRef.current;
    setLoading(true);
    void appService.listPracticeCards({ kind: 'all' }).then((rows) => {
      if (reqId === loadSeqRef.current) setLoadedCards(rows);
    }).catch(() => {
      if (reqId === loadSeqRef.current) setLoadedCards([]);
    }).finally(() => {
      if (reqId === loadSeqRef.current) setLoading(false);
    });

    return () => {
      loadSeqRef.current += 1;
      stopSpeaking();
    };
  }, [open, cards]);

  function switchPair(nextIndex: number) {
    setPairIndex(Math.max(0, Math.min(pairs.length - 1, nextIndex)));
    setRevealed(false);
    stopSpeaking();
  }

  return (
    <Modal open={open} title="易混卡片对比" subtitle="先分别回忆两张卡，再同时揭晓答案。" onClose={onClose} wide>
      {loading ? <Loading label="正在筛选易混卡片…" /> : pairs.length === 0 ? (
        <EmptyState icon={Layers} title="暂时没有易混卡片对" copy="当前词库暂无明显易混卡片对，随着卡片与复习记录增多会自动为你筛出易混概念。" />
      ) : pair ? (
        <>
          <div className="contrast-modal-bar">
            <button type="button" className="btn btn-sm btn-ghost" disabled={pairIndex === 0} onClick={() => switchPair(pairIndex - 1)}>上一组</button>
            <span className="contrast-pair-count">第 {pairIndex + 1} / {pairs.length} 组</span>
            <span className="chip chip-amber">
              {pair.reason === 'similar_question' ? '题干易混' : pair.reason === 'shared_tag' ? '同标签对比' : '同源对比'}
            </span>
            <button type="button" className="btn btn-sm btn-ghost" disabled={pairIndex >= pairs.length - 1} onClick={() => switchPair(pairIndex + 1)}>下一组</button>
            {pair.sharedKeywords.length > 0 || pair.sharedTags.length > 0 ? (
              <div className="contrast-keywords" aria-label="共同关键词">
                {[...pair.sharedKeywords, ...pair.sharedTags].map((keyword, index) => <span className="tag-chip" key={`${keyword}:${index}`}>{keyword}</span>)}
              </div>
            ) : null}
          </div>
          <div className="contrast-pair-grid">
            {[pair.cardA, pair.cardB].map((card, index) => (
              <article className="contrast-card" key={card.cardId}>
                <div className="contrast-card-meta">
                  <strong>{card.conceptName}</strong>
                  {card.sourceTitle ? <span className="chip chip-plain">{card.sourceTitle}</span> : null}
                  {card.lapses > 0 ? <span className="chip chip-amber">遗忘 {card.lapses} 次</span> : null}
                </div>
                <div className="practice-question">
                  {hasCloze(card.question) ? <ClozeText text={card.question} revealed={revealed} /> : card.question}
                </div>
                <div className="practice-speech-row"><SpeakButton text={card.question} clozeMasked={!revealed} label="朗读题目" /></div>
                {revealed ? (
                  <div className="contrast-answer-box">
                    <div className="practice-answer-head"><strong>参考答案</strong><SpeakButton text={card.answer} label="朗读答案" /></div>
                    <p>{card.answer}</p>
                    {card.evidenceExcerpt ? <blockquote>{card.evidenceExcerpt}</blockquote> : null}
                  </div>
                ) : null}
                <span className="contrast-card-label" aria-hidden="true">{index === 0 ? 'A' : 'B'}</span>
              </article>
            ))}
          </div>
          <div className="contrast-reveal-actions">
            {revealed ? (
              <button type="button" className="btn btn-ghost" onClick={() => { setRevealed(false); stopSpeaking(); }}>收起答案</button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => setRevealed(true)}>同时揭晓对比答案</button>
            )}
          </div>
        </>
      ) : null}
    </Modal>
  );
}
