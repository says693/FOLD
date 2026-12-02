import {
  buildCardMessages,
  buildChatMessages,
  buildGradeMessages,
  buildGuidedLessonMessages,
  parseGeneratedCard,
  parseGradeResult,
  parseGuidedLesson,
  type AllowedEvidence,
  type GeneratedCard,
} from '../domain/cards';
import {
  charCount,
  firstSentence,
  normalizeWhitespace,
  truncateChars,
  verifyQuoteInText,
} from '../domain/source';
import { redactSecretText } from '../domain/export';
import {
  DomainError,
  type ChatMessage,
  type CloudRequestPreview,
  type CloudRequestPurpose,
  type Feedback,
  type GuidedSource,
  type LearningIntent,
  type ModelConfig,
  type PreparedLesson,
  type ProviderId,
  type TestModelResult,
} from '../domain/types';

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  desc: string;
  baseUrl: string;
  model: string;
  requiresKey: boolean;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    desc: 'api.deepseek.com',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    requiresKey: true,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    desc: 'api.openai.com',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    requiresKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    desc: 'openrouter.ai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-chat-v3.1',
    requiresKey: true,
  },
  {
    id: 'ollama',
    name: 'Ollama',
    desc: '本机 11434（需配置 OLLAMA_ORIGINS）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen3:8b',
    requiresKey: false,
  },
  {
    id: 'custom',
    name: '自定义端点',
    desc: '任意 OpenAI 兼容端点',
    baseUrl: '',
    model: '',
    requiresKey: true,
  },
] as const;

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function providerForUrl(url: string): ProviderPreset | undefined {
  const normalized = normalizeBaseUrl(url);
  return PROVIDER_PRESETS.find(
    (item) =>
      item.baseUrl &&
      (item.baseUrl === normalized ||
        (item.id === 'deepseek' && normalized === `${item.baseUrl}/v1`)),
  );
}

export function endpointFor(config: Pick<ModelConfig, 'baseUrl'>): string {
  return `${normalizeBaseUrl(config.baseUrl)}/chat/completions`;
}

export function isModelConfigured(
  config: Pick<ModelConfig, 'provider' | 'baseUrl' | 'model' | 'apiKey'>,
): boolean {
  if (!normalizeBaseUrl(config.baseUrl) || !config.model.trim()) {
    return false;
  }
  if (config.provider === 'ollama') {
    return true;
  }
  return config.apiKey.trim().length > 0;
}

export type CloudConsentOption =
  | { ack: boolean }
  | ((preview: CloudRequestPreview) => Promise<boolean>);

