import { ShieldCheck } from 'lucide-react';

import { Modal } from '@/components/Modal';
import { useApp } from '@/store';

const PURPOSE_LABELS: Record<string, string> = {
  chat: '线索对话（流式回复）',
  grade: '主动回忆批改',
  generate_card: '从原文生成卡片草稿',
  generate_lesson: '生成引导学习课程',
  test_connection: '模型连接测试',
};

export function CloudConsent() {
  const preview = useApp((state) => state.cloudPreview);
  const resolve = useApp((state) => state.resolveCloudConsent);

  const purposeText = preview ? (PURPOSE_LABELS[preview.purpose] ?? '模型请求') : '';

  return (
    <Modal
      open={Boolean(preview)}
      title="确认本次发送内容与范围"
      subtitle="折页不会在后台静默调用模型。每次向外部端点发送前，先确认目标地址、模型与载荷摘要。"
      onClose={() => resolve(false)}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => resolve(false)}>
            先不用模型
          </button>
          <button
            type="button"
            className="btn btn-primary"
            autoFocus
            onClick={() => resolve(true)}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            同意并继续
          </button>
        </>
      }
    >
      {preview ? (
        <>
          <div className="consent-meta-card">
            <div className="consent-meta-row">
              <span>本次用途</span>
              <strong>{purposeText}</strong>
            </div>
            <div className="consent-meta-row">
              <span>目标端点</span>
              <strong className="mono">{preview.endpoint}</strong>
            </div>
            <div className="consent-meta-row">
              <span>调用模型</span>
              <strong className="mono">{preview.model}</strong>
            </div>
            <div className="consent-meta-row">
              <span>发送规模</span>
              <strong className="mono">
                {preview.messageCount} 条消息 · 约 {preview.charCount} 字
              </strong>
            </div>
          </div>

          <details className="guided-details consent-preview-details" open>
            <summary>查看本次发送载荷摘要</summary>
            <pre className="consent-payload-pre">{preview.payloadPreview}</pre>
          </details>

          <div className="privacy-section">
            <div className="eyebrow">不会发送</div>
            <ul className="privacy-list">
              <li>整个书架、其他无关线索、复习历史与排期记录。</li>
              <li>API 密钥不会写入提示词或导出快照，仅通过请求头直连你配置的目标地址。</li>
              <li>点击「先不用模型」将立即取消，不会产生任何网络外发请求。</li>
            </ul>
          </div>
        </>
      ) : null}
    </Modal>
  );
}
