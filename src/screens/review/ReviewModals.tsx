import { useState } from 'react';
import { Flag, X } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { Spinner } from '@/components/ui';

interface ReviewModalsProps {
  modal: 'objection' | 'abandon' | null;
  answered: boolean;
  busy: boolean;
  onClose: () => void;
  onObjection: (reason: string) => void;
  onAbandon: () => void;
}

function ObjectionModal({
  busy,
  onClose,
  onObjection,
}: Pick<ReviewModalsProps, 'busy' | 'onClose' | 'onObjection'>) {
  const [reason, setReason] = useState('');

  return (
    <Modal
      open
      title="对这次反馈提出异议"
      subtitle="异议会写入本地事件日志，并保留原始反馈。"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !reason.trim()}
            onClick={() => onObjection(reason.trim())}
          >
            <Flag size={14} /> 记录异议
          </button>
        </>
      }
    >
      <label className="field">
        <span className="field-label">理由</span>
        <textarea
          className="textarea"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="例如，反馈漏掉了「登记完成」这个条件。"
        />
      </label>
    </Modal>
  );
}

export function ReviewModals({ modal, answered, busy, onClose, onObjection, onAbandon }: ReviewModalsProps) {
  if (modal === 'objection') {
    return <ObjectionModal busy={busy} onClose={onClose} onObjection={onObjection} />;
  }
  if (modal !== 'abandon') return null;

  return (
    <Modal
      open
      title={answered ? '放弃这次作答？' : '跳过这张？'}
      subtitle={answered ? '首次答案会保留，到期日保持原样。' : '还没有作答，可以直接放回队列。'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            继续作答
          </button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={onAbandon}>
            {busy ? <Spinner /> : <X size={14} />}
            跳过，不改排期
          </button>
        </>
      }
    >
      <div className="settings-note">跳过的卡片仍按原定的到期日出现在队列里。</div>
    </Modal>
  );
}
