import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Settings2 } from 'lucide-react';

import { Modal } from '@/components/Modal';

const DOCS_URL = 'https://api-docs.deepseek.com/zh-cn/';
const KEYS_URL = 'https://platform.deepseek.com/api_keys';

export function DeepSeekGuide({
  open,
  onClose,
  onConfigure,
  mode = 'settings',
}: {
  open: boolean;
  onClose: () => void;
  onConfigure: () => void;
  mode?: 'settings' | 'guided';
}) {
  const guided = mode === 'guided';
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const nextHeading = useRef<HTMLHeadingElement>(null);

  function close() {
    setStep(0);
    setError('');
    onClose();
  }

  function go(next: number) {
    setStep(next);
    setError('');
    requestAnimationFrame(() => nextHeading.current?.focus());
  }

  const clientImage = guided
    ? {
        name: 'deepseek-fold-connect.webp',
        alt: '折页引导连接界面示例：连接 AI、API Key 输入框与连接并测试按钮',
        width: 740,
        height: 410,
      }
    : {
        name: 'deepseek-fold-settings.webp',
        alt: '折页模型设置界面示例：模型分类、DeepSeek 预设、API Key 输入框与保存并测试按钮',
        width: 1075,
        height: 690,
      };

  function openPage(page: 'docs' | 'keys') {
    setError('');
    try {
      window.open(page === 'docs' ? DOCS_URL : KEYS_URL, '_blank', 'noopener,noreferrer');
    } catch {
      setError('浏览器拦截了新标签页打开，请手动访问 DeepSeek 开放平台。');
    }
  }

  return (
    <Modal
      open={open}
      title="获取 DeepSeek API Key"
      subtitle={`第 ${step + 1} 步，共 3 步`}
      onClose={close}
      footer={
        <div className="guide-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => (step ? go(step - 1) : close())}
          >
            {step ? (
              <>
                <ArrowLeft size={14} aria-hidden="true" /> 上一步
              </>
            ) : guided ? (
              '返回连接'
            ) : (
              '暂不配置'
            )}
          </button>
          {step < 2 ? (
            <button
              type="button"
              className="btn btn-primary"
              autoFocus
              onClick={() => go(step + 1)}
            >
              下一步 <ArrowRight size={14} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              autoFocus
              onClick={() => {
                close();
                onConfigure();
              }}
            >
              <Settings2 size={14} aria-hidden="true" /> {guided ? '返回连接 AI' : '前往模型设置'}
            </button>
          )}
        </div>
      }
    >
      <div className="guide-step">
        <div className="guide-step-dots" role="tablist" aria-label="步骤导航">
          {[0, 1, 2].map((index) => (
            <button
              key={index}
              type="button"
              role="tab"
              className={`guide-step-dot${index === step ? ' active' : index < step ? ' done' : ''}`}
              aria-label={`第 ${index + 1} 步`}
              aria-selected={index === step}
              onClick={() => go(index)}
            />
          ))}
        </div>
        <h3 tabIndex={-1} ref={nextHeading}>
          {['打开 DeepSeek 官方入口', '登录并创建密钥', '在折页配置并测试'][step]}
        </h3>
        {step === 0 ? (
          <>
            <p>
              在浏览器打开 DeepSeek 开放平台。用自己的账号登录；没有账号，按网页提示注册。开放平台和
              DeepSeek 聊天网页不是同一个入口。
            </p>
            <button type="button" className="btn btn-subtle" onClick={() => openPage('keys')}>
              <ExternalLink size={14} aria-hidden="true" /> 打开官方 API Keys 页面
            </button>
            <figure>
              <img
                src="/guides/deepseek-official.webp"
                alt="DeepSeek 中文官方文档实拍：首次调用 API 表格中的 API Key 申请入口"
                width="912"
                height="482"
              />
              <figcaption>DeepSeek 中文官方文档中的同一入口</figcaption>
            </figure>
            <button type="button" className="btn btn-ghost" onClick={() => openPage('docs')}>
              <ExternalLink size={14} aria-hidden="true" /> 打开官方文档
            </button>
          </>
        ) : step === 1 ? (
          <>
            <p>
              登录后回到 API Keys 页面，创建一个新的 API Key。名称可填写「折页」。页面显示密钥后，立即复制完整内容，只粘贴到折页的密钥框。
            </p>
            <p className="field-hint">
              登录后没看到密钥页面，重新点下方按钮。找不到刚创建的密钥，可撤销它再创建一个。不要截图或分享密钥。
            </p>
            <button type="button" className="btn btn-subtle" onClick={() => openPage('keys')}>
              <ExternalLink size={14} aria-hidden="true" /> 打开官方 API Keys 页面
            </button>
          </>
        ) : (
          <>
            <p>
              {guided
                ? '回到折页的「连接 AI」，粘贴刚复制的密钥，再点「连接并测试」。'
                : '在折页的「模型连接」选择 DeepSeek，粘贴 Key，再点「保存并测试」。测试会发起一次最小连通性请求，不发送学习材料。'}
            </p>
            <figure>
              <img
                src={`/guides/${clientImage.name}`}
                alt={clientImage.alt}
                width={clientImage.width}
                height={clientImage.height}
              />
              <figcaption>折页配置参考示意 · 未填入任何密钥</figcaption>
            </figure>
            <p className="field-hint">
              API Key 仅保存在当前浏览器独立凭据存储中（支持切换为仅本次会话），与学习数据库物理隔离，不会进入
              JSON/TSV 导出快照；在公共电脑上请使用完后点击「清除密钥」。
            </p>
          </>
        )}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
