import { lazy, Suspense, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ExternalLink,
  FileText,
  KeyRound,
  LayoutGrid,
  LockKeyhole,
  Moon,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Sun,
} from 'lucide-react';

import { BrandMark } from '@/components/BrandMark';
import { DeepSeekGuide } from '@/components/DeepSeekGuide';
import { Spinner } from '@/components/ui';
import { CUSTOM_MATERIAL_LIMIT as CUSTOM_LIMIT } from '@/domain/study-catalog';
import { cleanStudyText } from '@/domain/text-cleaner';
import type { GuidedRun, GuidedSource } from '@/domain/types';
import { normalizeError, type NormalizedError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { readTextFile } from '@/services/files';
import { useApp } from '@/store';

import '@/styles/guided-study.css';

const StudyPackModal = lazy(() => import('@/components/StudyPackModal').then((m) => ({ default: m.StudyPackModal })));

type Step = 'loading' | 'connect' | 'topic' | 'sources' | 'generate' | 'ready';

const TOPIC_LIMIT = 80;
const CUSTOM_MIN = 40;
const KEY_LIMIT = 256;
const TOPUP_URL = 'https://platform.deepseek.com/top_up';

const CUSTOM_TEMPLATES = [
  {
    label: '英语高频词组',
    text: `# 英语高频词组

- **be interested in：** 对……感兴趣；后接名词、代词或动名词，常用于说明兴趣爱好。
- **be responsible for：** 对……负责；后接名词或动名词，说明职责或结果的承担者。
- **take part in：** 参加、参与；后接活动或事件，强调实际加入其中。
- **look forward to：** 期待……；其中 to 是介词，后接名词或动名词。
- **pay attention to：** 注意、留心；后接名词或动名词，常用于提醒关注细节。
- **make a difference：** 产生影响、起作用；可用来描述行动带来的变化。
- **deal with：** 处理、应对；宾语可以是问题、任务或人际关系。
- **be used to：** 习惯于……；to 是介词，后接名词或动名词。`,
  },
  {
    label: '计算机网络考点',
    text: `# 计算机网络考点

- **IP 地址：** 在网络层标识主机或网络接口，用于数据包寻址与路由转发。
- **MAC 地址：** 在数据链路层标识网络接口，通常用于同一局域网内的帧交付。
- **DNS：** 域名系统把域名解析为 IP 地址，便于用户使用可读名称访问主机。
- **TCP：** 面向连接的传输层协议，通过确认、重传和序号提供可靠、有序的字节流。
- **UDP：** 无连接的传输层协议，开销较小，不保证交付、顺序或重传。
- **HTTP：** 应用层请求与响应协议，定义客户端和服务器交换资源的消息格式。
- **路由器：** 根据网络层地址转发分组，在不同网络之间选择下一跳路径。
- **交换机：** 根据 MAC 地址转发数据帧，连接局域网中的设备。`,
  },
  {
    label: '经济学基础概念',
    text: `# 经济学基础概念

- **机会成本：** 选择一项方案时，放弃的其他最佳方案所能带来的价值。
- **边际成本：** 额外生产一单位产品所增加的总成本，决策时关注增量变化。
- **供给：** 在其他条件不变时，生产者在不同价格下愿意并能够出售的数量。
- **需求：** 在其他条件不变时，消费者在不同价格下愿意并能够购买的数量。
- **均衡价格：** 使市场供给量与需求量相等的价格；均衡数量是相应成交数量。
- **通货膨胀：** 一般价格水平持续上升，货币的平均购买力随之下降。
- **比较优势：** 一方以更低机会成本生产某种产品，即使绝对效率不占优也可获益。
- **公共物品：** 具有非排他性和非竞争性，难以阻止未付费者使用且多人可同时受益。`,
  },
] as const;

const PRESET_TOPICS = [
  { label: '物理 · 光的反射', query: '光的反射' },
  { label: '数学 · 一元一次方程', query: '一元一次方程' },
  { label: 'Python · 控制流', query: 'Python 控制流' },
  { label: '网络 · HTTP 请求与响应', query: 'HTTP 请求与响应' },
  { label: '化学 · 氧化还原', query: '氧化还原反应' },
] as const;

function normalizeTopic(value: string, customMode: boolean) {
  if (customMode) return value.trim();
  return value.replace(/[\n\r\t]+/g, ' ').trim();
}

export function OnboardingScreen() {
  const navigate = useApp((state) => state.navigate);
  const theme = useApp((state) => state.theme);
  const setTheme = useApp((state) => state.setTheme);
  const setDemoModeStore = useApp((state) => state.setDemoMode);
  const markOnboarded = useApp((state) => state.markOnboarded);
  const refreshAll = useApp((state) => state.refreshAll);

  const [step, setStep] = useState<Step>('loading');
  const [reload, setReload] = useState(0);
  const [keyValue, setKeyValue] = useState('');
  const [connected, setConnected] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [connectTarget, setConnectTarget] = useState<'topic' | 'sources'>('topic');
  const [customMode, setCustomMode] = useState(false);
  const [topic, setTopic] = useState('');
  const [customText, setCustomText] = useState('');
  const [sources, setSources] = useState<GuidedSource[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [run, setRun] = useState<GuidedRun | null>(null);
  const [resuming, setResuming] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<NormalizedError | null>(null);
  const [retryGeneration, setRetryGeneration] = useState(false);
  const [studyPackOpen, setStudyPackOpen] = useState(false);

  const request = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const connectButton = useRef<HTMLButtonElement>(null);
  const customFileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void appService.guidedStatus().then(
      (status) => {
        if (!active) return;
        setConnected(status.modelConfigured);
        setDemoMode(status.demoMode);
        if (status.run) {
          setRun(status.run);
          setResuming(true);
          setStep('ready');
        } else {
          setStep(status.modelConfigured || status.demoMode ? 'topic' : 'connect');
        }
      },
      (reason) => {
        if (active) setError(normalizeError(reason));
      },
    );
    return () => {
      active = false;
    };
  }, [reload]);

  useEffect(() => {
    title.current?.focus();
  }, [step]);

  async function enterWorkbench() {
    await markOnboarded();
    await refreshAll();
    navigate({ name: 'today' });
  }

  async function startDemoExperience() {
    if (request.current) return;
    setError(null);
    await setDemoModeStore(true);
    setDemoMode(true);
    setStep(connectTarget);
  }

  async function resetExistingLesson() {
    if (request.current) return;
    request.current = true;
    setBusy(true);
    setError(null);
    try {
      const status = await appService.guidedReset();
      setRun(null);
      setResuming(false);
      setSources([]);
      setSelected([]);
      setRetryGeneration(false);
      setConnected(status.modelConfigured);
      setDemoMode(status.demoMode);
      setStep(status.modelConfigured || status.demoMode ? 'topic' : 'connect');
    } catch (reason) {
      setError(normalizeError(reason));
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = keyValue.trim();
    if (request.current || !key) return;
    request.current = true;
    setBusy(true);
    setError(null);
    try {
      await appService.guidedConnectDeepSeek(key);
      setKeyValue('');
      setConnected(true);
      setDemoMode(false);
      await refreshAll();
      setStep(connectTarget);
    } catch (reason) {
      const failure = normalizeError(reason);
      setError({
        ...failure,
        message: key ? failure.message.replaceAll(key, '[密钥已隐藏]') : failure.message,
      });
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  async function lookupTopic(rawInput: string, isCustom: boolean) {
    const value = normalizeTopic(rawInput, isCustom);
    if (request.current || !value) return;
    if (isCustom && [...value].length < CUSTOM_MIN) {
      setError({
        code: 'custom_too_short',
        message: `请至少粘贴 ${CUSTOM_MIN} 个字的学习笔记或原文片段，以便提炼课程。`,
      });
      return;
    }
    if (isCustom && [...value].length > CUSTOM_LIMIT) {
      setError({
        code: 'custom_too_long',
        message: `自定义资料不能超过 ${CUSTOM_LIMIT} 个字，请先精简再提交。`,
      });
      return;
    }
    const payload = isCustom ? `自定义：\n${value}` : value;
    request.current = true;
    setBusy(true);
    setError(null);
    setRetryGeneration(false);
    try {
      const found = await appService.guidedFindSources(payload);
      if (!found.length) {
        setError({
          code: 'guided_no_sources',
          message:
            '暂未找到能核对的资料。你可以点上方专题标签，或切换到「自定义资料」直接粘贴笔记生成课程。',
        });
        return;
      }
      setTopic(payload);
      setSources(found);
      setSelected(found.map((source) => source.id));
      setStep('sources');
    } catch (reason) {
      setError(normalizeError(reason));
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  async function findSources(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await lookupTopic(customMode ? customText : topic, customMode);
  }

  async function handleCustomFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    setError(null);
    try {
      const text = await readTextFile(file, 512 * 1024);
      setCustomText(Array.from(text).slice(0, CUSTOM_LIMIT).join(''));
    } catch (reason) {
      setError(normalizeError(reason));
    } finally {
      input.value = '';
    }
  }

  async function generate() {
    if (request.current || !selected.length) return;
    if (!connected && !demoMode) {
      setError(null);
      setConnectTarget('sources');
      setStep('connect');
      return;
    }
    request.current = true;
    setError(null);
    setStep('generate');
    try {
      const generated = await appService.guidedGenerateLesson({
        topic,
        sources,
        sourceIds: selected,
        consent: { ack: true },
      });
      setRun(generated);
      setResuming(false);
      await markOnboarded();
      await refreshAll();
      setStep('ready');
    } catch (reason) {
      setError(normalizeError(reason));
      setRetryGeneration(true);
      setStep('sources');
    } finally {
      request.current = false;
    }
  }

  const canGenerate = connected || demoMode;
  const stageIndex =
    step === 'connect' ? 0 : step === 'topic' ? 1 : step === 'sources' ? 2 : 3;
  const progressPercent =
    step === 'loading' ? 12 : step === 'ready' ? 100 : ((stageIndex + 1) / 4) * 100;

  return (
    <main className="guided-flow guided-wizard">
      <div className="guided-topbar">
        <div className="guided-brand">
          <BrandMark size={24} />
          <span>折页</span>
          <span className="guided-brand-wordmark">FOLD</span>
        </div>
        <div className="guided-progress-track" aria-hidden="true">
          <div className="guided-progress-fill" style={{ width: `${progressPercent}%` }} />
        </div>
        <div className="guided-util-actions">
          <button
            type="button"
            className="guided-util-btn"
            aria-label={theme === 'ink' ? '切换为纸色主题' : '切换为墨色主题'}
            onClick={() => void setTheme(theme === 'ink' ? 'paper' : 'ink')}
          >
            {theme === 'ink' ? (
              <Sun size={13} aria-hidden="true" />
            ) : (
              <Moon size={13} aria-hidden="true" />
            )}
            {theme === 'ink' ? '纸色' : '墨色'}
          </button>
          <button
            type="button"
            className="guided-util-btn"
            onClick={() => void enterWorkbench()}
          >
            <LayoutGrid size={13} aria-hidden="true" /> 跳过，先进入工作台
          </button>
        </div>
      </div>

      <div className="guided-layout">
        {step !== 'loading' && step !== 'ready' ? (
          <ol className="guided-steps" aria-label="课程准备进度">
            {['连接', '主题', '资料', '生成'].map((label, index) => (
              <li
                key={label}
                aria-current={stageIndex === index ? 'step' : undefined}
                className={stageIndex > index ? 'is-past' : undefined}
              >
                <span className="guided-step-marker" aria-hidden="true">
                  {stageIndex > index ? <Check size={11} /> : index + 1}
                </span>
                {label}
              </li>
            ))}
          </ol>
        ) : null}

        <section className="guided-step" aria-labelledby="guided-wizard-title">
          {step === 'loading' ? (
            <>
              <h1 id="guided-wizard-title" ref={title} tabIndex={-1}>
                打开学习
              </h1>
              {error ? (
                <>
                  <p className="guided-error" role="alert">
                    {error.message}
                  </p>
                  <div className="guided-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        setError(null);
                        setReload((value) => value + 1);
                      }}
                    >
                      重新读取
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => void enterWorkbench()}
                    >
                      进入完整工作台
                    </button>
                  </div>
                </>
              ) : (
                <p className="guided-status" role="status">
                  <Spinner /> 正在读取浏览器学习库
                </p>
              )}
            </>
          ) : step === 'connect' ? (
            <form
              className="guided-form"
              onSubmit={(event) => void connect(event)}
              aria-busy={busy}
            >
              <h1 id="guided-wizard-title" ref={title} tabIndex={-1}>
                连接 AI
              </h1>
              <div className="beginner-value-strip" aria-label="三步开始学习">
                <span>1. 选主题或上传笔记</span>
                <span>2. 自动拆卡与阅读</span>
                <span>3. 先回忆再看答案，SM-2 自动排期</span>
              </div>
              <div className="guided-provider">
                <span className="guided-provider-icon">
                  <KeyRound size={17} aria-hidden="true" />
                </span>
                <div>
                  <strong>DeepSeek</strong>
                  <span>https://api.deepseek.com · deepseek-chat</span>
                </div>
              </div>

              <label className="guided-field" htmlFor="guided-api-key">
                DeepSeek API Key
                <input
                  id="guided-api-key"
                  ref={keyInput}
                  className="input"
                  type="password"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={KEY_LIMIT}
                  value={keyValue}
                  disabled={busy}
                  onChange={(event) => setKeyValue(event.target.value)}
                  placeholder="粘贴 API Key"
                  aria-describedby="guided-key-note"
                />
              </label>

              <p className="guided-muted guided-note" id="guided-key-note">
                <LockKeyhole size={14} aria-hidden="true" />
                仅发送最小连通测试请求，不发送学习资料。密钥仅保存在当前浏览器独立凭据存储中，不进入任何导出快照；也可以先零外发体验演示模式。
              </p>

              {error ? (
                <p className="guided-error" role="alert">
                  {error.message}
                </p>
              ) : null}
              {error?.code === 'model_balance' ? <BalanceHelp /> : null}

              <div className="guided-actions">
                <button
                  ref={connectButton}
                  className="btn btn-primary"
                  type="submit"
                  disabled={busy || !keyValue.trim()}
                >
                  {busy ? <Spinner /> : <ArrowRight size={15} aria-hidden="true" />}
                  连接并测试
                </button>
                <button
                  className="btn btn-subtle"
                  type="button"
                  disabled={busy}
                  onClick={() => void startDemoExperience()}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  使用演示模式体验（免 API Key）
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => setGuideOpen(true)}
                  disabled={busy}
                >
                  <KeyRound size={15} aria-hidden="true" />
                  获取 DeepSeek API Key
                </button>
                <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => setStudyPackOpen(true)}>
                  浏览精选学习包（免配置）
                </button>
                {connected ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setKeyValue('');
                      setStep(connectTarget);
                    }}
                  >
                    {connectTarget === 'sources' ? '返回确认资料' : '使用已连接的模型'}
                  </button>
                ) : (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setStep('topic');
                    }}
                  >
                    先选科目与资料
                  </button>
                )}
              </div>
            </form>
          ) : step === 'topic' ? (
            <form
              className="guided-form"
              onSubmit={(event) => void findSources(event)}
              aria-busy={busy}
            >
              <h1 id="guided-wizard-title" ref={title} tabIndex={-1}>
                你想学什么？
              </h1>

              {demoMode && !connected ? (
                <div className="guided-overview-card">
                  当前处于演示模式：选定主题或粘贴资料后将在浏览器内零外发模拟生成课程，生成的资料与卡片同样写入统一学习库。
                </div>
              ) : null}

              <div className="guided-topic-chips" role="group" aria-label="快捷选择科目或自定义资料">
                {PRESET_TOPICS.map((item) => {
                  const active = !customMode && topic.trim() === item.query;
                  return (
                    <button
                      key={item.query}
                      type="button"
                      className={`guided-topic-chip${active ? ' active' : ''}`}
                      disabled={busy}
                      onClick={() => {
                        setCustomMode(false);
                        setError(null);
                        setTopic(item.query);
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className={`guided-topic-chip${customMode ? ' active' : ''}`}
                  disabled={busy}
                  onClick={() => {
                    setCustomMode((current) => !current);
                    setError(null);
                  }}
                >
                  <FileText size={12} aria-hidden="true" /> 自定义资料
                </button>
              </div>

              {customMode ? (
                <>
                  <div className="guided-upload-row">
                    <input
                      ref={customFileInput}
                      type="file"
                      accept=".txt,.md,.markdown,text/plain,text/markdown"
                      hidden
                      onChange={(event) => void handleCustomFileChange(event)}
                    />
                    <button
                      className="btn btn-subtle"
                      type="button"
                      disabled={busy}
                      onClick={() => customFileInput.current?.click()}
                    >
                      上传 .txt / .md 文件
                    </button>
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={!customText.trim() || busy}
                      onClick={() => {
                        const cleaned = cleanStudyText(customText).cleaned;
                        setCustomText(Array.from(cleaned).slice(0, CUSTOM_LIMIT).join(''));
                      }}
                    >
                      智能整理排版
                    </button>
                  </div>
                  <div className="guided-templates" role="group" aria-label="选择入门笔记模板">
                    {CUSTOM_TEMPLATES.map((template) => (
                      <button
                        key={template.label}
                        className="guided-template-chip"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setCustomText(Array.from(template.text).slice(0, CUSTOM_LIMIT).join(''));
                          setError(null);
                        }}
                      >
                        {template.label}
                      </button>
                    ))}
                  </div>
                  <label className="guided-field" htmlFor="guided-custom-material">
                    粘贴你想学的笔记或课文片段（至少 {CUSTOM_MIN} 字）
                    <textarea
                      id="guided-custom-material"
                      className="textarea"
                      rows={5}
                      disabled={busy}
                      maxLength={CUSTOM_LIMIT}
                      value={customText}
                      onChange={(event) => setCustomText(Array.from(event.target.value).slice(0, CUSTOM_LIMIT).join(''))}
                      placeholder="粘贴一段 Markdown 笔记、讲义或课文，折页会严格依据这段原文提炼 3 个离线回忆卡片…"
                    />
                    <span className="guided-muted">
                      {Array.from(customText.trim()).length} / {CUSTOM_LIMIT} 字
                    </span>
                  </label>
                </>
              ) : (
                <>
                  <label className="guided-field" htmlFor="guided-topic">
                    想学的内容
                    <input
                      id="guided-topic"
                      className="input"
                      type="text"
                      maxLength={TOPIC_LIMIT}
                      disabled={busy}
                      value={topic}
                      aria-describedby="guided-topic-hint"
                      onChange={(event) => setTopic(event.target.value)}
                      placeholder="输入科目或关键词，或直接点上方专题标签"
                    />
                  </label>
                  <span id="guided-topic-hint" className="guided-muted">
                    支持关键词匹配，例如「反射」「方程」「循环」「HTTP」「氧化」。
                  </span>
                </>
              )}

              {error ? (
                <p className="guided-error" role="alert">
                  {error.message}
                </p>
              ) : null}

              <div className="guided-actions">
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={busy || !(customMode ? customText.trim() : topic.trim())}
                >
                  {busy ? <Spinner /> : <Search size={15} aria-hidden="true" />}
                  {customMode ? '预览自定义资料' : '查找资料'}
                </button>
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setConnectTarget('topic');
                    setStep('connect');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" /> {connected ? '更换连接' : '连接 AI'}
                </button>
              </div>
            </form>
          ) : step === 'sources' ? (
            <div className="guided-form">
              <h1 id="guided-wizard-title" ref={title} tabIndex={-1}>
                确认资料与发送范围
              </h1>
              <div className="guided-topic-summary">
                <span>{customMode ? '自定义资料' : '学习主题'}</span>
                <strong>{sources[0]?.title ?? topic}</strong>
              </div>
              <fieldset className="guided-sources">
                <legend>选用资料</legend>
                {sources.map((source) => (
                  <div className="guided-source" key={source.id}>
                    <label className="guided-source-select">
                      <input
                        type="checkbox"
                        checked={selected.includes(source.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelected((current) =>
                            checked
                              ? [...current, source.id]
                              : current.filter((id) => id !== source.id),
                          );
                        }}
                        aria-label={source.title}
                      />
                      <span>
                        <strong>{source.title}</strong>
                        <small>
                          {source.publisher} · {source.license}
                        </small>
                        {source.scope ? <small>{source.scope}</small> : null}
                      </span>
                    </label>
                    <details className="guided-details">
                      <summary>预览资料</summary>
                      {source.url ? <p className="guided-source-url">{source.url}</p> : null}
                      <p className="guided-muted">
                        {source.id === 'custom-user-source'
                          ? '你粘贴的本地资料原文，生成时会逐句核对引用。'
                          : '折页整理的资料笔记，并非原站引文。'}
                      </p>
                      <pre>{source.text}</pre>
                    </details>
                  </div>
                ))}
              </fieldset>
              <p className="guided-muted guided-note">
                <LockKeyhole size={14} aria-hidden="true" />
                {demoMode && !connected
                  ? '浏览器演示模式：仅在浏览器内依据勾选资料离线模拟生成 3 张学习卡片，不会向外部发送任何数据。'
                  : '仅将上方主题和勾选的资料发送至你配置的模型端点，可能产生 API 用量。生成后保存在浏览器本地学习库。'}
              </p>
              {error ? (
                <p className="guided-error" role="alert">
                  {error.message}
                </p>
              ) : null}
              {error?.code === 'model_balance' ? <BalanceHelp /> : null}
              <div className="guided-actions">
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={!selected.length}
                  onClick={() => void generate()}
                >
                  <ArrowRight size={15} aria-hidden="true" />
                  {!canGenerate
                    ? '去连接 AI 并生成'
                    : retryGeneration
                      ? '同意并重新生成'
                      : '同意并生成首节'}
                </button>
                {!canGenerate ? (
                  <button
                    className="btn btn-subtle"
                    type="button"
                    disabled={!selected.length}
                    onClick={async () => {
                      await setDemoModeStore(true);
                      setDemoMode(true);
                    }}
                  >
                    <Sparkles size={14} aria-hidden="true" /> 改用演示模式生成
                  </button>
                ) : null}
                {error?.code === 'model_auth_failed' ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    onClick={() => {
                      setError(null);
                      setConnectTarget('sources');
                      setStep('connect');
                    }}
                  >
                    <KeyRound size={14} aria-hidden="true" /> 更换连接
                  </button>
                ) : null}
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep('topic');
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" /> 返回修改主题
                </button>
              </div>
            </div>
          ) : step === 'generate' ? (
            <div className="guided-form" aria-busy="true">
              <h1 id="guided-wizard-title" ref={title} tabIndex={-1}>
                正在生成首节
              </h1>
              <p className="guided-status" role="status">
                <Spinner /> 正在根据选中的资料整理讲解与回忆卡片…
              </p>
              <div className="guided-actions">
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => appService.abortRequest('guided')}
                >
                  <Square size={12} aria-hidden="true" /> 取消生成
                </button>
              </div>
            </div>
          ) : (
            <div className="guided-form">
              <h1 id="guided-wizard-title" ref={title} tabIndex={-1}>
                {resuming ? '继续学习' : '首节已准备好'}
              </h1>
              <p className="guided-ready-title">
                <BookOpen size={19} aria-hidden="true" />
                {run?.lesson.title}
              </p>
              {run?.lesson.overview ? (
                <div className="guided-overview-card">{run.lesson.overview}</div>
              ) : null}
              <p className="guided-muted">
                已写入浏览器统一学习库（书架、卡片与复习队列已同步），可随时离线学习。
              </p>
              {error ? (
                <p className="guided-error" role="alert">
                  {error.message}
                </p>
              ) : null}
              <div className="guided-actions">
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={busy}
                  onClick={() => navigate({ name: 'study' }, { replace: true })}
                >
                  {resuming ? '继续学习' : '开始学习'} <ArrowRight size={15} aria-hidden="true" />
                </button>
                {resuming ? (
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => void resetExistingLesson()}
                  >
                    {busy ? <Spinner /> : <RotateCcw size={14} aria-hidden="true" />} 学习新主题
                  </button>
                ) : null}
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={busy}
                  onClick={() => void enterWorkbench()}
                >
                  进入完整工作台
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      <DeepSeekGuide
        open={guideOpen}
        mode="guided"
        onClose={() => setGuideOpen(false)}
        onConfigure={() => {
          window.requestAnimationFrame(() =>
            (keyInput.current ?? connectButton.current)?.focus(),
          );
        }}
      />
      {studyPackOpen ? (
        <Suspense fallback={null}>
          <StudyPackModal
            open={studyPackOpen}
            onClose={() => setStudyPackOpen(false)}
            onImported={async (_result, nextAction) => {
              await markOnboarded();
              await refreshAll();
              setStudyPackOpen(false);
              navigate(nextAction === 'practice' ? { name: 'practice', scope: { kind: 'all' } } : { name: 'cards' });
            }}
          />
        </Suspense>
      ) : null}
    </main>
  );
}

function BalanceHelp() {
  const [error, setError] = useState('');

  function openTopup() {
    setError('');
    try {
      window.open(TOPUP_URL, '_blank', 'noopener,noreferrer');
    } catch {
      setError('浏览器拦截了新标签页打开，请手动访问 DeepSeek 开放平台充值页面。');
    }
  }

  return (
    <div className="guided-balance">
      <button type="button" className="btn btn-subtle btn-sm" onClick={openTopup}>
        <ExternalLink size={14} aria-hidden="true" /> 前往 DeepSeek 开放平台充值
      </button>
      {error ? (
        <p className="guided-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
