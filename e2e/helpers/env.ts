import { expect, type Page, type Route } from '@playwright/test';
import { goToTab, skipToWorkbench } from './nav';

export interface RuntimeGuards {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly allErrors: string[];
  assertNoRuntimeErrors: (options?: { ignorePatterns?: RegExp[] }) => void;
  clear: () => void;
  detach: () => void;
}

/**
 * Attaches listeners for `console.error` and uncaught `pageerror` events.
 */
export function attachRuntimeGuards(page: Page): RuntimeGuards {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  };

  const onPageError = (error: Error) => {
    pageErrors.push(error?.message ? `${error.name}: ${error.message}` : String(error));
  };

  page.on('console', onConsole);
  page.on('pageerror', onPageError);

  return {
    consoleErrors,
    pageErrors,
    get allErrors() {
      return [...consoleErrors, ...pageErrors];
    },
    assertNoRuntimeErrors(options?: { ignorePatterns?: RegExp[] }) {
      const ignore = options?.ignorePatterns ?? [];
      const filteredConsole = consoleErrors.filter(
        (msg) => !ignore.some((re) => re.test(msg)),
      );
      const filteredPage = pageErrors.filter(
        (msg) => !ignore.some((re) => re.test(msg)),
      );
      expect(
        { consoleErrors: filteredConsole, pageErrors: filteredPage },
        'Expected zero console.error and zero uncaught pageerror exceptions',
      ).toEqual({ consoleErrors: [], pageErrors: [] });
    },
    clear() {
      consoleErrors.length = 0;
      pageErrors.length = 0;
    },
    detach() {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    },
  };
}

export interface RecordedOutboundRequest {
  url: string;
  method: string;
  postData: string | null;
}

export interface OutboundTracker {
  readonly requests: RecordedOutboundRequest[];
  assertZeroExternal: () => void;
  reset: () => void;
  dispose: () => Promise<void>;
}

export interface RestrictOutboundOptions {
  /** Additional origins (e.g. `http://127.0.0.1:4173`) allowed alongside default local preview origins. */
  allowedOrigins?: string[];
  /** Whether to abort disallowed external requests (default: `true`). */
  block?: boolean;
}

const DEFAULT_ALLOWED_HOSTS = new Set(['127.0.0.1:4173', 'localhost:4173']);

function isAllowedUrl(rawUrl: string, extraOrigins: Set<string>): boolean {
  if (
    rawUrl.startsWith('data:') ||
    rawUrl.startsWith('blob:') ||
    rawUrl.startsWith('about:')
  ) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    if (extraOrigins.has(parsed.origin)) return true;
    if (parsed.protocol === 'http:' && DEFAULT_ALLOWED_HOSTS.has(parsed.host)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Intercepts all requests on `page` and records/blocks any request outside
 * `127.0.0.1:4173`, `localhost:4173`, `data:`, and `blob:`.
 *
 * Tip: Register `restrictOutbound` BEFORE `mockOpenAICompatible` so Playwright's
 * LIFO route matching hits the mock first for allowed mock endpoints while
 * still trapping any unmocked external call.
 */
export async function restrictOutbound(
  page: Page,
  options: RestrictOutboundOptions = {},
): Promise<OutboundTracker> {
  const requests: RecordedOutboundRequest[] = [];
  const extraOrigins = new Set(options.allowedOrigins ?? []);
  const shouldBlock = options.block ?? true;

  const handler = async (route: Route) => {
    const req = route.request();
    const url = req.url();
    if (isAllowedUrl(url, extraOrigins)) {
      await route.continue();
      return;
    }

    requests.push({
      url,
      method: req.method(),
      postData: req.postData(),
    });

    if (shouldBlock) {
      await route.abort('blockedbyclient');
    } else {
      await route.continue();
    }
  };

  await page.route('**/*', handler);

  return {
    requests,
    assertZeroExternal() {
      expect(
        requests,
        `Expected zero external outbound network requests, saw: ${requests.map((r) => `${r.method} ${r.url}`).join(', ')}`,
      ).toEqual([]);
    },
    reset() {
      requests.length = 0;
    },
    async dispose() {
      await page.unroute('**/*', handler);
    },
  };
}

export interface OpenAIMockRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  postData: string | null;
  jsonBody: Record<string, unknown> | null;
  isModelsRequest: boolean;
  isChatRequest: boolean;
  callIndex: number;
}

export type OpenAIMockResponse =
  | {
      kind: 'json';
      status?: number;
      body?: unknown;
      content?: string;
      model?: string;
      delayMs?: number;
    }
  | {
      kind: 'sse';
      chunks: string[];
      status?: number;
      model?: string;
      /** Optional delay before fulfilling (useful for testing AbortController cancel). */
      delayMs?: number;
      /** Whether to append `data: [DONE]` (default `true`). Set `false` to simulate truncated stream. */
      includeDone?: boolean;
      /** Optional malformed trailing chunk injected instead of `[DONE]`. */
      corruptTail?: string;
    }
  | {
      kind: 'error';
      status: number;
      message?: string;
      type?: string;
      code?: string;
      delayMs?: number;
    }
  | {
      kind: 'raw';
      status?: number;
      contentType?: string;
      body: string;
      delayMs?: number;
    }
  | {
      kind: 'abort';
      errorCode?: 'failed' | 'timedout' | 'connectionreset' | 'aborted';
      delayMs?: number;
    };

export type OpenAIMockHandler =
  | OpenAIMockResponse
  | ((req: OpenAIMockRequest) => OpenAIMockResponse | Promise<OpenAIMockResponse>);

export interface OpenAIMockController {
  readonly calls: OpenAIMockRequest[];
  reset: () => void;
  dispose: () => Promise<void>;
}

export interface MockOpenAIOptions {
  urlPatterns?: string[];
  models?: string[];
}

function buildSsePayload(
  chunks: string[],
  model: string,
  includeDone: boolean,
  corruptTail?: string,
): string {
  const lines: string[] = [];
  const id = `chatcmpl-mock-${Date.now()}`;
  for (const chunk of chunks) {
    const payload = {
      id,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        {
          index: 0,
          delta: { content: chunk },
          finish_reason: null,
        },
      ],
    };
    lines.push(`data: ${JSON.stringify(payload)}\n\n`);
  }
  if (corruptTail !== undefined) {
    lines.push(corruptTail);
  } else if (includeDone) {
    const stopPayload = {
      id,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        {
          index: 0,
          delta: {},
          finish_reason: 'stop',
        },
      ],
    };
    lines.push(`data: ${JSON.stringify(stopPayload)}\n\n`);
    lines.push('data: [DONE]\n\n');
  }
  return lines.join('');
}

