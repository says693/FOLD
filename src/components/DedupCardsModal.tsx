import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Layers } from 'lucide-react';

import { ClozeText } from '@/components/ClozeText';
import { Modal } from '@/components/Modal';
import { EmptyState, ErrorState, Loading, Spinner } from '@/components/ui';
import { findDuplicateCardGroups, type DuplicateGroup } from '@/domain/dedup';
import { hasCloze } from '@/domain/cloze';
import { normalizeError } from '@/lib/errors';
import { statusLabel } from '@/lib/format';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

interface DedupCardsModalProps {
  open: boolean;
  onClose: () => void;
  onResolved: () => Promise<void> | void;
}

export function DedupCardsModal({ open, onClose, onResolved }: DedupCardsModalProps) {
  const toast = useApp((state) => state.toast);
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [keepOverrides, setKeepOverrides] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loadSeqRef = useRef(0);

  async function loadGroups() {
    const reqId = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const cards = await appService.listCards();
      if (reqId !== loadSeqRef.current) return;
      setGroups(findDuplicateCardGroups(cards));
    } catch (err) {
      if (reqId === loadSeqRef.current) setError(normalizeError(err).message);
    } finally {
      if (reqId === loadSeqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1;
      return;
    }
    setKeepOverrides({});
    void loadGroups();
    return () => { loadSeqRef.current += 1; };
  }, [open]);

  const allToArchiveIds = useMemo(
    () => groups.flatMap((group) => group.cards
      .map((card) => card.id)
      .filter((id) => id !== (keepOverrides[group.id] ?? group.keepCardId))),
    [groups, keepOverrides],
  );

  async function archiveCards(ids: string[]) {
    if (!ids.length || busy) return;
    setBusy(true);
    try {
      const result = await appService.bulkUpdateCards(ids, 'archive');
      toast('success', '重复卡片已归档', `已处理 ${result.affectedCount} 张冗余卡，历史记录均已保留。`);
      await loadGroups();
      await onResolved();
    } catch (err) {
      toast('error', '归档失败', normalizeError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="查重清理" subtitle="检查全部卡片，并选择每组要保留的版本。" onClose={() => (busy ? undefined : onClose())} wide>
      {loading ? <Loading label="正在检查重复卡片…" /> : error ? (
        <ErrorState message={error} onRetry={() => void loadGroups()} />
      ) : groups.length === 0 ? (
        <EmptyState icon={Layers} title="没有发现重复卡片" />
      ) : (
        <>
          <div className="dedup-summary-bar">
            <span>发现 {groups.length} 组重复，共 {allToArchiveIds.length} 张冗余卡</span>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy || allToArchiveIds.length === 0} onClick={() => void archiveCards(allToArchiveIds)}>
              {busy ? <Spinner /> : <Archive size={13} />}
              一键归档全部冗余卡 ({allToArchiveIds.length})
            </button>
          </div>
          <div className="dedup-groups">
            {groups.map((group) => {
              const keepId = keepOverrides[group.id] ?? group.keepCardId;
              const otherIds = group.cards.map((card) => card.id).filter((id) => id !== keepId);
              return (
                <section className="dedup-group" key={group.id}>
                  <div className="dedup-group-head">
                    <div className="dedup-group-title">
                      <span className="chip chip-amber">{group.reason === 'exact' ? '完全重复' : `相似 ${Math.round(group.similarity * 100)}%`}</span>
                      <span>{group.cards.length} 张卡片</span>
                    </div>
                    <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => void archiveCards(otherIds)}>
                      {busy ? <Spinner /> : <Archive size={13} />}
                      归档其余 {otherIds.length} 张
                    </button>
                  </div>
                  <div className="dedup-card-list">
                    {group.cards.map((card) => {
                      const isKept = card.id === keepId;
                      return (
                        <div className={`dedup-card-row${isKept ? ' is-kept' : ''}`} key={card.id}>
                          <div className="dedup-card-main">
                            <div className="dedup-question">
                              {hasCloze(card.question) ? <ClozeText text={card.question} revealed /> : card.question}
                            </div>
                            <div className="dedup-card-meta">
                              <strong>{card.conceptName}</strong>
                              <span className="chip chip-plain">{statusLabel(card.status)}</span>
                              {card.sourceTitle ? <span className="chip">{card.sourceTitle}</span> : null}
                              <span className="faint tiny">{card.reps} 次复习 · 遗忘 {card.lapses} 次</span>
                            </div>
                          </div>
                          <div className="dedup-card-actions">
                            {isKept ? <span className="dedup-keep-badge">{keepOverrides[group.id] ? '保留' : '推荐保留'}</span> : (
                              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setKeepOverrides((current) => ({ ...current, [group.id]: card.id }))}>改留此卡</button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
      <p className="settings-note">归档仅移除重复项出队，保留卡片的 SM-2 排期与历史复习记录均不受影响。</p>
    </Modal>
  );
}
