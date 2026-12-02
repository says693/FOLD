import { Check, Layers, ShieldCheck, Sparkles } from 'lucide-react';

import type { ModelStatus } from '@/domain/types';
import { useApp } from '@/store';
import { PanelHeading, SettingsRow } from './shared';

export function PrivacySection({ model }: { model: ModelStatus }) {
  const requestCloudConsent = useApp((state) => state.requestCloudConsent);
  const toast = useApp((state) => state.toast);

  async function previewConsent() {
    const content = '这是发送确认框的预览示例。';
    await requestCloudConsent({
      id: 'settings-consent-preview',
      purpose: 'chat',
      provider: model.provider,
      endpoint: model.baseUrl || 'https://api.deepseek.com',
      model: model.model || 'deepseek-chat',
      messageCount: 1,
      charCount: content.length,
      payloadPreview: content,
      messages: [{ role: 'user', content }],
    });
    toast('info', '预览结束', '本次预览没有发送网络请求。');
  }

  return (
    <>
      <PanelHeading title="模型数据与隐私" detail="每次发送前确认目标端点、模型与载荷摘要。" />
      <div className="settings-list">
        <SettingsRow icon={Sparkles} label="对话" detail="当前消息、必要的相邻上下文、选中原文与来源标题。" />
        <SettingsRow icon={Layers} label="出卡" detail="当前会话必要的回复和证据，模型只返回草稿。" />
        <SettingsRow icon={Check} label="批改" detail="问题、参考答案、证据摘录、首次答案与会话意图。" />
        <SettingsRow icon={ShieldCheck} label="直连服务" detail="浏览器直接请求你配置的模型端点。服务端需允许跨域请求（CORS），Ollama 可通过 OLLAMA_ORIGINS 配置允许的网页来源。" />
        <SettingsRow icon={ShieldCheck} label="密钥与导出" detail="API Key 仅通过请求头发往配置的端点，与学习数据库隔离。TSV 和 JSON 导出不含密钥。" />
      </div>
      <div className="settings-actions">
        <button type="button" className="btn btn-subtle" onClick={() => void previewConsent()}>
          <ShieldCheck size={15} aria-hidden /> 预览发送确认框
        </button>
      </div>
    </>
  );
}