async function sleepWithAbortCheck(ms: number, abortedRef: { aborted: boolean }): Promise<boolean> {
  if (ms <= 0) return !abortedRef.aborted;
  const step = 25;
  let elapsed = 0;
  while (elapsed < ms) {
    if (abortedRef.aborted) return false;
    const chunk = Math.min(step, ms - elapsed);
    await new Promise((resolve) => setTimeout(resolve, chunk));
    elapsed += chunk;
  }
  return !abortedRef.aborted;
}

/**
 * Intercepts OpenAI-compatible `chat/completions` and `models` HTTP calls
 * and simulates JSON, SSE streams, HTTP errors, malformed JSON, or aborts.
 */
export async function mockOpenAICompatible(
  page: Page,
  handler: OpenAIMockHandler,
  options: MockOpenAIOptions = {},
): Promise<OpenAIMockController> {
  const patterns = options.urlPatterns ?? ['**/chat/completions', '**/models'];
  const defaultModels = options.models ?? ['deepseek-chat', 'deepseek-reasoner'];
  const calls: OpenAIMockRequest[] = [];

  const routeHandler = async (route: Route) => {
    const req = route.request();
    const url = req.url();
    const postData = req.postData();
    let jsonBody: Record<string, unknown> | null = null;
    if (postData) {
      try {
        const parsed = JSON.parse(postData);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          jsonBody = parsed as Record<string, unknown>;
        }
      } catch {
        jsonBody = null;
      }
    }

    const isModelsRequest = /\/models(?:\?.*)?$/.test(url);
    const isChatRequest = /\/chat\/completions(?:\?.*)?$/.test(url);
    const mockReq: OpenAIMockRequest = {
      url,
      method: req.method(),
      headers: req.headers(),
      postData,
      jsonBody,
      isModelsRequest,
      isChatRequest,
      callIndex: calls.length,
    };
    calls.push(mockReq);

    const abortedRef = { aborted: false };
    const onFailed = (failedReq: { url: () => string }) => {
      if (failedReq === req) abortedRef.aborted = true;
    };
    page.on('requestfailed', onFailed);

    try {
      let spec: OpenAIMockResponse;
      if (typeof handler === 'function') {
        spec = await handler(mockReq);
      } else if (isModelsRequest) {
        spec = {
          kind: 'json',
          status: 200,
          body: {
            object: 'list',
            data: defaultModels.map((id) => ({ id, object: 'model', owned_by: 'mock' })),
          },
        };
      } else {
        spec = handler;
      }

      const delayMs = spec.delayMs ?? 0;
      if (delayMs > 0) {
        const stillActive = await sleepWithAbortCheck(delayMs, abortedRef);
        if (!stillActive) return;
      }

      if (spec.kind === 'abort') {
        await route.abort(spec.errorCode ?? 'failed').catch(() => {});
        return;
      }

      if (spec.kind === 'error') {
        await route
          .fulfill({
            status: spec.status,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              error: {
                message: spec.message ?? `HTTP ${spec.status} error`,
                type: spec.type ?? 'api_error',
                code: spec.code ?? String(spec.status),
              },
            }),
          })
          .catch(() => {});
        return;
      }

      if (spec.kind === 'raw') {
        await route
          .fulfill({
            status: spec.status ?? 200,
            contentType: spec.contentType ?? 'application/json; charset=utf-8',
            body: spec.body,
          })
          .catch(() => {});
        return;
      }

      if (spec.kind === 'sse') {
        const model =
          spec.model ??
          (typeof jsonBody?.model === 'string' ? jsonBody.model : 'deepseek-chat');
        const body = buildSsePayload(
          spec.chunks,
          model,
          spec.includeDone ?? true,
          spec.corruptTail,
        );
        await route
          .fulfill({
            status: spec.status ?? 200,
            contentType: 'text/event-stream; charset=utf-8',
            headers: {
              'cache-control': 'no-cache',
            },
            body,
          })
          .catch(() => {});
        return;
      }

      const model =
        spec.model ??
        (typeof jsonBody?.model === 'string' ? jsonBody.model : 'deepseek-chat');
      const body =
        spec.body !== undefined
          ? spec.body
          : {
              id: `chatcmpl-mock-${Date.now()}`,
              object: 'chat.completion',
              created: Math.floor(Date.now() / 1000),
              model,
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: spec.content ?? '',
                  },
                  finish_reason: 'stop',
                },
              ],
            };

      await route
        .fulfill({
          status: spec.status ?? 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(body),
        })
        .catch(() => {});
    } finally {
      page.off('requestfailed', onFailed);
    }
  };

  for (const pattern of patterns) {
    await page.route(pattern, routeHandler);
  }

  return {
    calls,
    reset() {
      calls.length = 0;
    },
    async dispose() {
      for (const pattern of patterns) {
        await page.unroute(pattern, routeHandler);
      }
    },
  };
}

