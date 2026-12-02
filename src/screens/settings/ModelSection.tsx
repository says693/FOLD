import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Eye, EyeOff, KeyRound, Save, Sparkles, Trash2 } from 'lucide-react';

import { DeepSeekGuide } from '@/components/DeepSeekGuide';
import { Modal } from '@/components/Modal';
import { Field, Spinner } from '@/components/ui';
import type { ModelStatus, ModelConfigInput, TestModelResult } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { formatDateTimeCN } from '@/lib/format';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';
import { PanelHeading } from './shared';

const PROVIDERS = [
  { id: 'deepseek', name: 'DeepSeek', desc: 'api.deepseek.com', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { id: 'openai', name: 'OpenAI', desc: 'api.openai.com', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'openrouter', name: 'OpenRouter', desc: 'openrouter.ai', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat' },
  { id: 'ollama', name: 'Ollama', desc: '本机 11434', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
  { id: 'custom', name: '自定义', desc: '兼容接口', baseUrl: '', model: '' },
];

function normalizeEndpoint(url: string) {
  return url.trim().replace(/\/+$/, '');
}

function providerFor(url: string) {
  return PROVIDERS.find((item) => item.baseUrl && (item.baseUrl === url ||
    (item.id === 'deepseek' && url === `${item.baseUrl}/v1`)));
}

export function ModelSection({
  activeModel, visible, onUpdate,
}: {
  activeModel: ModelStatus;
  visible: boolean;
  onUpdate: (model: ModelStatus) => void;
}) {
  const refreshAll = useApp((state) => state.refreshAll);
  const toast = useApp((state) => state.toast);

  const initialEndpoint = normalizeEndpoint(activeModel.baseUrl);
  const initialPreset = providerFor(initialEndpoint);
  const [provider, setProvider] = useState(initialPreset?.id ?? (initialEndpoint ? 'custom' : activeModel.provider));
  const [baseUrl, setBaseUrl] = useState(initialEndpoint);
  const [model, setModel] = useState(activeModel.model || initialPreset?.model || '');
  const [apiKey, setApiKey] = useState('');
  const [persist, setPersist] = useState<'local' | 'session'>('local');
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'clear' | null>(null);
  const [testResult, setTestResult] = useState<TestModelResult | null>(null);
  const [clearKeyOpen, setClearKeyOpen] = useState(false);
  const [modelDetailsOpen, setModelDetailsOpen] = useState(initialPreset?.id !== 'deepseek');
  const [deepSeekGuideOpen, setDeepSeekGuideOpen] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!visible) setShowKey(false);
  }, [visible]);

  const endpoint = normalizeEndpoint(baseUrl);
  const preset = providerFor(endpoint);
  const sameEndpoint = endpoint === normalizeEndpoint(activeModel.baseUrl);
  const needsNewKey = Boolean(activeModel?.hasApiKey && !sameEndpoint && !apiKey.trim());
  const canSave = Boolean(endpoint && model.trim()) && !needsNewKey;
  const canTest = canSave && Boolean(apiKey.trim() || (sameEndpoint && activeModel.hasApiKey) || provider === 'ollama');

  function selectProvider(item: (typeof PROVIDERS)[number]) {
    setProvider(item.id);
    setBaseUrl(item.baseUrl);
    setModel(item.model);
    setApiKey('');
    setShowKey(false);
    if (item.id !== 'deepseek') setModelDetailsOpen(true);
    setTestResult(null);
  }

  async function saveModel(test: boolean) {
    if (busy || !(test ? canTest : canSave)) return;
    setBusy(test ? 'test' : 'save');
    setTestResult(null);
    let saved = false;
    try {
      const input: ModelConfigInput = {
        provider,
        baseUrl: endpoint,
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      };
      const next = await appService.saveModelConfig(input, { persist });
      saved = true;
      onUpdate(next);
      setApiKey('');
      setShowKey(false);
      if (test) {
        const result = await appService.testModel();
        setTestResult(result);
        toast(result.ok ? 'success' : 'error', result.ok ? '连接成功' : '连接失败', result.message);
      } else {
        toast('success', '模型配置已保存');
      }
    } catch (error) {
      const message = normalizeError(error).message;
      if (test && saved) {
        setTestResult({ ok: false, latencyMs: 0, message, model });
        toast('error', '连接失败', message);
      } else {
        toast('error', '保存失败', message);
      }
    } finally {
      if (saved) {
        if (test) {
          try {
            onUpdate((await appService.settingsView()).model);
          } catch (error) {
            toast('error', '读取模型状态失败', normalizeError(error).message);
          }
        }
        await refreshAll();
      }
      setBusy(null);
    }
  }

  async function clearKey() {
    if (busy) return;
    setBusy('clear');
    try {
      onUpdate(await appService.clearApiKey());
      setApiKey('');
      setShowKey(false);
      setClearKeyOpen(false);
      setTestResult(null);
      await refreshAll();
      toast('success', '密钥已清除');
    } catch (error) {
      toast('error', '清除失败', normalizeError(error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PanelHeading title="模型连接" detail="可选 · 离线阅读和自评不需要连接模型。">
        <span className="settings-status" data-status={activeModel.configured ? 'ready' : 'idle'}>
          <span className="settings-status-dot" aria-hidden />
          {activeModel.configured ? '已配置' : '未配置'}
        </span>
      </PanelHeading>
      <fieldset className="settings-fieldset" disabled={Boolean(busy)}>
        <legend className="settings-label">服务商</legend>
        <div className="settings-provider-grid">
          {PROVIDERS.map((item) => (
            <button key={item.id} type="button" className="settings-provider" aria-pressed={provider === item.id} onClick={() => selectProvider(item)}>
              <span className="settings-provider-name">{item.name}<Check size={13} aria-hidden /></span>
              <span className="settings-provider-domain">{item.desc}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="settings-model-tools">
        <button type="button" className="btn btn-ghost" onClick={() => setDeepSeekGuideOpen(true)}>
          <KeyRound size={15} aria-hidden /> 获取 DeepSeek API Key
        </button>
        <button
          type="button" className="btn btn-ghost settings-disclosure"
          aria-expanded={modelDetailsOpen} aria-controls="model-connection-details"
          onClick={() => setModelDetailsOpen((current) => !current)}
        >
          <ChevronRight size={15} aria-hidden /> {modelDetailsOpen ? '收起高级设置' : '高级设置'}
        </button>
      </div>
      <div className="settings-details" id="model-connection-details" data-open={modelDetailsOpen} inert={!modelDetailsOpen}>
        <div className="settings-details-inner">
          <div className="settings-details-fields">
            <Field label="Base URL" hint="OpenAI 兼容接口，末尾不带 /。">
              <input
                className="input" value={baseUrl} disabled={Boolean(busy)}
                aria-label="Base URL"
                onChange={(event) => {
                  const next = event.target.value;
                  setBaseUrl(next);
                  setProvider(providerFor(normalizeEndpoint(next))?.id ?? 'custom');
                  setApiKey('');
                  setShowKey(false);
                  setTestResult(null);
                }}
                placeholder="https://api.deepseek.com" spellCheck={false}
              />
            </Field>
            <Field label="模型名" hint={preset ? `预设：${preset.name}` : '自定义端点的模型 ID'}>
              <input className="input" value={model} disabled={Boolean(busy)} aria-label="模型名"
                onChange={(event) => { setModel(event.target.value); setTestResult(null); }}
                placeholder="deepseek-chat" spellCheck={false}
              />
            </Field>
          </div>
        </div>
      </div>
      <div className="settings-key">
        <label className="settings-label" htmlFor="model-api-key">API Key</label>
        <div className="settings-key-field">
          <input
            id="model-api-key" ref={keyInput} className="input" type={showKey ? 'text' : 'password'}
            value={apiKey} disabled={Boolean(busy)}
            onChange={(event) => { setApiKey(event.target.value); setTestResult(null); }}
            placeholder={sameEndpoint && activeModel.hasApiKey ? '已保存 · 留空不修改' : '粘贴 API Key'}
            autoComplete="off" aria-describedby="model-api-key-hint" spellCheck={false}
          />
          <button type="button" className="settings-key-toggle" disabled={Boolean(busy)}
            title={showKey ? '隐藏密钥' : '显示密钥'} aria-label={showKey ? '隐藏密钥' : '显示密钥'}
            onClick={() => setShowKey((value) => !value)}
          >
            {showKey ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </button>
        </div>
        <p id="model-api-key-hint" className="settings-hint">
          {needsNewKey ? '服务地址已变更，需填写新密钥或先清除旧密钥。'
            : sameEndpoint && activeModel.hasApiKey ? '已保存密钥。留空保留原值。'
            : '密钥保存在本机浏览器，与学习数据库和导出快照隔离。服务地址变更时会清除旧密钥。'}
        </p>
      </div>
      <fieldset className="settings-fieldset" disabled={Boolean(busy)}>
        <legend className="settings-label">新密钥保存方式</legend>
        <div className="settings-segmented" role="group" aria-label="密钥保存方式" style={{ width: '100%' }}>
          <button type="button" aria-pressed={persist === 'local'} onClick={() => setPersist('local')}>本机持久化（localStorage）</button>
          <button type="button" aria-pressed={persist === 'session'} onClick={() => setPersist('session')}>仅当前标签页会话（sessionStorage）</button>
        </div>
        <p className="settings-hint">重新填写密钥时可选择保存方式。</p>
      </fieldset>
      <div className="settings-actions">
        <button type="button" className="btn btn-subtle" disabled={!canSave || Boolean(busy)} onClick={() => void saveModel(false)}>
          {busy === 'save' ? <Spinner size={15} /> : <Save size={15} aria-hidden />} 只保存
        </button>
        <button type="button" className="btn btn-primary" disabled={!canTest || Boolean(busy)} onClick={() => void saveModel(true)}>
          {busy === 'test' ? <Spinner size={15} /> : <Sparkles size={15} aria-hidden />} 保存并测试
        </button>
        {activeModel.hasApiKey ? (
          <button type="button" className="btn btn-ghost danger" disabled={Boolean(busy)} onClick={() => setClearKeyOpen(true)}>
            <Trash2 size={15} aria-hidden /> 清除密钥
          </button>
        ) : null}
      </div>
      {testResult ? (
        <div className="settings-test-result" role="status" data-result={testResult.ok ? 'ok' : 'bad'}>
          <strong>{testResult.ok ? '连接成功' : '连接失败'}</strong>
          <span>{testResult.message}</span>
          {testResult.ok ? <small>{testResult.latencyMs} ms · {testResult.model}</small> : null}
        </div>
      ) : sameEndpoint && !apiKey && model.trim() === activeModel.model && activeModel.lastTestAt ? (
        <div className="settings-test-result" data-result={activeModel.lastTestOk ? 'ok' : 'bad'}>
          <strong>{activeModel.lastTestOk ? '上次连接成功' : '上次连接失败'}</strong>
          <span>{activeModel.lastTestMessage}</span>
          <small>{formatDateTimeCN(activeModel.lastTestAt)}</small>
        </div>
      ) : null}
      <DeepSeekGuide open={deepSeekGuideOpen} onClose={() => setDeepSeekGuideOpen(false)}
        onConfigure={() => {
          selectProvider(PROVIDERS[0]);
          requestAnimationFrame(() => keyInput.current?.focus());
        }}
      />
      <Modal open={clearKeyOpen} title="清除已保存的 API Key？"
        subtitle="清除密钥后，需要认证的模型请求将无法继续。"
        onClose={() => { if (!busy) setClearKeyOpen(false); }}
        footer={<>
          <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => setClearKeyOpen(false)}>取消</button>
          <button type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={() => void clearKey()}>
            {busy === 'clear' ? <Spinner size={14} /> : <KeyRound size={14} />} 清除密钥
          </button>
        </>}
      >
        <p className="settings-hint">阅读、手写卡片与自评仍然可用。</p>
      </Modal>
    </>
  );
}
