import { useEffect, useRef, useState, type FormEvent } from 'react';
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
import type { GuidedRun, GuidedSource } from '@/domain/types';
import { normalizeError, type NormalizedError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

import '@/styles/guided-study.css';

type Step = 'loading' | 'connect' | 'topic' | 'sources' | 'generate' | 'ready';

const TOPIC_LIMIT = 80;
const CUSTOM_MIN = 40;
const KEY_LIMIT = 256;
const TOPUP_URL = 'https://platform.deepseek.com/top_up';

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

  const request = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const connectButton = useRef<HTMLButtonElement>(null);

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
                  使用演示模式体验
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
                <label className="guided-field" htmlFor="guided-custom-material">
                  粘贴你想学的笔记或课文片段（至少 {CUSTOM_MIN} 字）
                  <textarea
                    id="guided-custom-material"
                    className="textarea"
                    rows={5}
                    disabled={busy}
                    maxLength={CUSTOM_LIMIT}
                    value={customText}
                    onChange={(event) => setCustomText([...event.target.value].slice(0, CUSTOM_LIMIT).join(''))}
                    placeholder="粘贴一段 Markdown 笔记、讲义或课文，折页会严格依据这段原文提炼 3 个离线回忆卡片…"
                  />
                  <span className="guided-muted">
                    {[...customText.trim()].length} / {CUSTOM_LIMIT} 字
                  </span>
                </label>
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