/**
 * Clears `localStorage`, `sessionStorage`, and IndexedDB databases (including `fold-db`),
 * then navigates cleanly to `/`.
 */
export async function resetBrowserState(page: Page): Promise<void> {
  const currentUrl = page.url();
  if (!currentUrl.startsWith('http://127.0.0.1') && !currentUrl.startsWith('http://localhost')) {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
  }

  await page.evaluate(async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();

    const names = new Set<string>(['fold-db']);
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
      try {
        const dbs = await indexedDB.databases();
        for (const db of dbs) {
          if (db.name) names.add(db.name);
        }
      } catch {
        // Ignore browsers where databases() is unavailable
      }
    }

    await Promise.all(
      Array.from(names).map(
        (name) =>
          new Promise<void>((resolve) => {
            try {
              const req = indexedDB.deleteDatabase(name);
              req.onsuccess = () => resolve();
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            } catch {
              resolve();
            }
          }),
      ),
    );
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
}

export interface SeedJsonImportOptions {
  fileName?: string;
  /** Default `true`. Set `false` when testing malformed/rejected JSON imports. */
  expectSuccess?: boolean;
}

/**
 * Navigates to `设置 -> 数据`, uploads a `fold-export/1` JSON snapshot (or raw string),
 * and optionally waits for restore confirmation.
 */
export async function seedViaJsonImport(
  page: Page,
  snapshotObj: unknown,
  options: SeedJsonImportOptions = {},
): Promise<void> {
  const settingsNav = page.locator('[data-nav="settings"]');
  const skipButton = page
    .getByRole('button', { name: /跳过，先进入工作台|进入完整工作台|完整工作台/ })
    .first();
  await expect(settingsNav.or(skipButton).filter({ visible: true }).first()).toBeVisible();
  if (!(await settingsNav.isVisible()) && (await skipButton.isVisible())) {
    await skipToWorkbench(page);
  }
  await goToTab(page, 'settings');

  const dataTab = page.getByRole('tab', { name: /^数据$/ }).first();
  await expect(dataTab).toBeVisible();
  await dataTab.click();

  const dataPanel = page.getByRole('tabpanel').first();
  await expect(dataPanel).toBeVisible();

  const jsonPayload =
    typeof snapshotObj === 'string' ? snapshotObj : JSON.stringify(snapshotObj, null, 2);

  const filePayload = {
    name: options.fileName ?? 'fold-snapshot.json',
    mimeType: 'application/json',
    buffer: Buffer.from(jsonPayload, 'utf8'),
  };

  const fileInput = dataPanel.locator('input[type="file"]').first();
  if ((await fileInput.count()) > 0) {
    await fileInput.setInputFiles(filePayload);
  } else {
    const importBtn = dataPanel
      .getByRole('button', { name: /导入\s*JSON|恢复快照|导入快照|从\s*JSON\s*恢复/i })
      .first();
    await expect(importBtn).toBeVisible();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      importBtn.click(),
    ]);
    await chooser.setFiles(filePayload);
  }

  if (options.expectSuccess !== false) {
    const confirmation = page
      .getByText(/导入成功|恢复成功|已恢复|已导入/i)
      .first();
    await expect(confirmation).toBeVisible();
  }
}