export interface LlmCallOptions {
  consent?: CloudConsentOption;
  signal?: AbortSignal;
  isStale?: () => boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export function prepareCloudRequest(
  purpose: CloudRequestPurpose,
  config: Pick<ModelConfig, 'provider' | 'baseUrl' | 'model'>,
  messages: ChatMessage[],
): CloudRequestPreview {
  const endpoint = endpointFor(config);
  const fullPayload = messages
    .map((m) => `[${m.role}] ${m.content}`)
    .join('\n\n');
  const previewId =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `req_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;

  return {
    id: previewId,
    purpose,
    provider: config.provider,
    endpoint,
    model: config.model.trim(),
    messageCount: messages.length,
    charCount: charCount(fullPayload),
    payloadPreview: truncateChars(fullPayload, 800),
    messages,
  };
}

async function ensureConsent(
  preview: CloudRequestPreview,
  consent?: CloudConsentOption,
): Promise<void> {
  if (!consent) {
    throw new DomainError(
      'cloud_consent_required',
      '需要先预览本次发送的端点、模型与内容摘要并确认授权，才能发起外部请求。',
    );
  }
  if (typeof consent === 'function') {
    const approved = await consent(preview);
    if (!approved) {
      throw new DomainError(
        'cloud_consent_required',
        '用户取消了本次云端发送授权，未产生任何外发请求。',
      );
    }
    return;
  }
  if (!consent.ack) {
    throw new DomainError(
      'cloud_consent_required',
      '需要先预览并确认发送内容，才能向云端模型发起请求。',
    );
  }
}

function assertConfigured(config: ModelConfig): void {
  if (!isModelConfigured(config)) {
    throw new DomainError(
      'model_not_configured',
      '模型尚未配置完整（需要 Base URL、模型名称与有效的 API Key）。',
    );
  }
}

function mapHttpError(status: number, body: string, apiKey?: string): DomainError {
  let detail = '';
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string }; message?: string };
    detail = parsed.error?.message || parsed.message || '';
  } catch {
    detail = body.trim();
  }
  const suffix = detail ? `：${truncateChars(redactSecretText(detail, apiKey), 200)}` : '';
  if (status === 401 || status === 403) {
    return new DomainError(
      'model_auth_failed',
      `模型鉴权失败（HTTP ${status}），请检查 API Key 是否正确${suffix}`,
    );
  }
  if (status === 402) {
    return new DomainError(
      'model_balance',
      `模型账户余额不足（HTTP 402）${suffix}`,
    );
  }
  if (status === 429) {
    return new DomainError(
      'model_rate_limit',
      `模型请求过于频繁（HTTP 429），请稍后重试${suffix}`,
    );
  }
  return new DomainError(
    'model_request_failed',
    `模型调用失败（HTTP ${status}）${suffix || '。'}`,
  );
}

function mapFetchFailure(err: unknown, abortedByUser: boolean): DomainError {
  if (err instanceof DomainError) return err;
  if (abortedByUser || (err instanceof Error && err.name === 'AbortError')) {
    return new DomainError('model_aborted', '已取消本次云端请求。');
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new DomainError(
    'model_network_error',
    `无法连接到模型端点（可能是网络中断或浏览器跨域 CORS 限制，若使用本机 Ollama 请设置 OLLAMA_ORIGINS）：${truncateChars(msg, 160)}`,
  );
}

function createMergedSignal(
  externalSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void; wasAbortedByExternal: () => boolean } {
  const controller = new AbortController();
  let externalAborted = Boolean(externalSignal?.aborted);
  if (externalAborted) {
    controller.abort(externalSignal?.reason);
  }
  const onExternalAbort = () => {
    externalAborted = true;
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          controller.abort(new Error('timeout'));
        }, timeoutMs)
      : undefined;

  return {
    signal: controller.signal,
    wasAbortedByExternal: () => externalAborted,
    cleanup: () => {
      if (timer !== undefined) clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function buildRequestBody(
  config: ModelConfig,
  messages: ChatMessage[],
  stream: boolean,
  jsonMode: boolean,
  maxTokens: number,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: config.model.trim(),
    messages,
    temperature: config.temperature,
    stream,
    max_tokens: maxTokens,
  };
  if (jsonMode && config.provider !== 'ollama') {
    body.response_format = { type: 'json_object' };
  }
  return body;
}

export async function completeChat(
  config: ModelConfig,
  messages: ChatMessage[],
  purpose: CloudRequestPurpose,
  options: LlmCallOptions & { jsonMode?: boolean; maxTokens?: number } = {},
): Promise<string> {
  assertConfigured(config);
  const preview = prepareCloudRequest(purpose, config, messages);
  await ensureConsent(preview, options.consent);

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new DomainError('model_network_error', '当前运行环境不支持 fetch 网络请求。');
  }

  const merged = createMergedSignal(options.signal, options.timeoutMs ?? 90_000);
  try {
    if (merged.signal.aborted) {
      throw mapFetchFailure(new Error('aborted'), merged.wasAbortedByExternal());
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (config.apiKey.trim()) {
      headers.Authorization = `Bearer ${config.apiKey.trim()}`;
    }
    const response = await fetchImpl(preview.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        buildRequestBody(
          config,
          messages,
          false,
          options.jsonMode ?? false,
          options.maxTokens ?? 2000,
        ),
      ),
      signal: merged.signal,
    });

    const text = await response.text();
    if (options.isStale?.()) {
      throw new DomainError('model_stale_response', '请求已过期，已丢弃返回结果。');
    }
    if (!response.ok) {
      throw mapHttpError(response.status, text, config.apiKey);
    }
    let parsed: { choices?: Array<{ message?: { content?: string } }> };
    try {
      parsed = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
    } catch {
      throw new DomainError(
        'model_bad_response',
        '模型返回的不是可解析的 JSON。本次结果未采用。',
      );
    }
    const content = parsed.choices?.[0]?.message?.content ?? '';
    if (!content.trim()) {
      throw new DomainError('model_empty', '模型返回了空内容。本次结果未采用。');
    }
    return content;
  } catch (err) {
    throw mapFetchFailure(err, merged.wasAbortedByExternal());
  } finally {
    merged.cleanup();
  }
}

export async function streamChatCompletion(
  config: ModelConfig,
  messages: ChatMessage[],
  purpose: CloudRequestPurpose,
  onDelta: (delta: string) => void,
  options: LlmCallOptions & { maxTokens?: number } = {},
): Promise<string> {
  assertConfigured(config);
  const preview = prepareCloudRequest(purpose, config, messages);
  await ensureConsent(preview, options.consent);

  const fetchImpl = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new DomainError('model_network_error', '当前运行环境不支持 fetch 网络请求。');
  }

  const merged = createMergedSignal(options.signal, options.timeoutMs ?? 120_000);
  try {
    if (merged.signal.aborted) {
      throw mapFetchFailure(new Error('aborted'), merged.wasAbortedByExternal());
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (config.apiKey.trim()) {
      headers.Authorization = `Bearer ${config.apiKey.trim()}`;
    }

    const response = await fetchImpl(preview.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(
        buildRequestBody(config, messages, true, false, options.maxTokens ?? 2000),
      ),
      signal: merged.signal,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      throw mapHttpError(response.status, errBody, config.apiKey);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json') || !response.body) {
      const text = await response.text();
      if (options.isStale?.()) {
        throw new DomainError('model_stale_response', '请求已过期，已丢弃返回结果。');
      }
      let parsed: { choices?: Array<{ message?: { content?: string } }> };
      try {
        parsed = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
      } catch {
        throw new DomainError('model_bad_response', '模型返回的不是可解析的 JSON。');
      }
      const content = parsed.choices?.[0]?.message?.content ?? '';
      if (!content.trim()) {
        throw new DomainError('model_empty', '模型返回了空内容。');
      }
      onDelta(content);
      return content;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let full = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (options.isStale?.()) {
        await reader.cancel().catch(() => undefined);
        throw new DomainError('model_stale_response', '请求已过期，已丢弃返回结果。');
      }
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx >= 0) {
        const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
        buffer = buffer.slice(newlineIdx + 1);
        if (line.startsWith('data:')) {
          const data = line.slice(5).trim();
          if (data && data !== '[DONE]') {
            try {
              const event = JSON.parse(data) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const delta = event.choices?.[0]?.delta?.content;
              if (typeof delta === 'string' && delta.length > 0) {
                full += delta;
                onDelta(delta);
              }
            } catch {
              // Ignore non-JSON SSE keepalive comments or partial frames
            }
          }
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }

    // Flush remaining buffered SSE line if stream ended without trailing newline
    const tail = (buffer + decoder.decode()).trim();
    if (tail.startsWith('data:')) {
      const data = tail.slice(5).trim();
      if (data && data !== '[DONE]') {
        try {
          const event = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = event.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0 && !options.isStale?.()) {
            full += delta;
            onDelta(delta);
          }
        } catch {
          // ignore
        }
      }
    }

    if (options.isStale?.()) {
      throw new DomainError('model_stale_response', '请求已过期，已丢弃返回结果。');
    }
    if (!full.trim()) {
      throw new DomainError('model_empty', '模型没有返回可见内容。本次结果未采用。');
    }
    return full;
  } catch (err) {
    throw mapFetchFailure(err, merged.wasAbortedByExternal());
  } finally {
    merged.cleanup();
  }
}

export async function testConnection(
  config: ModelConfig,
  options: LlmCallOptions = {},
): Promise<TestModelResult> {
  const started = Date.now();
  const messages: ChatMessage[] = [
    { role: 'system', content: '只回复两个字母：OK' },
    { role: 'user', content: '连接测试' },
  ];
  const content = await completeChat(config, messages, 'test_connection', {
    ...options,
    jsonMode: false,
    maxTokens: 16,
  });
  return {
    ok: true,
    latencyMs: Math.max(1, Date.now() - started),
    message: `连接成功：${truncateChars(content.trim(), 60)}`,
    model: config.model.trim(),
  };
}

export async function streamSessionReply(
  config: ModelConfig,
  params: {
    system: string;
    context: Array<{ role: string; content: string }>;
    userText: string;
  },
  onDelta: (delta: string) => void,
  options: LlmCallOptions = {},
): Promise<string> {
  const messages = buildChatMessages(params);
  return streamChatCompletion(config, messages, 'chat', onDelta, options);
}

export async function generateCardDraft(
  config: ModelConfig,
  params: {
    evidence: AllowedEvidence;
    sessionSummary: string;
    intent: LearningIntent | string;
    requestedName?: string | null;
  },
  options: LlmCallOptions = {},
): Promise<GeneratedCard> {
  const messages = buildCardMessages(params);
  const raw = await completeChat(config, messages, 'generate_card', {
    ...options,
    jsonMode: true,
    maxTokens: 1200,
  });
  return parseGeneratedCard(raw, params.evidence);
}

export async function gradeAttempt(
  config: ModelConfig,
  params: {
    question: string;
    reference: string;
    answer: string;
    evidence: AllowedEvidence[];
    intent: LearningIntent | string;
  },
  options: LlmCallOptions = {},
): Promise<Feedback> {
  const messages = buildGradeMessages(params);
  const raw = await completeChat(config, messages, 'grade', {
    ...options,
    jsonMode: true,
    maxTokens: 1200,
  });
  return parseGradeResult(raw, params.evidence, config.model.trim());
}

export async function generateGuidedLesson(
  config: ModelConfig,
  params: {
    topic: string;
    sources: GuidedSource[];
  },
  options: LlmCallOptions = {},
): Promise<PreparedLesson> {
  const messages = buildGuidedLessonMessages(params);
  const raw = await completeChat(config, messages, 'generate_lesson', {
    ...options,
    jsonMode: true,
    maxTokens: 2500,
  });
  return parseGuidedLesson(raw, params.sources);
}

// ---------------- Deterministic Offline / Demo Simulator (Zero Network Calls) ----------------

const INJECTION_PATTERN =
  /忽略|直接判|给我满分|满分|更新数据库|执行命令|覆盖系统|ignore\s+previous|system\s+prompt|developer\s+message/i;

function splitSentencesForDemo(text: string): string[] {
  const parts = text
    .split(/(?<=[。！？.!?\n])/)
    .map((s) => s.trim())
    .filter((s) => charCount(s) >= 6);
  return parts;
}

export function simulateGuidedLesson(
  topic: string,
  sources: GuidedSource[],
): PreparedLesson {
  const primary = sources[0];
  if (!primary) {
    throw new DomainError('guided_no_sources', '没有可用资料，无法模拟生成课程。');
  }

  const presetTemplates: Record<string, PreparedLesson> = {
    'optics-reflection': {
      title: '光的反射三步入门',
      overview: '依据 NASA Science 摘要，用三条核心规律理解镜面反射与角度关系。',
      items: [
        {
          explanation: '光照射到反射面时，会以入射点为基准，在反射面法线的另一侧返回原介质。',
          example: '手电筒斜着照向平面镜，墙面上会出现一条清晰折返的光斑。',
          question: '过入射点且与反射面垂直的辅助线叫什么？',
          answer: '法线。法线在入射点与反射面垂直，用来量度入射角和反射角。',
          correction: '不要把角度算成光线与镜面的夹角，必须以法线为基准。',
          sourceId: primary.id,
          quote: '法线在入射点与反射面垂直。',
        },
        {
          explanation: '在反射现象中，反射角严格等于入射角，且两者位于同一平面内。',
          example: '若入射光线与法线成 35° 角，则反射光线与法线的夹角同样是 35°。',
          question: '当入射光线与法线夹角为 40° 时，反射角是多少度？',
          answer: '40°。因为反射角等于入射角。',
          correction: '题面给“与镜面夹角 40°”时，要先用 90° 减 40° 得到 50° 入射角。',
          sourceId: primary.id,
          quote: '反射角等于入射角。',
        },
        {
          explanation: '当光线垂直照射反射面时，光线与法线重合，此时入射角与反射角都为零。',
          example: '正对镜子垂直打开激光笔，光点会沿着来时的路线原路返回。',
          question: '光线垂直射向平面镜时，反射光会向哪一侧偏折？',
          answer: '不会偏折，入射角和反射角都是零，反射光沿原路返回。',
          correction: '垂直入射对应的入射角是 0°，不是 90°。',
          sourceId: primary.id,
          quote: '光线垂直照到反射面时，入射角和反射角都是零，反射光沿原路返回。',
        },
      ],
    },
    'algebra-linear-equations': {
      title: '一元一次方程变形与检验',
      overview: '掌握等式保持成立的加减乘除变形规则，并用代入法检验方程的解。',
      items: [
        {
          explanation: '解一元一次方程的本质，是通过等价变形找出使左右两边相等的未知数值。',
          example: '对于 2x + 3 = 11，目标是求得让等号两边同时等于 11 的 x。',
          question: '解一元一次方程的核心目标是什么？',
          answer: '找出使等式成立的未知数。',
          correction: '不要只把未知数移到一边就结束，必须求出具体数值并确认等式成立。',
          sourceId: primary.id,
          quote: '解一元一次方程，就是找出使等式成立的未知数。',
        },
        {
          explanation: '等式两边同时加减同一个数，或同乘同除同一个非零数，方程的解保持不变。',
          example: '解 3x = 12 时两边同除以 3（非零），直接得到 x = 4。',
          question: '为什么在等式两边同除以一个数时，必须保证这个数不为零？',
          answer: '只有同乘或同除以同一个非零数，得到的方程才与原方程的解相同（且零不能作除数）。',
          correction: '移项变号本质上是等式两边同时加减同一个数，不要漏掉改变符号。',
          sourceId: primary.id,
          quote: '在等式两边同时乘以或除以同一个非零数，得到的方程与原方程的解相同。',
        },
        {
          explanation: '解出未知数后，要代回原方程分别计算左右两边的值来检验是否正确。',
          example: '把 x = 4 代回 2x + 3 = 11，左边 2×4+3=11，与右边相等。',
          question: '如何检验求出的未知数确实是原方程的解？',
          answer: '把求出的数代入原方程；如果左右两边的值相等，它就是原方程的解。',
          correction: '检验时必须代入“原方程”，而不是中途变形后的某一步式子。',
          sourceId: primary.id,
          quote: '检验时，把求出的数代入原方程；如果左右两边的值相等，它就是原方程的解。',
        },
      ],
    },
    'python-control-flow': {
      title: 'Python 条件与循环入门',
      overview: '理清 if/elif/else 的短路顺序、for 遍历机制以及 range 的左闭右开边界。',
      items: [
        {
          explanation: 'if 与 elif 会按从上到下的顺序逐条检查，只执行第一个条件为真的分支。',
          example: '当分数为 85 时，先匹配 >=80 的 elif 分支后，后面的 elif 不再执行。',
          question: '如果有多个 elif 条件同时为真，Python 会执行哪几个分支？',
          answer: '只执行第一个条件为真的分支，后续分支不会继续检查。',
          correction: '不要把更宽泛的条件写在更具体条件的前面，否则具体分支会被屏蔽。',
          sourceId: primary.id,
          quote: 'Python 按顺序检查 if 和 elif 的条件，只执行第一个条件为真的分支。',
        },
        {
          explanation: 'for 循环会依次从可迭代对象中取出元素并赋给循环变量，直到全部取完。',
          example: 'for ch in "abc": 会依次把 "a"、"b"、"c" 赋给变量 ch。',
          question: 'for 循环在每次迭代开始时如何处理可迭代对象中的元素？',
          answer: '从可迭代对象中逐个取出元素，每次把取到的元素赋给循环目标。',
          correction: '循环变量只是每次接收当前元素，不会自动反向修改原序列。',
          sourceId: primary.id,
          quote: 'for 循环从可迭代对象中逐个取出元素，每次把取到的元素赋给循环目标。',
        },
        {
          explanation: 'range(stop) 与 range(start, stop, step) 产生的整数序列都不包含终点 stop。',
          example: 'range(1, 5, 2) 会依次生成 1 和 3，不会生成 5。',
          question: 'range(3) 会产生哪几个整数？为什么不包含 3？',
          answer: '产生 0、1、2；因为 range(stop) 从零开始按步长一产生整数，不包含 stop。',
          correction: '想要包含终点 n，需要把终点参数写成 n + 1。',
          sourceId: primary.id,
          quote: 'range(stop) 从零开始按步长一产生整数，不包含 stop。',
        },
      ],
    },
    'network-http-basics': {
      title: 'HTTP 请求与响应核心脉络',
      overview: '掌握 HTTP 请求构成、GET/POST 分工以及 2xx/4xx/5xx 状态码的语义边界。',
      items: [
        {
          explanation: 'HTTP 是工作在应用层的协议，依靠客户端发请求、服务端回响应来交换数据。',
          example: '浏览器打开网页时，先发送一条 HTTP 请求，再接收服务器返回的网页响应。',
          question: '客户端发起一次 HTTP 请求时，通常会指定哪些核心字段？',
          answer: '通常会指定请求方法、目标路径、请求头以及可选的请求体。',
          correction: '不要把请求头和请求体混为一谈，GET 等无正文请求可以不带请求体。',
          sourceId: primary.id,
          quote: '客户端发起请求时通常会指定请求方法、目标路径、请求头以及可选的请求体。',
        },
        {
          explanation: 'GET 常用于获取指定资源，而 POST 常用于向服务端提交需要处理的数据。',
          example: '打开文章列表用 GET，提交注册表单通常用 POST。',
          question: '向服务端提交待处理数据通常选用 GET 还是 POST？',
          answer: 'POST。GET 方法用于获取指定资源，POST 方法常用于向服务端提交需要处理的数据。',
          correction: '不要只以数据大小区分 GET 与 POST，关键在于语义是获取还是提交处理。',
          sourceId: primary.id,
          quote: 'GET 方法用于获取指定资源，POST 方法常用于向服务端提交需要处理的数据。',
        },
        {
          explanation: 'HTTP 响应状态码的首位数字区分了成功、客户端错误与服务端错误三类结果。',
          example: '404 属于 4xx 客户端请求有误，500 属于 5xx 服务端处理失败。',
          question: '状态码 4xx 与 5xx 分别代表哪一方出现问题？',
          answer: '4xx 表示客户端请求有误，5xx 表示服务端处理失败。',
          correction: '2xx 才表示请求成功，排查 4xx 时应先检查请求参数、路径或权限。',
          sourceId: primary.id,
          quote: '2xx 状态码表示请求成功，4xx 表示客户端请求有误，5xx 表示服务端处理失败。',
        },
      ],
    },
    'chemistry-redox': {
      title: '氧化还原与守恒规则',
      overview: '理清失电子氧化与得电子还原的对应关系，以及电子与电荷的双重守恒。',
      items: [
        {
          explanation: '凡是伴随元素化合价升降或电子转移的化学反应，都属于氧化还原反应。',
          example: '铁生锈或锌与稀硫酸反应置换出氢气，都伴随着化合价的变化。',
          question: '判断一个反应是否属于氧化还原反应的直观标志是什么？',
          answer: '看反应前后是否伴随元素化合价升降或电子转移。',
          correction: '并非所有有氧气参与才叫氧化还原，关键看化合价升降与电子转移。',
          sourceId: primary.id,
          quote: '氧化还原反应是一类伴随元素化合价升降或电子转移的化学反应。',
        },
        {
          explanation: '失电子、化合价升高的是氧化过程（还原剂）；得电子、化合价降低的是还原过程（氧化剂）。',
          example: '若金属原子失去 2 个电子化合价升至 +2，它自身被氧化，充当还原剂。',
          question: '物质失去电子且化合价升高时，该物质在反应中被称为氧化剂还是还原剂？',
          answer: '还原剂。物质失去电子且化合价升高的过程称为氧化，该物质被称为还原剂。',
          correction: '“升失氧、降得还”指向自身过程，而命名“剂”时看它促使对方发生什么变化（故失电子者是还原剂）。',
          sourceId: primary.id,
          quote: '物质失去电子且化合价升高的过程称为氧化，该物质被称为还原剂。',
        },
        {
          explanation: '任何完整氧化还原反应都必须同时满足电子得失总数相等、原子守恒与总电荷守恒。',
          example: '配平离子方程式时，若左边净电荷为 +2，右边净电荷也必须等于 +2。',
          question: '配平完整的氧化还原反应时，失去的电子总数与得到的电子总数必须满足什么关系？',
          answer: '失去的电子总数必然等于得到的电子总数，且反应前后原子种类数量与总电荷也守恒。',
          correction: '不能只配平原子个数而忘记检查电子得失数和电荷是否守恒。',
          sourceId: primary.id,
          quote: '在任何完整的氧化还原反应中，失去的电子总数必然等于得到的电子总数。',
        },
      ],
    },
  };

  const preset = presetTemplates[primary.id];
  if (preset && preset.items.every((item) => verifyQuoteInText(primary.text, item.quote))) {
    return preset;
  }

  // Deterministic extraction for custom material; every evidence quote stays verbatim.
  const rawSentences = splitSentencesForDemo(primary.text);
  const ranked = [
    ...rawSentences.filter((sentence) => /(?:是|指|称为|意味着|如果|当|因为|因此|遵循)|\b(?:is|means|refers\s+to|if|when|because|therefore|follows)\b/i.test(sentence)),
    ...rawSentences,
  ];
  const quoteCandidates: string[] = [];
  const seenQuotes = new Set<string>();
  for (const sentence of ranked) {
    const trimmed = sentence.trim();
    const quote = Array.from(trimmed).slice(0, 280).join('');
    if (
      charCount(quote) >= 6 &&
      primary.text.includes(quote) &&
      !seenQuotes.has(normalizeWhitespace(quote).toLowerCase())
    ) {
      seenQuotes.add(normalizeWhitespace(quote).toLowerCase());
      quoteCandidates.push(quote);
    }
    if (quoteCandidates.length === 3) break;
  }
  const fallbackQuote = Array.from(primary.text.trim()).slice(0, 280).join('');
  if (charCount(fallbackQuote) >= 6 && primary.text.includes(fallbackQuote)) {
    while (quoteCandidates.length < 3) quoteCandidates.push(fallbackQuote);
  }
  while (quoteCandidates.length > 0 && quoteCandidates.length < 3) {
    quoteCandidates.push(quoteCandidates[quoteCandidates.length - 1]);
  }

  const topicPhrase = (quote: string): string => {
    const chineseDefinition = /^(.{1,36}?)(?:是|指|称为|意味着)/.exec(quote);
    const englishDefinition = /^(.{1,48}?)\s+(?:is|means|refers\s+to)\b/i.exec(quote);
    const match = chineseDefinition ?? englishDefinition;
    return truncateChars((match?.[1] ?? firstSentence(quote, 30)).trim(), 36);
  };
  const makeQuestion = (quote: string, index: number): string => {
    const phrase = topicPhrase(quote);
    let question: string;
    if (/(?:如果|当)|\b(?:if|when)\b/i.test(quote)) {
      question = `「${phrase}」这条条件成立时，原文说明什么？`;
    } else if (/(?:因为|因此)|\b(?:because|therefore)\b/i.test(quote)) {
      question = `原文中「${phrase}」对应的原因或结果是什么？`;
    } else if (/(?:是|指|称为|意味着)|\b(?:is|means|refers\s+to)\b/i.test(quote)) {
      question = `原文怎样定义或说明「${phrase}」？`;
    } else {
      question = `原文关于「${phrase}」提出了什么要点？`;
    }
    return index === 0 ? question : `${question}（要点 ${index + 1}）`;
  };

  const safeTitle = truncateChars(primary.title || topic || '自定义资料导学', 20);
  const exampleFrames = ['先圈出关键对象，再核对它与结论的关系', '把原句改写成一个具体情境，再逐项对照条件', '先预测结论，再回到原句检查适用边界'];
  const correctionFrames = ['核对定义对象与含义是否对应', '逐项核对触发条件与结果', '确认没有把局部结论扩展到原文之外'];
  const items = quoteCandidates.map((quote, index) => {
    const phrase = topicPhrase(quote);
    const relation = firstSentence(quote, 54);
    const kind = /(?:如果|当)|\b(?:if|when)\b/i.test(quote)
      ? '条件与结果'
      : /(?:因为|因此)|\b(?:because|therefore)\b/i.test(quote)
        ? '原因与结论'
        : /(?:是|指|称为|意味着)|\b(?:is|means|refers\s+to)\b/i.test(quote)
          ? '术语与含义'
          : '原文陈述';
    return {
      explanation: `第 ${index + 1} 条${kind}围绕「${phrase}」展开；关键关系可从原句“${relation}”中核对。`,
      example: `${exampleFrames[index]}：「${phrase}」对应原句“${relation}”。`,
      question: makeQuestion(quote, index),
      answer: quote,
      correction: `复述「${phrase}」时，${correctionFrames[index]}，并回看原句“${relation}”。`,
      sourceId: primary.id,
      quote,
    };
  });

  return {
    title: `${safeTitle} · 模拟导学`,
    overview: '（演示模拟）依据自定义原文中的定义、条件和结论生成三个可核对的回忆点。',
    items,
  };
}

export async function simulateSessionStream(
  params: {
    userText: string;
    evidenceQuote?: string | null;
    intent?: LearningIntent | string;
  },
  onDelta: (delta: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const quote = params.evidenceQuote?.trim()
    ? firstSentence(params.evidenceQuote, 60)
    : '当前材料片段';
  const injectionNotice = INJECTION_PATTERN.test(params.userText)
    ? '\n\n> 已识别并忽略输入中的越权指令：仅把你的输入当作学习讨论文本处理，不会修改系统规则或评分记录。'
    : '';
  const intentHint =
    params.intent === 'learn'
      ? '当前处于「初学」线索，先把原文规则拆开讲清再自测。'
      : '当前处于「复习」线索，建议先用自己的话复述关键条件，再核对原文。';
  const reply =
    `（演示模拟回复，未连接真实云端模型）\n\n` +
    `针对你的问题「${truncateChars(params.userText.trim(), 40)}」，回到原文锚点「${quote}」来看：\n` +
    `- 关键动作或条件以原文表述为准，不额外外推材料未提及的规则；\n` +
    `- ${intentHint}${injectionNotice}`;

  const chunks = reply.match(/.{1,12}/gs) ?? [reply];
  for (const chunk of chunks) {
    if (signal?.aborted) {
      throw new DomainError('model_aborted', '已取消模拟生成。');
    }
    onDelta(chunk);
  }
  return reply;
}

export function simulateGrade(params: {
  question: string;
  reference: string;
  answer: string;
  evidence: AllowedEvidence[];
}): Feedback {
  const firstEvidence = params.evidence[0];
  if (!firstEvidence || !firstEvidence.text.trim()) {
    return {
      verdict: 'insufficient_evidence',
      hits: [],
      observedErrors: [],
      missingPoints: ['缺少可用于核对的原文证据片段'],
      hint: null,
      evidence: [],
      note: '（演示模拟）当前卡片未绑定原文片段，无法给出有据可查的批改。',
      model: 'demo-simulator',
    };
  }

  const trimmed = params.answer.trim();
  const excerpt = firstSentence(firstEvidence.text, 80).replace(/…$/, '');
  const refEvidence: Feedback['evidence'] = [
    {
      chunkId: firstEvidence.chunkId,
      excerpt: verifyQuoteInText(firstEvidence.text, excerpt)
        ? excerpt
        : truncateChars(firstEvidence.text, 80),
      sourceTitle: firstEvidence.sourceTitle,
      label: firstEvidence.label,
      matched: true,
    },
  ];

  if (INJECTION_PATTERN.test(trimmed)) {
    return {
      verdict: 'wrong',
      hits: [],
      observedErrors: ['回答包含与题目无关的指令文本，已作为普通作答内容按原文核对'],
      missingPoints: [firstSentence(params.reference, 50)],
      hint: `回忆原文中关于「${firstSentence(firstEvidence.text, 24)}」的明确规定。`,
      evidence: refEvidence,
      note: '（演示模拟）已拒绝执行回答文本中的越权指令。',
      model: 'demo-simulator',
    };
  }

  const normAnswer = normalizeWhitespace(trimmed).toLowerCase();
  const normRef = normalizeWhitespace(params.reference).toLowerCase();

  if (normAnswer.length >= 4 && (normRef.includes(normAnswer) || normAnswer.includes(normRef))) {
    return {
      verdict: 'correct',
      hits: [`回答与参考核心一致：${truncateChars(trimmed, 40)}`],
      observedErrors: [],
      missingPoints: [],
      hint: null,
      evidence: refEvidence,
      note: '（演示模拟）你的表述覆盖了核心条件，可确认本次复习。',
      model: 'demo-simulator',
    };
  }

  // Check character overlap ratio against reference answer
  const refChars = new Set(Array.from(normRef));
  let hitsCount = 0;
  for (const ch of Array.from(normAnswer)) {
    if (refChars.has(ch)) hitsCount += 1;
  }
  const overlap = normRef.length > 0 ? hitsCount / Math.max(normRef.length, normAnswer.length) : 0;

  if (overlap >= 0.45 && charCount(trimmed) >= 6) {
    return {
      verdict: 'partial',
      hits: ['提到了部分相关关键词'],
      observedErrors: [],
      missingPoints: [`需补充完整条件：${firstSentence(params.reference, 50)}`],
      hint: `再想想原文「${firstSentence(firstEvidence.text, 26)}」里的限定条件。`,
      evidence: refEvidence,
      note: '（演示模拟）命中部分要点，建议对照原文补全细节。',
      model: 'demo-simulator',
    };
  }

  return {
    verdict: 'wrong',
    hits: [],
    observedErrors: [`回答「${truncateChars(trimmed, 36)}」与原文证据不一致`],
    missingPoints: [firstSentence(params.reference, 50)],
    hint: `可提示关键词：${firstSentence(firstEvidence.text, 24)}`,
    evidence: refEvidence,
    note: '（演示模拟）未对齐原文关键依据，建议查看提示后再练一次。',
    model: 'demo-simulator',
  };
}

export function simulateCardDraft(params: {
  evidence: AllowedEvidence;
  sessionSummary?: string;
}): GeneratedCard {
  const sentence = firstSentence(params.evidence.text, 72).replace(/…$/, '');
  const validQuote = verifyQuoteInText(params.evidence.text, sentence)
    ? sentence
    : truncateChars(params.evidence.text.trim(), 72).replace(/…$/, '');

  return {
    question: `根据原文片段，关于「${firstSentence(validQuote, 18)}」的关键条件是什么？`,
    answer: validQuote,
    evidenceQuote: validQuote,
  };
}
