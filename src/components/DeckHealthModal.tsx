import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

import { Modal } from '@/components/Modal';
import { EmptyState, ErrorState, Loading } from '@/components/ui';
import { lintCardDraft, summarizeDeckHealth, type CardLintIssue } from '@/domain/card-linter';
import type { CardSummary } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { statusLabel } from '@/lib/format';
import { appService } from '@/services/app-service';

type HealthFilter = 'all' | 'warn' | 'info';

type ScannedCard = {
  card: CardSummary;
  answer: string;
  issues: CardLintIssue[];
};

const FILTERS: { key: HealthFilter; label: string }[] = [
  { key: 'all', label: '全部建议' },
  { key: 'warn', label: '仅高风险' },
  { key: 'info', label: '优化建议' },
];

export function DeckHealthModal({ open, onClose, onOpenCard }: {
  open: boolean;
  onClose: () => void;
  onOpenCard: (cardId: string) => void;
}) {
  const [scanned, setScanned] = useState<ScannedCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<HealthFilter>('all');
  const loadSeqRef = useRef(0);

  const scan = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setScanned([]);
    try {
      const cards = await appService.listCards();
      if (seq !== loadSeqRef.current) return;
      const selected = cards
        .filter((card) => card.status !== 'archived')
        .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
        .slice(0, 200);
      const resolved: ScannedCard[] = [];
      for (let start = 0; start < selected.length; start += 10) {
        const batch = selected.slice(start, start + 10);
        const results = await Promise.allSettled(batch.map((card) => appService.getCard(card.id)));
        if (seq !== loadSeqRef.current) return;
        results.forEach((result, index) => {
          const card = batch[index];
          const detail = result.status === 'fulfilled' ? result.value : null;
          const revisionId = detail?.summary.revisionId ?? card.revisionId;
          const answer = detail?.revisions.find((revision) => revision.id === revisionId)?.answer
            ?? card.answerPreview;
          resolved.push({ card, answer, issues: lintCardDraft({ question: card.question, answer }) });
        });
      }
      if (seq === loadSeqRef.current) setScanned(resolved);
    } catch (err) {
      if (seq === loadSeqRef.current) setError(normalizeError(err).message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setFilter('all');
      void scan();
    } else {
      loadSeqRef.current += 1;
    }
    return () => { loadSeqRef.current += 1; };
  }, [open, scan]);

  const summary = useMemo(() => summarizeDeckHealth(scanned.map(({ card, answer }) => ({
    question: card.question,
    answer,
  }))), [scanned]);
  const flagged = useMemo(() => scanned.map((entry) => ({
    ...entry,
    issues: entry.issues.filter((issue) => filter === 'all' || issue.severity === filter),
  })).filter((entry) => entry.issues.length > 0), [filter, scanned]);

  function close() {
    loadSeqRef.current += 1;
    onClose();
  }

  return (
    <Modal
      open={open}
      title="卡片库质量体检"
      subtitle="检查最近更新的最多 200 张未归档卡片，仅提供建议，不会修改卡片或排期。"
      onClose={close}
      wide
    >
      {loading ? <Loading label="正在检查卡片结构与答案…" /> : error ? (
        <ErrorState message={error} onRetry={() => void scan()} />
      ) : (
        <>
          <div className="health-summary-bar" aria-label="卡片体检统计">
            <div className="health-kpi"><span>已扫描</span><strong>{summary.totalCards}</strong></div>
            <div className="health-kpi"><span>结构清晰</span><strong>{summary.cleanCards}</strong></div>
            <div className="health-kpi"><span>高风险警告</span><strong>{summary.warnCards}</strong></div>
          </div>
          <div className="health-filter-row" role="group" aria-label="筛选体检建议">
            {FILTERS.map((item) => (
              <button
                type="button"
                className={`btn btn-sm ${filter === item.key ? 'btn-primary' : 'btn-ghost'}`}
                key={item.key}
                aria-pressed={filter === item.key}
                onClick={() => setFilter(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {flagged.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title={filter === 'all' ? '卡片库状态很健康' : filter === 'warn' ? '未发现高风险警告' : '没有需要优化的建议'}
              copy={filter === 'all'
                ? '已扫描卡片均未发现剧透或语法问题，适合高效主动回忆。'
                : '当前筛选下没有匹配的建议，可切换到「全部建议」查看其余检查结果。'}
            />
          ) : (
            <div className="health-card-list">
              {flagged.map(({ card, issues }) => (
                <section className="health-card-row" key={card.id}>
                  <div className="health-card-head">
                    <strong>{card.conceptName}</strong>
                    <span className="chip chip-plain">{statusLabel(card.status)}</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`去修改：${card.conceptName}`}
                      onClick={() => { close(); onOpenCard(card.id); }}
                    >
                      去修改
                    </button>
                  </div>
                  <p className="health-card-question">{card.question}</p>
                  <div className="card-lint-list">
                    {issues.map((issue) => (
                      <div className={`card-lint-item ${issue.severity}`} key={issue.code}>
                        <div>{issue.message}</div>
                        <p>{issue.suggestion}</p>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
