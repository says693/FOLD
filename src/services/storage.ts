import {
  assertCanAcceptCard,
  assertCanArchiveCard,
  assertCanPauseCard,
  assertCanResolveRevision,
  diffCardRevision,
  suggestedGrade,
  validateCardDraft,
  validateOriginAndEvidence,
} from '../domain/cards';
import { extractCardsFromMarkdownSource, normalizeTags } from '../domain/batch-cards';
import {
  EXPORT_FORMAT,
  serializeAnkiTsv,
  serializeJsonSnapshot,
  validateAndParseJsonSnapshot,
  type AnkiExportRow,
} from '../domain/export';
import { computeLearningInsights } from '../domain/insights';
import { buildMistakeEntries } from '../domain/mistakes';
import {
  SCHEDULER_ID,
  addDaysIso,
  applyGrade,
  clampDailyNew,
  clampDailyReview,
  computeQueueStats,
  defaultScheduleState,
  getLocalDateKey,
  isDueReviewConcept,
  isNewConcept,
  isValidGrade,
  isValidTimezone,
  nextDueLabel,
  previewScheduleGrades,
  resolveTimezone,
  selectNextCandidate,
  type ScheduleState,
} from '../domain/scheduler';
import {
  charCount,
  contextAround,
  locateQuote,
  normalizeWhitespace,
  sha256Hex,
  splitSourceBlocks,
  truncateChars,
} from '../domain/source';
import { parseStudyPack, serializeStudyPack } from '../domain/study-pack';
import {
  DomainError,
  type AttemptRecord,
  type AttemptView,
  type BlockedConcept,
  type BooleanResult,
  type BatchImportResult,
  type BatchParsedCard,
  type BulkCardAction,
  type BulkCardActionResult,
  type CardDetail,
  type CardDraftInput,
  type CardMode,
  type CardRecord,
  type CardRevisionInput,
  type CardRevisionRecord,
  type CardSummary,
  type CardUpdateResult,
  type ChunkInput,
  type ChunkRecord,
  type ChunkView,
  type ConceptRecord,
  type ConceptView,
  type ConfirmReviewInput,
  type DailyAssignmentRecord,
  type DayCount,
  type ExportResult,
  type ExtractCardsResult,
  type Feedback,
  type FoldDatabaseState,
  type FoldExportSnapshot,
  type GuidedLessonRecord,
  type GuidedRun,
  type GuidedSource,
  type GuidedStatus,
  type ImportSourceInput,
  type LearningInsights,
  type MessageRecord,
  type MessageView,
  type MistakeEntry,
  type ModelConfig,
  type ModelConfigInput,
  type ModelStatus,
  type Overview,
  type PreparedLesson,
  type PracticeCardItem,
  type PracticeScope,
  type ProviderId,
  type QueuePreview,
  type QueueStats,
  type ReviewGrade,
  type ReviewRecord,
  type ReviewResult,
  type SessionCreateInput,
  type SessionDetail,
  type SessionRecord,
  type SessionSummary,
  type SourceAnnotation,
  type SourceDetail,
  type SourceOrigin,
  type SourceRecord,
  type SourceRevisionRecord,
  type SourceSummary,
  type StudyPackImportResult,
  type StudyPackV1,
  type StudySettings,
  type StudySettingsInput,
  type TagCount,
  type Task,
  type TaskOutcome,
} from '../domain/types';

export interface StorageDriver {
  readonly kind: 'indexeddb' | 'localstorage' | 'memory';
  read(): Promise<FoldDatabaseState | null>;
  write(state: FoldDatabaseState): Promise<void>;
  clear(): Promise<void>;
}

const FREEZE_READ_STATE = typeof process !== 'undefined' && Boolean(process.env?.VITEST);

function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
}

function cloneState<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function createMemoryDriver(initial?: FoldDatabaseState | null): StorageDriver {
  let snapshot: FoldDatabaseState | null = initial ? cloneState(initial) : null;
  return {
    kind: 'memory',
    async read() {
      return snapshot ? cloneState(snapshot) : null;
    },
    async write(state) {
      snapshot = cloneState(state);
    },
    async clear() {
      snapshot = null;
    },
  };
}

export function createLocalStorageDriver(key = 'fold:db:v1'): StorageDriver {
  const getStore = (): Storage | null => {
    try {
      return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
      return null;
    }
  };
  return {
    kind: 'localstorage',
    async read() {
      const store = getStore();
      if (!store) return null;
      try {
        const raw = store.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw) as FoldDatabaseState;
      } catch {
        return null;
      }
    },
    async write(state) {
      const store = getStore();
      if (!store) return;
      try {
        store.setItem(key, JSON.stringify(state));
      } catch {
        throw new DomainError('storage_quota_exceeded', '浏览器本地存储空间不足，无法写入学习数据。');
      }
    },
    async clear() {
      const store = getStore();
      if (!store) return;
      try {
        store.removeItem(key);
      } catch {
        // ignore
      }
    },
  };
}

export function createIndexedDbDriver(
  dbName = 'fold-db',
  storeName = 'snapshots',
  recordKey = 'main',
): StorageDriver {
  const openDb = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      if (typeof globalThis.indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = globalThis.indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    });

  return {
    kind: 'indexeddb',
    async read() {
      const db = await openDb();
      try {
        return await new Promise<FoldDatabaseState | null>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readonly');
          const store = tx.objectStore(storeName);
          const req = store.get(recordKey);
          req.onsuccess = () => resolve((req.result as FoldDatabaseState | undefined) ?? null);
          req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
        });
      } finally {
        db.close();
      }
    },
    async write(state) {
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          store.put(state, recordKey);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
          tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
        });
      } finally {
        db.close();
      }
    },
    async clear() {
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          store.delete(recordKey);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('IndexedDB clear failed'));
        });
      } finally {
        db.close();
      }
    },
  };
}

/**
 * Picks one backend on first use and sticks to it for the lifetime of the page.
 *
 * The previous behaviour silently switched backends after a single failed write
 * (IndexedDB → localStorage → memory). That caused split-brain data loss: on the next
 * page load IndexedDB was readable again and served the *older* snapshot, discarding
 * everything written to the fallback in between. Now a failed write surfaces as an error
 * (so the UI can tell the learner nothing was saved) and the backend never changes mid-session.
 */
export function createAutoDriver(options: { dbName?: string; localKey?: string } = {}): StorageDriver {
  const memoryDriver = createMemoryDriver();
  const localDriver = createLocalStorageDriver(options.localKey);
  const idbDriver = createIndexedDbDriver(options.dbName);
  let active: StorageDriver | null = null;
  let initPromise: Promise<FoldDatabaseState | null> | null = null;

  const hasIdb = () => typeof globalThis.indexedDB !== 'undefined';
  const hasLocal = () => {
    try {
      return typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage !== null;
    } catch {
      return false;
    }
  };

  // Resolves the backend by actually reading from it, so an IndexedDB that cannot open
  // (e.g. some private-browsing modes) falls back *before* any data is written.
  const resolveInitial = async (): Promise<FoldDatabaseState | null> => {
    if (hasIdb()) {
      try {
        const initial = await idbDriver.read();
        if (initial) {
          active = idbDriver;
          return initial;
        }
        // Migrate a snapshot left in localStorage by an older fallback, if IndexedDB is empty.
        const legacy = hasLocal() ? await localDriver.read() : null;
        if (legacy) {
          await idbDriver.write(legacy);
          active = idbDriver;
          await localDriver.clear();
          return legacy;
        }
        active = idbDriver;
        return null;
      } catch {
        // IndexedDB present but unusable: fall through.
      }
    }
    if (hasLocal()) {
      active = localDriver;
      return localDriver.read();
    }
    active = memoryDriver;
    return memoryDriver.read();
  };

  return {
    get kind(): 'indexeddb' | 'localstorage' | 'memory' {
      if (active) return active.kind;
      return hasIdb() ? 'indexeddb' : hasLocal() ? 'localstorage' : 'memory';
    },
    async read() {
      if (active) return active.read();
      const pending = initPromise;
      if (pending) {
        await pending;
        return (active ?? memoryDriver).read();
      }
      initPromise = resolveInitial().finally(() => {
        initPromise = null;
      });
      return initPromise;
    },
    async write(state) {
      if (!active) {
        const pending = initPromise;
        if (pending) {
          await pending;
        } else {
          initPromise = resolveInitial().finally(() => {
            initPromise = null;
          });
          await initPromise;
        }
      }
      const driver = active ?? memoryDriver;
      try {
        await driver.write(state);
      } catch (err) {
        if (err instanceof DomainError) throw err;
        throw new DomainError(
          'storage_write_failed',
          '学习数据没有保存到浏览器存储，请检查存储空间或浏览器隐私设置后重试。',
        );
      }
    },
    async clear() {
      if (hasIdb()) await idbDriver.clear().catch(() => undefined);
      if (hasLocal()) await localDriver.clear();
      await memoryDriver.clear();
    },
  };
}

export interface CredentialRecord {
  apiKey: string;
  persist: 'session' | 'local';
  boundBaseUrl: string;
}

export interface CredentialStore {
  load(): CredentialRecord | null;
  save(record: CredentialRecord): void;
  clear(): void;
}

export function createMemoryCredentialStore(): CredentialStore {
  let current: CredentialRecord | null = null;
  return {
    load: () => (current ? { ...current } : null),
    save: (record) => {
      current = { ...record };
    },
    clear: () => {
      current = null;
    },
  };
}

export function createBrowserCredentialStore(storageKey = 'fold:credentials:v1'): CredentialStore {
  const memoryFallback = createMemoryCredentialStore();
  const safeGet = (area: 'sessionStorage' | 'localStorage'): Storage | null => {
    try {
      const store = globalThis[area];
      return store ?? null;
    } catch {
      return null;
    }
  };

  return {
    load() {
      for (const area of ['sessionStorage', 'localStorage'] as const) {
        const store = safeGet(area);
        if (!store) continue;
        try {
          const raw = store.getItem(storageKey);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as Partial<CredentialRecord>;
          if (typeof parsed.apiKey === 'string' && parsed.apiKey.trim()) {
            return {
              apiKey: parsed.apiKey,
              persist: parsed.persist === 'session' ? 'session' : 'local',
              boundBaseUrl: typeof parsed.boundBaseUrl === 'string' ? parsed.boundBaseUrl : '',
            };
          }
        } catch {
          // ignore parse/access failures
        }
      }
      return memoryFallback.load();
    },
    save(record) {
      this.clear();
      if (!record.apiKey.trim()) return;
      const serialized = JSON.stringify(record);
      const targetArea = record.persist === 'session' ? 'sessionStorage' : 'localStorage';
      const targetStore = safeGet(targetArea);
      if (targetStore) {
        try {
          targetStore.setItem(storageKey, serialized);
          return;
        } catch {
          // fall back to memory
        }
      }
      memoryFallback.save(record);
    },
    clear() {
      for (const area of ['sessionStorage', 'localStorage'] as const) {
        const store = safeGet(area);
        if (!store) continue;
        try {
          store.removeItem(storageKey);
        } catch {
          // ignore
        }
      }
      memoryFallback.clear();
    },
  };
}

export function createEmptyState(timezone = resolveTimezone()): FoldDatabaseState {
  return {
    version: 2,
    onboarded: false,
    sampleLoaded: false,
    study: {
      dailyNew: 10,
      dailyReview: 50,
      timezone,
      theme: 'paper',
      demoMode: false,
      onboarded: false,
    },
    modelMeta: {
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      temperature: 0.2,
      lastTestAt: null,
      lastTestOk: null,
      lastTestMessage: null,
    },
    sources: [],
    sourceRevisions: [],
    chunks: [],
    concepts: [],
    cards: [],
    cardRevisions: [],
    sessions: [],
    messages: [],
    dailyAssignments: [],
    attempts: [],
    reviews: [],
    objections: [],
    idempotency: [],
    eventLog: [],
    guidedLessons: [],
    studyDraft: '',
  };
}

const IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function makeId(prefix: string): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}${Math.random().toString(16).slice(2, 10)}`;
  return `${prefix}_${rand.slice(0, 24)}`;
}

function normalizeUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * Cross-tab coordination. The whole database is one snapshot, so two open tabs would otherwise
 * each write back their own stale copy and silently erase the other tab's reviews.
 */
export interface TabSync {
  /** Token identifying the last committed write (any tab). */
  readRevision(): string | null;
  /** Publishes a new token after this tab commits a write. Returns `false` if publishing failed. */
  publishRevision(revision: string): boolean | void;
  /** Runs `task` while holding an exclusive cross-tab lock. */
  withLock<T>(task: () => Promise<T>): Promise<T>;
}

export const DB_REVISION_KEY = 'fold:db:rev';

export function createBrowserTabSync(key = DB_REVISION_KEY): TabSync | null {
  let store: Storage | null = null;
  try {
    store = typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    store = null;
  }
  if (!store) return null;
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return {
    readRevision() {
      try {
        return store.getItem(key);
      } catch {
        return null;
      }
    },
    publishRevision(revision) {
      try {
        store.setItem(key, revision);
        return true;
      } catch {
        // Quota or privacy mode: other tabs simply will not be notified.
        return false;
      }
    },
    withLock<T>(task: () => Promise<T>): Promise<T> {
      return locks ? (locks.request('fold-db-write', task) as Promise<T>) : task();
    },
  };
}

export interface RepositoryOptions {
  driver?: StorageDriver;
  credentialStore?: CredentialStore;
  now?: () => Date;
  appVersion?: string;
  /** Pass `null` to disable cross-tab coordination (default: browser localStorage + Web Locks). */
  tabSync?: TabSync | null;
}

export class FoldRepository {
  private readonly driver: StorageDriver;
  private readonly credentials: CredentialStore;
  private readonly nowFn: () => Date;
  private readonly appVersion: string;
  private cached: FoldDatabaseState | null = null;
  private cachedRevision: string | null = null;
  private cacheGeneration = 0;
  private readonly tabSync: TabSync | null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(options: RepositoryOptions = {}) {
    this.driver = options.driver ?? createAutoDriver();
    this.credentials = options.credentialStore ?? createBrowserCredentialStore();
    this.nowFn = options.now ?? (() => new Date());
    this.appVersion = options.appVersion ?? '0.2.0';
    this.tabSync = options.tabSync === undefined ? createBrowserTabSync() : options.tabSync;
  }

  private nowIso(): string {
    return this.nowFn().toISOString();
  }

  private todayKey(state: FoldDatabaseState, dateOverride?: string): string {
    if (dateOverride) return dateOverride;
    return getLocalDateKey(state.study.timezone, this.nowFn());
  }

  private async loadState(): Promise<FoldDatabaseState> {
    const revision = this.tabSync?.readRevision() ?? null;
    if (this.cached && revision === this.cachedRevision) return this.cached;
    // Another tab committed since we cached (or nothing cached yet): re-read from storage.
    // Track generation so a slow read finishing after a newer mutate() or loadState()
    // cannot roll back the cache to a stale snapshot.
    const gen = ++this.cacheGeneration;
    const stored = await this.driver.read();
    let loaded: FoldDatabaseState;
    if (stored) {
      for (const card of stored.cards) {
        card.tags = normalizeTags(card.tags);
        card.mistakeNote = card.mistakeNote ?? null;
      }
      loaded = stored;
    } else {
      loaded = createEmptyState();
    }
    const latestRevision = this.tabSync?.readRevision() ?? null;
    if (this.cacheGeneration === gen && latestRevision === revision) {
      this.cached = loaded;
      this.cachedRevision = revision;
    }
    return loaded;
  }

  private async mutate<T>(fn: (state: FoldDatabaseState) => T | Promise<T>): Promise<T> {
    const run = async () => {
      const current = cloneState(await this.loadState());
      const result = await fn(current);
      for (const card of current.cards) card.mistakeNote = card.mistakeNote ?? null;
      await this.driver.write(current);
      this.cacheGeneration += 1;
      this.cached = current;
      if (this.tabSync) {
        const revision = `${this.nowFn().getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        const published = this.tabSync.publishRevision(revision);
        this.cachedRevision = published === false ? this.tabSync.readRevision() : revision;
      }
      return result;
    };
    const task = this.writeQueue.then(() => (this.tabSync ? this.tabSync.withLock(run) : run()));
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  /**
   * Reads run against the cached state directly and only the (usually small) result is copied,
   * instead of deep-cloning the entire database on every read. Callbacks must not mutate state;
   * under Vitest the cached state is deep-frozen so any accidental write fails loudly.
   */
  private async readOnly<T>(fn: (state: FoldDatabaseState) => T): Promise<T> {
    await this.writeQueue.catch(() => undefined);
    const current = await this.loadState();
    if (FREEZE_READ_STATE) deepFreeze(current);
    return structuredClone(fn(current));
  }

  async recoverInterruptedState(): Promise<void> {
    const needsRecovery = await this.readOnly(
      (state) =>
        state.messages.some((msg) => msg.status === 'streaming') ||
        state.attempts.some((att) => att.status === 'grading'),
    );
    if (!needsRecovery) return;

    await this.mutate((state) => {
      let changed = false;
      for (const msg of state.messages) {
        if (msg.status === 'streaming') {
          msg.status = 'failed';
          msg.error = '生成过程在页面关闭或刷新时中断。';
          changed = true;
        }
      }
      for (const att of state.attempts) {
        if (att.status === 'grading') {
          att.status = 'ai_failed';
          att.aiError = '上一次批改在应用关闭时中断。首次答案已保留，可重试。';
          changed = true;
        }
      }
      if (changed) {
        state.eventLog.push({
          id: makeId('evt'),
          kind: 'interrupted_state_recovered',
          payload: {},
          createdAt: this.nowIso(),
        });
      }
    });
  }

  async replaceStateForSeed(nextState: FoldDatabaseState): Promise<void> {
    await this.mutate((state) => {
      Object.assign(state, cloneState(nextState));
    });
  }

  async resetAll(): Promise<void> {
    await this.mutate((state) => {
      const empty = createEmptyState(state.study.timezone);
      Object.assign(state, empty);
    });
  }

  // ---------------- Settings & Credentials ----------------

  private readBoundApiKey(state: FoldDatabaseState): string {
    const cred = this.credentials.load();
    if (!cred) return '';
    if (normalizeUrl(cred.boundBaseUrl) !== normalizeUrl(state.modelMeta.baseUrl)) {
      return '';
    }
    return cred.apiKey.trim();
  }

  async getModelConfig(): Promise<ModelConfig> {
    return this.readOnly((state) => ({
      ...state.modelMeta,
      apiKey: this.readBoundApiKey(state),
    }));
  }

  async getModelStatus(): Promise<ModelStatus> {
    return this.readOnly((state) => {
      const apiKey = this.readBoundApiKey(state);
      const hasApiKey = apiKey.length > 0;
      const configured =
        normalizeUrl(state.modelMeta.baseUrl).length > 0 &&
        state.modelMeta.model.trim().length > 0 &&
        (state.modelMeta.provider === 'ollama' || hasApiKey);
      return {
        configured,
        provider: state.modelMeta.provider,
        model: state.modelMeta.model,
        baseUrl: state.modelMeta.baseUrl,
        hasApiKey,
        temperature: state.modelMeta.temperature,
        lastTestAt: state.modelMeta.lastTestAt,
        lastTestOk: state.modelMeta.lastTestOk,
        lastTestMessage: state.modelMeta.lastTestMessage,
      };
    });
  }

  async saveModelConfig(
    input: ModelConfigInput,
    options: { persist?: 'session' | 'local' } = {},
  ): Promise<ModelStatus> {
    const baseUrl = normalizeUrl(input.baseUrl);
    const model = input.model.trim();
    if (!baseUrl || !model) {
      throw new DomainError('invalid_model_config', 'Base URL 和模型名称不能为空。');
    }
    await this.mutate((state) => {
      const prevBaseUrl = normalizeUrl(state.modelMeta.baseUrl);
      const baseUrlChanged = prevBaseUrl !== baseUrl;

      state.modelMeta.provider = (input.provider as ProviderId) || 'custom';
      state.modelMeta.baseUrl = baseUrl;
      state.modelMeta.model = model;
      if (typeof input.temperature === 'number' && Number.isFinite(input.temperature)) {
        state.modelMeta.temperature = Math.max(0, Math.min(2, input.temperature));
      }
      state.modelMeta.lastTestAt = null;
      state.modelMeta.lastTestOk = null;
      state.modelMeta.lastTestMessage = null;

      if (input.apiKey !== undefined) {
        const trimmedKey = input.apiKey.trim();
        if (!trimmedKey) {
          this.credentials.clear();
        } else {
          this.credentials.save({
            apiKey: trimmedKey,
            persist: options.persist ?? 'local',
            boundBaseUrl: baseUrl,
          });
        }
      } else if (baseUrlChanged) {
        // Never reuse saved key from old baseUrl on a different endpoint
        this.credentials.clear();
      }
    });
    return this.getModelStatus();
  }

  async recordModelTest(ok: boolean, message: string): Promise<ModelStatus> {
    await this.mutate((state) => {
      state.modelMeta.lastTestAt = this.nowIso();
      state.modelMeta.lastTestOk = ok;
      state.modelMeta.lastTestMessage = message;
    });
    return this.getModelStatus();
  }

  async clearApiKey(): Promise<ModelStatus> {
    this.credentials.clear();
    await this.mutate((state) => {
      state.modelMeta.lastTestAt = null;
      state.modelMeta.lastTestOk = null;
      state.modelMeta.lastTestMessage = null;
    });
    return this.getModelStatus();
  }

  async getStudySettings(): Promise<StudySettings> {
    return this.readOnly((state) => ({ ...state.study }));
  }

  async saveStudySettings(input: StudySettingsInput): Promise<StudySettings> {
    if (!isValidTimezone(input.timezone)) {
      throw new DomainError('invalid_timezone', `无效的 IANA 时区：${input.timezone}`);
    }
    return this.mutate((state) => {
      state.study.dailyNew = clampDailyNew(input.dailyNew);
      state.study.dailyReview = clampDailyReview(input.dailyReview);
      state.study.timezone = input.timezone.trim();
      if (input.theme) {
        state.study.theme = input.theme;
      }
      if (typeof input.demoMode === 'boolean') {
        state.study.demoMode = input.demoMode;
      }
      return { ...state.study };
    });
  }

  async setTheme(theme: 'ink' | 'paper'): Promise<StudySettings> {
    return this.mutate((state) => {
      state.study.theme = theme;
      return { ...state.study };
    });
  }

  async setDemoMode(demoMode: boolean): Promise<StudySettings> {
    return this.mutate((state) => {
      state.study.demoMode = demoMode;
      return { ...state.study };
    });
  }

  async completeOnboarding(): Promise<BooleanResult> {
    return this.mutate((state) => {
      const changed = !state.onboarded;
      state.onboarded = true;
      state.study.onboarded = true;
      return { ok: true, changed };
    });
  }

  async saveStudyDraft(draft: string): Promise<void> {
    await this.mutate((state) => {
      state.studyDraft = draft;
    });
  }

  async getStudyDraft(): Promise<string> {
    return this.readOnly((state) => state.studyDraft);
  }

  // ---------------- Sources, Chunks & Deduplicated Annotations ----------------

  private buildSourceSummary(state: FoldDatabaseState, source: SourceRecord): SourceSummary {
    const revisions = state.sourceRevisions
      .filter((r) => r.sourceId === source.id)
      .sort((a, b) => a.revisionNo - b.revisionNo);
    const currentRev = revisions[revisions.length - 1];
    const chunkCount = currentRev
      ? state.chunks.filter((c) => c.revisionId === currentRev.id).length
      : 0;
    return {
      id: source.id,
      title: source.title,
      kind: source.kind,
      origin: source.origin,
      trustTier: source.trustTier,
      revisionCount: revisions.length,
      currentRevisionNo: currentRev?.revisionNo ?? 0,
      chunkCount,
      createdAt: source.createdAt,
      lastReadAt: source.lastReadAt,
      archived: source.archivedAt !== null,
      note: source.note,
      externalMeta: source.externalMeta,
    };
  }

  private buildChunkView(state: FoldDatabaseState, chunk: ChunkRecord): ChunkView {
    const sessionCount = state.sessions.filter(
      (s) => s.archivedAt === null && s.forkChunkId === chunk.id,
    ).length;

    const currentRevIds = new Set(
      state.cards
        .filter((ca) => ca.archivedAt === null && ca.currentRevisionId !== null)
        .map((ca) => ca.currentRevisionId as string),
    );
    const cardCount = state.cardRevisions.filter(
      (cr) => currentRevIds.has(cr.id) && cr.evidenceChunkId === chunk.id,
    ).length;

    return {
      ...chunk,
      sessionCount,
      cardCount,
    };
  }

  async listSources(includeArchived = false): Promise<SourceSummary[]> {
    return this.readOnly((state) =>
      state.sources
        .filter((s) => includeArchived || s.archivedAt === null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((s) => this.buildSourceSummary(state, s)),
    );
  }

  async importSource(input: ImportSourceInput): Promise<SourceDetail> {
    const title = input.title.trim();
    const content = input.text;
    if (!title) {
      throw new DomainError('title_required', '资料标题不能为空。');
    }
    if (content.length > 2_000_000) {
      throw new DomainError('content_too_large', '导入内容超过 200 万字符上限，请拆分为多个来源。');
    }
    if (!content.trim()) {
      throw new DomainError('content_required', '资料正文不能为空。');
    }
    const contentHash = sha256Hex(content);

    const detailId = await this.mutate((state) => {
      const now = this.nowIso();
      let source: SourceRecord | undefined;
      if (input.replaceSourceId) {
        source = state.sources.find((s) => s.id === input.replaceSourceId);
        if (!source) {
          throw new DomainError('source_not_found', '找不到要修订的原资料。');
        }
        source.archivedAt = null;
        source.lastReadAt = now;
      } else {
        const origin: SourceOrigin = input.origin ?? 'import';
        const trustTier: 0 | 1 | 2 =
          origin === 'sample' || origin === 'external'
            ? 0
            : origin === 'guided_catalog'
              ? 1
              : 1;
        source = {
          id: makeId('src'),
          title,
          kind: input.kind || 'md',
          origin,
          trustTier,
          note: input.note ?? null,
          externalMeta: input.externalMeta,
          createdAt: now,
          lastReadAt: now,
          archivedAt: null,
        };
        state.sources.push(source);
        if (origin === 'sample') {
          state.sampleLoaded = true;
        }
      }

      let latest: SourceRevisionRecord | undefined;
      for (const revision of state.sourceRevisions) {
        if (revision.sourceId === source.id && (!latest || revision.revisionNo > latest.revisionNo)) {
          latest = revision;
        }
      }
      if (latest?.contentHash === contentHash) {
        return { sourceId: source.id, revisionId: latest.id };
      }

      const nextRevNo = (latest?.revisionNo ?? 0) + 1;
      const revId = makeId('rev');
      const revision: SourceRevisionRecord = {
        id: revId,
        sourceId: source.id,
        revisionNo: nextRevNo,
        content,
        contentHash,
        label: input.label ?? `版本 ${nextRevNo}`,
        createdAt: now,
      };
      state.sourceRevisions.push(revision);

      const blocks = splitSourceBlocks(content);
      for (const block of blocks) {
        // Headings remain display blocks; evidence chunks represent body passages.
        if (block.isHeading) continue;
        const around = contextAround(content, block.start, block.end);
        state.chunks.push({
          id: makeId('chk'),
          sourceId: source.id,
          revisionId: revId,
          ordinal: block.ordinal,
          heading: block.heading,
          locator: block.locator,
          quoteExact: block.text,
          prefix: around.prefix,
          suffix: around.suffix,
          startUtf16: block.start,
          endUtf16: block.end,
          createdAt: now,
        });
      }

      state.onboarded = true;
      state.study.onboarded = true;
      return { sourceId: source.id, revisionId: revId };
    });

    return this.getSource(detailId.sourceId, detailId.revisionId);
  }

  async getSource(sourceId: string, revisionId?: string | null): Promise<SourceDetail> {
    return this.mutate((state) => {
      const source = state.sources.find((s) => s.id === sourceId);
      if (!source) {
        throw new DomainError('source_not_found', '找不到这份资料。');
      }
      source.lastReadAt = this.nowIso();

      const revisions = state.sourceRevisions
        .filter((r) => r.sourceId === sourceId)
        .sort((a, b) => a.revisionNo - b.revisionNo);
      if (revisions.length === 0) {
        throw new DomainError('revision_not_found', '这份资料没有可用版本。');
      }

      const selectedRev = revisionId
        ? revisions.find((r) => r.id === revisionId)
        : revisions[revisions.length - 1];
      if (!selectedRev) {
        throw new DomainError('revision_not_found', '找不到指定的资料版本。');
      }

      const chunks = state.chunks
        .filter((c) => c.revisionId === selectedRev.id)
        .sort((a, b) => a.startUtf16 - b.startUtf16 || a.ordinal - b.ordinal)
        .map((c) => this.buildChunkView(state, c));

      return {
        source: this.buildSourceSummary(state, source),
        revision: selectedRev,
        revisions: revisions.map((r) => ({
          id: r.id,
          revisionNo: r.revisionNo,
          label: r.label,
          createdAt: r.createdAt,
          contentHash: r.contentHash,
          charCount: charCount(r.content),
        })),
        chunks,
      };
    });
  }

  async createChunk(input: ChunkInput): Promise<ChunkView> {
    return this.mutate((state) => {
      const rev = state.sourceRevisions.find(
        (r) => r.id === input.revisionId && r.sourceId === input.sourceId,
      );
      if (!rev) {
        throw new DomainError('revision_not_found', '找不到要锚定的资料版本。');
      }
      const quoteExact = input.quoteExact.trim();
      if (!quoteExact) {
        throw new DomainError('quote_empty', '选区文本不能为空。');
      }

      let startUtf16 = input.startUtf16;
      let endUtf16 = input.endUtf16;
      let prefix = input.prefix;
      let suffix = input.suffix;

      if (rev.content.slice(startUtf16, endUtf16) !== quoteExact) {
        const located = locateQuote(rev.content, quoteExact, {
          prefix: input.prefix,
          suffix: input.suffix,
          hintStart: input.startUtf16,
        });
        if (!located) {
          throw new DomainError('quote_not_found', '所选片段无法在原文中逐字定位。');
        }
        startUtf16 = located.startUtf16;
        endUtf16 = located.endUtf16;
        prefix = located.prefix;
        suffix = located.suffix;
      }

      const existing = state.chunks.find(
        (c) =>
          c.revisionId === input.revisionId &&
          c.startUtf16 === startUtf16 &&
          c.endUtf16 === endUtf16 &&
          c.quoteExact === quoteExact,
      );
      if (existing) {
        return this.buildChunkView(state, existing);
      }

      const maxOrdinal = state.chunks
        .filter((c) => c.revisionId === input.revisionId)
        .reduce((max, c) => Math.max(max, c.ordinal), 0);

      const chunk: ChunkRecord = {
        id: makeId('chk'),
        sourceId: input.sourceId,
        revisionId: input.revisionId,
        ordinal: maxOrdinal + 1,
        heading: input.heading ?? null,
        locator: input.locator ?? `第 ${maxOrdinal + 1} 处摘录`,
        quoteExact,
        prefix,
        suffix,
        startUtf16,
        endUtf16,
        createdAt: this.nowIso(),
      };
      state.chunks.push(chunk);
      return this.buildChunkView(state, chunk);
    });
  }

  /**
   * Deduplicated Marginalia annotations for (sourceId, revisionId).
   * Eliminates M*N Cartesian duplicates, historical cardRevision leaks, and archived card ghosts.
   */
  async listAnnotations(sourceId: string, revisionId: string): Promise<SourceAnnotation[]> {
    return this.readOnly((state) => {
      const chunks = state.chunks
        .filter((c) => c.sourceId === sourceId && c.revisionId === revisionId)
        .sort((a, b) => a.startUtf16 - b.startUtf16 || a.ordinal - b.ordinal);

      const activeCardsByRevId = new Map<string, CardRecord>();
      for (const card of state.cards) {
        if (card.archivedAt === null && card.currentRevisionId) {
          activeCardsByRevId.set(card.currentRevisionId, card);
        }
      }

      const out: SourceAnnotation[] = [];
      for (const chunk of chunks) {
        const linkedSessions = state.sessions
          .filter((s) => s.archivedAt === null && s.forkChunkId === chunk.id)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

        const seenSessionIds = new Set<string>();
        for (const session of linkedSessions) {
          if (seenSessionIds.has(session.id)) continue;
          seenSessionIds.add(session.id);
          out.push({
            chunkId: chunk.id,
            quoteExact: chunk.quoteExact,
            heading: chunk.heading,
            locator: chunk.locator,
            startUtf16: chunk.startUtf16,
            endUtf16: chunk.endUtf16,
            sessionId: session.id,
            sessionName: session.seedName,
            cardId: null,
            cardQuestion: null,
            kind: 'session',
          });
        }

        const seenCardIds = new Set<string>();
        for (const rev of state.cardRevisions) {
          if (rev.evidenceChunkId !== chunk.id) continue;
          const card = activeCardsByRevId.get(rev.id);
          if (!card || seenCardIds.has(card.id)) continue;
          seenCardIds.add(card.id);
          out.push({
            chunkId: chunk.id,
            quoteExact: chunk.quoteExact,
            heading: chunk.heading,
            locator: chunk.locator,
            startUtf16: chunk.startUtf16,
            endUtf16: chunk.endUtf16,
            sessionId: null,
            sessionName: null,
            cardId: card.id,
            cardQuestion: rev.question,
            kind: 'card',
          });
        }
      }
      return out;
    });
  }

  async createExternalFragment(text: string, note: string | null = null): Promise<SourceDetail> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new DomainError('content_required', '片段正文不能为空。');
    }
    const firstLine =
      trimmed
        .split(/\r?\n/)
        .map((line) => line.replace(/^#+\s*/, '').trim())
        .find((line) => line.length > 0) ?? '外部片段';
    const title = `外部片段 · ${truncateChars(firstLine, 22)}`;
    const resolvedNote = note?.trim()
      ? `外部片段 / ${note.trim()}`
      : '外部片段 / 来源未提供';
    return this.importSource({
      title,
      kind: 'external',
      text: trimmed,
      label: '外部片段',
      origin: 'external',
      note: resolvedNote,
    });
  }

  async deleteSource(sourceId: string): Promise<number> {
    return this.mutate((state) => {
      const source = state.sources.find((s) => s.id === sourceId);
      if (!source) {
        throw new DomainError('source_not_found', '找不到要删除的资料。');
      }
      const now = this.nowIso();
      const sourceChunkIds = new Set(
        state.chunks.filter((c) => c.sourceId === sourceId).map((c) => c.id),
      );
      const sourceConceptIds = new Set(
        state.concepts
          .filter((co) => co.sourceId === sourceId || (co.chunkId && sourceChunkIds.has(co.chunkId)))
          .map((co) => co.id),
      );

      let paused = 0;
      for (const card of state.cards) {
        if (card.status !== 'active' || card.archivedAt !== null) continue;
        const currentRev = state.cardRevisions.find((r) => r.id === card.currentRevisionId);
        const linkedByEvidence =
          currentRev?.evidenceChunkId !== null &&
          currentRev?.evidenceChunkId !== undefined &&
          sourceChunkIds.has(currentRev.evidenceChunkId);
        const linkedByConcept = sourceConceptIds.has(card.conceptId);
        if (linkedByEvidence || linkedByConcept) {
          card.status = 'paused';
          card.pausedReason = '来源已删除，等待重新定位';
          card.updatedAt = now;
          paused += 1;
        }
      }

      source.archivedAt = now;
      state.eventLog.push({
        id: makeId('evt'),
        kind: 'source_deleted',
        payload: { sourceId, pausedCards: paused },
        createdAt: now,
      });
      return paused;
    });
  }

  // ---------------- Sessions & Messages ----------------

  private buildSessionSummary(state: FoldDatabaseState, session: SessionRecord): SessionSummary {
    const msgs = state.messages
      .filter((m) => m.sessionId === session.id)
      .sort((a, b) => a.ordinal - b.ordinal);
    const last = msgs[msgs.length - 1];
    const forkCount = state.sessions.filter(
      (s) => s.archivedAt === null && s.parentId === session.id,
    ).length;
    return {
      id: session.id,
      parentId: session.parentId,
      seedName: session.seedName,
      kind: session.kind,
      intent: session.intent,
      depth: session.depth,
      forkChunkId: session.forkChunkId,
      forkMessageId: session.forkMessageId,
      forkExact: session.forkExact,
      parentAnchor: session.parentAnchor,
      conceptId: session.conceptId,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      archived: session.archivedAt !== null,
      messageCount: msgs.length,
      lastMessage: last ? truncateChars(last.content, 100) : null,
      forkCount,
    };
  }

  async listSessions(includeArchived = false): Promise<SessionSummary[]> {
    return this.readOnly((state) =>
      state.sessions
        .filter((s) => includeArchived || s.archivedAt === null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((s) => this.buildSessionSummary(state, s)),
    );
  }

  async createSession(input: SessionCreateInput): Promise<SessionDetail> {
    const sessionId = await this.mutate((state) => {
      const now = this.nowIso();
      let depth = 0;
      let forkExact: string | null = null;
      let conceptId: string | null = null;
      let parentAnchor: string | null = null;

      if (input.chunkId) {
        const chunk = state.chunks.find((c) => c.id === input.chunkId);
        if (!chunk) {
          throw new DomainError('chunk_not_found', '找不到分叉引用的原文片段。');
        }
        forkExact = chunk.quoteExact;
        const concept = state.concepts.find(
          (c) => c.archivedAt === null && c.chunkId === chunk.id,
        );
        if (concept) conceptId = concept.id;
      }

      if (input.parentId) {
        const parent = state.sessions.find((s) => s.id === input.parentId);
        if (!parent) {
          throw new DomainError('parent_session_not_found', '找不到父会话。');
        }
        if (parent.depth >= 3) {
          throw new DomainError(
            'fork_depth_limit',
            '分叉深度最多三层。请另起一个主题，而不是继续向下分叉。',
          );
        }
        if (input.forkMessageId) {
          const msg = state.messages.find(
            (m) => m.id === input.forkMessageId && m.sessionId === parent.id,
          );
          if (!msg) {
            throw new DomainError('fork_message_not_found', '要分叉的消息不属于父会话。');
          }
          parentAnchor = truncateChars(msg.content, 90);
        }
        depth = parent.depth + 1;
      }

      const id = makeId('ses');
      const session: SessionRecord = {
        id,
        parentId: input.parentId ?? null,
        forkMessageId: input.forkMessageId ?? null,
        forkChunkId: input.chunkId ?? null,
        forkExact,
        seedName:
          input.name?.trim() ||
          (forkExact ? `分叉 · ${truncateChars(forkExact, 16)}` : '新学习线索'),
        conceptId,
        kind: input.kind ?? (input.parentId ? 'fork' : 'root'),
        intent: input.intent ?? 'unspecified',
        summary: null,
        depth,
        parentAnchor,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      state.sessions.push(session);
      state.onboarded = true;
      state.study.onboarded = true;
      return id;
    });

    return this.getSession(sessionId);
  }

  async getSession(sessionId: string): Promise<SessionDetail> {
    return this.readOnly((state) => {
      const session = state.sessions.find((s) => s.id === sessionId);
      if (!session) {
        throw new DomainError('session_not_found', '找不到这条学习线索。');
      }
      const messages: MessageView[] = state.messages
        .filter((m) => m.sessionId === sessionId)
        .sort((a, b) => a.ordinal - b.ordinal);
      const parentRecord = session.parentId
        ? state.sessions.find((s) => s.id === session.parentId)
        : undefined;
      const chunkRecord = session.forkChunkId
        ? state.chunks.find((c) => c.id === session.forkChunkId)
        : undefined;
      const sourceRecord = chunkRecord
        ? state.sources.find((s) => s.id === chunkRecord.sourceId)
        : undefined;
      const drafts = state.cards
        .filter((c) => c.sessionId === sessionId && c.archivedAt === null)
        .map((c) => this.buildCardSummary(state, c));

      return {
        session: this.buildSessionSummary(state, session),
        messages,
        parent: parentRecord ? this.buildSessionSummary(state, parentRecord) : null,
        chunk: chunkRecord ? this.buildChunkView(state, chunkRecord) : null,
        source: sourceRecord ? this.buildSourceSummary(state, sourceRecord) : null,
        drafts,
      };
    });
  }

  async appendChatTurn(
    sessionId: string,
    userContent: string,
  ): Promise<{ userMessage: MessageView; assistantMessage: MessageView }> {
    const trimmed = userContent.trim();
    if (!trimmed) {
      throw new DomainError('empty_message', '消息内容不能为空。');
    }
    return this.mutate((state) => {
      const session = state.sessions.find((s) => s.id === sessionId);
      if (!session) {
        throw new DomainError('session_not_found', '找不到这条学习线索。');
      }
      const now = this.nowIso();
      const maxOrdinal = state.messages
        .filter((m) => m.sessionId === sessionId)
        .reduce((max, m) => Math.max(max, m.ordinal), 0);

      const userMessage: MessageRecord = {
        id: makeId('msg'),
        sessionId,
        ordinal: maxOrdinal + 1,
        role: 'user',
        content: trimmed,
        status: 'complete',
        error: null,
        cites: [],
        meta: {},
        createdAt: now,
      };
      const assistantMessage: MessageRecord = {
        id: makeId('msg'),
        sessionId,
        ordinal: maxOrdinal + 2,
        role: 'assistant',
        content: '',
        status: 'streaming',
        error: null,
        cites: session.forkChunkId ? [session.forkChunkId] : [],
        meta: {},
        createdAt: now,
      };
      state.messages.push(userMessage, assistantMessage);
      session.updatedAt = now;
      return { userMessage, assistantMessage };
    });
  }

  async updateAssistantMessage(
    messageId: string,
    patch: {
      content?: string;
      status?: MessageRecord['status'];
      error?: string | null;
      meta?: Record<string, unknown>;
    },
  ): Promise<MessageView> {
    return this.mutate((state) => {
      const msg = state.messages.find((m) => m.id === messageId);
      if (!msg) {
        throw new DomainError('message_not_found', '找不到对应消息。');
      }
      if (patch.content !== undefined) msg.content = patch.content;
      if (patch.status !== undefined) msg.status = patch.status;
      if (patch.error !== undefined) msg.error = patch.error;
      if (patch.meta !== undefined) msg.meta = { ...msg.meta, ...patch.meta };
      const session = state.sessions.find((s) => s.id === msg.sessionId);
      if (session) {
        session.updatedAt = this.nowIso();
        if (patch.status === 'complete' && msg.content.trim()) {
          session.summary = truncateChars(msg.content.trim(), 120);
        }
      }
      return { ...msg };
    });
  }

  async setSessionIntent(
    sessionId: string,
    intent: SessionRecord['intent'],
  ): Promise<SessionSummary> {
    return this.mutate((state) => {
      const session = state.sessions.find((s) => s.id === sessionId);
      if (!session) {
        throw new DomainError('session_not_found', '找不到这条学习线索。');
      }
      session.intent = intent;
      session.updatedAt = this.nowIso();
      return this.buildSessionSummary(state, session);
    });
  }

  async archiveSession(sessionId: string): Promise<BooleanResult> {
    return this.mutate((state) => {
      const session = state.sessions.find((s) => s.id === sessionId);
      if (!session) {
        throw new DomainError('session_not_found', '找不到这条学习线索。');
      }
      const changed = session.archivedAt === null;
      session.archivedAt = this.nowIso();
      session.updatedAt = session.archivedAt;
      return { ok: true, changed };
    });
  }

  // ---------------- Cards, Concepts & Revisions ----------------

  private buildConceptView(concept: ConceptRecord): ConceptView {
    return {
      id: concept.id,
      name: concept.name,
      sourceId: concept.sourceId,
      chunkId: concept.chunkId,
      origin: concept.origin,
      state: concept.state,
      ease: concept.ease,
      intervalDays: concept.intervalDays,
      reps: concept.reps,
      lapses: concept.lapses,
      dueOn: concept.dueOn,
      lastReviewedAt: concept.lastReviewedAt,
      scheduler: concept.scheduler,
      createdAt: concept.createdAt,
      archived: concept.archivedAt !== null,
    };
  }

  private buildIntervalPreviews(concept: ConceptRecord, today: string) {
    return previewScheduleGrades(
      {
        ease: concept.ease,
        intervalDays: concept.intervalDays,
        reps: concept.reps,
        lapses: concept.lapses,
        state: concept.state,
        dueOn: concept.dueOn,
      },
      today,
    );
  }

  private buildCardSummary(
    state: FoldDatabaseState,
    card: CardRecord,
    lookup?: {
      concepts: ReadonlyMap<string, ConceptRecord>;
      revisions: ReadonlyMap<string, CardRevisionRecord>;
    },
  ): CardSummary {
    const concept = lookup ? lookup.concepts.get(card.conceptId) : state.concepts.find((c) => c.id === card.conceptId);
    const rev = card.currentRevisionId
      ? lookup ? lookup.revisions.get(card.currentRevisionId) : state.cardRevisions.find((r) => r.id === card.currentRevisionId)
      : undefined;
    const chunk = rev?.evidenceChunkId
      ? state.chunks.find((c) => c.id === rev.evidenceChunkId)
      : undefined;
    const source = chunk
      ? state.sources.find((s) => s.id === chunk.sourceId)
      : concept?.sourceId
        ? state.sources.find((s) => s.id === concept.sourceId)
        : undefined;

    return {
      id: card.id,
      conceptId: card.conceptId,
      conceptName: concept?.name ?? '未命名概念',
      kind: card.kind,
      status: card.status,
      mode: card.mode,
      question: rev?.question ?? '',
      answerPreview: rev ? truncateChars(rev.answer, 120) : '',
      exerciseOrigin: rev?.exerciseOrigin ?? 'unspecified',
      evidenceExcerpt: rev?.evidenceExcerpt ?? '',
      sourceId: source?.id ?? null,
      sourceTitle: source?.title ?? null,
      revisionId: rev?.id ?? null,
      updatedAt: card.updatedAt,
      dueOn: concept?.dueOn ?? null,
      pausedReason: card.pausedReason,
      reps: concept?.reps ?? 0,
      lapses: concept?.lapses ?? 0,
      tags: normalizeTags(card.tags),
      mistakeNote: card.mistakeNote ?? null,
    };
  }

  private buildCardDetail(state: FoldDatabaseState, card: CardRecord): CardDetail {
    const concept = state.concepts.find((c) => c.id === card.conceptId);
    if (!concept) {
      throw new DomainError('concept_not_found', '找不到卡片所属的概念。');
    }
    const revisions = state.cardRevisions
      .filter((r) => r.cardId === card.id)
      .sort((a, b) => b.revisionNo - a.revisionNo);
    const currentRev = revisions.find((r) => r.id === card.currentRevisionId) ?? revisions[0];
    const evidenceChunk = currentRev?.evidenceChunkId
      ? state.chunks.find((c) => c.id === currentRev.evidenceChunkId)
      : undefined;

    return {
      summary: this.buildCardSummary(state, card),
      concept: this.buildConceptView(concept),
      revisions,
      evidence: evidenceChunk ? this.buildChunkView(state, evidenceChunk) : null,
      tags: normalizeTags(card.tags),
      mistakeNote: card.mistakeNote ?? null,
    };
  }

  async listCards(status?: string): Promise<CardSummary[]> {
    return this.readOnly((state) =>
      state.cards
        .filter((c) => {
          if (!status || status === 'all') return true;
          return c.status === status;
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((c) => this.buildCardSummary(state, c)),
    );
  }

  async batchCreateCards(
    items: BatchParsedCard[],
    options: { autoAccept?: boolean; mode?: CardMode; defaultTags?: string[] } = {},
  ): Promise<BatchImportResult> {
    return this.mutate((state) => {
      if (items.length === 0) {
        throw new DomainError('empty_batch', '批量导入至少需要一张有效卡片。');
      }
      const now = this.nowIso();
      const autoAccepted = options.autoAccept === true;
      const mode = options.mode ?? 'self';
      const created: CardRecord[] = [];
      const conceptsByName = new Map<string, ConceptRecord>();
      for (const concept of state.concepts) {
        const key = concept.name.trim();
        if (concept.archivedAt === null && concept.sourceId === null && !conceptsByName.has(key)) {
          conceptsByName.set(key, concept);
        }
      }
      for (const item of items) {
        const conceptName = item.conceptName.trim() || Array.from(item.question.trim()).slice(0, 48).join('');
        const validated = validateCardDraft({
          conceptName,
          question: item.question,
          answer: item.answer,
          mode,
          exerciseOrigin: 'unspecified',
          evidenceExcerpt: '',
          chunk: null,
        });
        let concept = conceptsByName.get(validated.conceptName);
        if (!concept) {
          concept = {
            id: makeId('con'),
            sourceId: null,
            chunkId: null,
            name: validated.conceptName,
            origin: 'batch_import',
            ...defaultScheduleState(),
            lastReviewedAt: null,
            scheduler: SCHEDULER_ID,
            createdAt: now,
            archivedAt: null,
          };
          state.concepts.push(concept);
          conceptsByName.set(validated.conceptName, concept);
        }
        const cardId = makeId('crd');
        const revisionId = makeId('crv');
        const card: CardRecord = {
          id: cardId,
          conceptId: concept.id,
          sessionId: null,
          kind: 'recall',
          status: autoAccepted ? 'active' : 'draft',
          mode,
          currentRevisionId: revisionId,
          pausedReason: null,
          tags: normalizeTags([...(item.tags ?? []), ...(options.defaultTags ?? [])]),
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        };
        const revision: CardRevisionRecord = {
          id: revisionId,
          cardId,
          revisionNo: 1,
          question: validated.question,
          answer: validated.answer,
          evidenceChunkId: null,
          evidenceExcerpt: '',
          exerciseOrigin: 'unspecified',
          originNote: '批量导入',
          createdAt: now,
        };
        state.cards.push(card);
        state.cardRevisions.push(revision);
        created.push(card);
      }
      state.onboarded = true;
      state.study.onboarded = true;
      const lookup = {
        concepts: new Map(state.concepts.map((concept) => [concept.id, concept])),
        revisions: new Map(state.cardRevisions.map((revision) => [revision.id, revision])),
      };
      return {
        createdCount: created.length,
        autoAccepted,
        cards: created.map((card) => this.buildCardSummary(state, card, lookup)),
      };
    });
  }

  async batchAcceptDrafts(cardIds?: string[]): Promise<{ acceptedCount: number }> {
    return this.mutate((state) => {
      const filter = cardIds ? new Set(cardIds) : null;
      let acceptedCount = 0;
      const now = this.nowIso();
      for (const card of state.cards) {
        if (
          card.archivedAt !== null ||
          card.status !== 'draft' ||
          (filter !== null && !filter.has(card.id))
        ) {
          continue;
        }
        card.status = 'active';
        card.pausedReason = null;
        card.updatedAt = now;
        acceptedCount += 1;
      }
      return { acceptedCount };
    });
  }

  async extractDraftCardsFromSource(
    sourceId: string,
    revisionId?: string | null,
  ): Promise<ExtractCardsResult> {
    return this.mutate((state) => {
      const source = state.sources.find((item) => item.id === sourceId && item.archivedAt === null);
      if (!source) throw new DomainError('source_not_found', '找不到可用的原文来源。');
      const revisions = state.sourceRevisions
        .filter((revision) => revision.sourceId === sourceId)
        .sort((left, right) => right.revisionNo - left.revisionNo);
      const revision = revisionId
        ? revisions.find((item) => item.id === revisionId)
        : revisions[0];
      if (!revision) throw new DomainError('revision_not_found', '找不到指定的原文修订。');

      const candidates = extractCardsFromMarkdownSource(revision.content, source.title);
      const cardsForSource = state.cards.filter((card) => {
        if (card.archivedAt !== null || card.status === 'archived') return false;
        const concept = state.concepts.find((item) => item.id === card.conceptId);
        const currentRevision = state.cardRevisions.find((item) => item.id === card.currentRevisionId);
        const chunk = currentRevision?.evidenceChunkId
          ? state.chunks.find((item) => item.id === currentRevision.evidenceChunkId)
          : undefined;
        return concept?.sourceId === sourceId || chunk?.sourceId === sourceId;
      });
      const existingQuestions = new Set(
        cardsForSource
          .map((card) => state.cardRevisions.find((item) => item.id === card.currentRevisionId)?.question)
          .filter((question): question is string => Boolean(question))
          .map((question) => question.replace(/\s+/g, '').toLocaleLowerCase()),
      );

      let skippedDuplicates = 0;
      const created: CardRecord[] = [];
      const now = this.nowIso();
      let ordinal = state.chunks
        .filter((chunk) => chunk.revisionId === revision.id)
        .reduce((max, chunk) => Math.max(max, chunk.ordinal), 0);
      for (const candidate of candidates) {
        const questionKey = candidate.question.replace(/\s+/g, '').toLocaleLowerCase();
        if (existingQuestions.has(questionKey)) {
          skippedDuplicates += 1;
          continue;
        }
        existingQuestions.add(questionKey);
        const chunkId = makeId('chk');
        const chunk: ChunkRecord = {
          id: chunkId,
          sourceId,
          revisionId: revision.id,
          ordinal: ++ordinal,
          heading: candidate.heading,
          locator: candidate.locator,
          quoteExact: candidate.quoteExact,
          prefix: candidate.prefix,
          suffix: candidate.suffix,
          startUtf16: candidate.startUtf16,
          endUtf16: candidate.endUtf16,
          createdAt: now,
        };
        state.chunks.push(chunk);
        let concept = state.concepts.find(
          (item) =>
            item.archivedAt === null &&
            item.sourceId === sourceId &&
            item.name === candidate.conceptName,
        );
        if (!concept) {
          concept = {
            id: makeId('con'),
            sourceId,
            chunkId,
            name: candidate.conceptName,
            origin: 'source_extraction',
            ...defaultScheduleState(),
            lastReviewedAt: null,
            scheduler: SCHEDULER_ID,
            createdAt: now,
            archivedAt: null,
          };
          state.concepts.push(concept);
        }
        const cardId = makeId('crd');
        const cardRevisionId = makeId('crv');
        const card: CardRecord = {
          id: cardId,
          conceptId: concept.id,
          sessionId: null,
          kind: 'recall',
          status: 'draft',
          mode: 'self',
          currentRevisionId: cardRevisionId,
          pausedReason: null,
          tags: [],
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        };
        const cardRevision: CardRevisionRecord = {
          id: cardRevisionId,
          cardId,
          revisionNo: 1,
          question: candidate.question,
          answer: candidate.answer,
          evidenceChunkId: chunkId,
          evidenceExcerpt: candidate.quoteExact,
          exerciseOrigin: 'adapted',
          originNote: '从原文智能拆卡 · 待确认',
          createdAt: now,
        };
        state.cards.push(card);
        state.cardRevisions.push(cardRevision);
        created.push(card);
      }
      state.onboarded = true;
      state.study.onboarded = true;
      return {
        createdCount: created.length,
        skippedDuplicates,
        cards: created.map((card) => this.buildCardSummary(state, card)),
      };
    });
  }

  async getLearningInsights(): Promise<LearningInsights> {
    return this.readOnly((state) =>
      computeLearningInsights(
        state.concepts, state.cards, state.sources, this.todayKey(state), state.reviews, state.attempts,
        state.study.timezone,
      ),
    );
  }

  async listMistakes(filter?: {
    tag?: string | null;
    reason?: 'all' | 'lapses' | 'wrong';
  }): Promise<MistakeEntry[]> {
    return this.readOnly((state) => buildMistakeEntries({
      cards: state.cards,
      revisions: state.cardRevisions,
      concepts: state.concepts,
      sources: state.sources,
      attempts: state.attempts,
      filter,
    }));
  }

  async listPracticeCards(scope: PracticeScope = { kind: 'all' }): Promise<PracticeCardItem[]> {
    return this.readOnly((state) => {
      const items = state.cards.flatMap((card) => {
        if (card.archivedAt !== null || card.status !== 'active') return [];
        const concept = state.concepts.find((item) => item.id === card.conceptId);
        if (!concept || concept.archivedAt !== null) return [];
        if (scope.kind === 'weak' && concept.state !== 'relearning' && concept.lapses < 2) return [];
        const revision = state.cardRevisions.find((item) => item.id === card.currentRevisionId);
        if (!revision) return [];
        const chunk = revision.evidenceChunkId
          ? state.chunks.find((item) => item.id === revision.evidenceChunkId)
          : undefined;
        const sourceId = chunk?.sourceId ?? concept.sourceId;
        const source = sourceId ? state.sources.find((item) => item.id === sourceId) : undefined;
        if (scope.kind === 'source' && sourceId !== (scope.sourceId ?? null)) return [];
        const tags = normalizeTags(card.tags);
        const scopeTag = normalizeTags(scope.tag ? [scope.tag] : [])[0];
        if (scope.kind === 'tag' && (!scopeTag || !tags.includes(scopeTag))) return [];
        return [{
          cardId: card.id,
          conceptId: concept.id,
          conceptName: concept.name,
          question: revision.question,
          answer: revision.answer,
          evidenceExcerpt: revision.evidenceExcerpt,
          sourceTitle: source?.title ?? null,
          sourceId: source?.id ?? null,
          lapses: concept.lapses,
          state: concept.state,
          dueOn: concept.dueOn,
          tags,
        }];
      });
      if (scope.shuffle) {
        for (let index = items.length - 1; index > 0; index -= 1) {
          const swapIndex = Math.floor(Math.random() * (index + 1));
          [items[index], items[swapIndex]] = [items[swapIndex], items[index]];
        }
      }
      return items;
    });
  }

  async getCardDetail(cardId: string): Promise<CardDetail> {
    return this.readOnly((state) => {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new DomainError('card_not_found', '找不到这张卡片。');
      }
      return this.buildCardDetail(state, card);
    });
  }

  async createCardDraft(input: CardDraftInput): Promise<CardDetail> {
    const cardId = await this.mutate((state) => {
      const chunk = input.evidenceChunkId
        ? state.chunks.find((c) => c.id === input.evidenceChunkId) ?? null
        : null;
      if (input.evidenceChunkId && !chunk) {
        throw new DomainError('chunk_not_found', '找不到引用的原文片段。');
      }
      const validated = validateCardDraft({
        conceptName: input.conceptName,
        question: input.question,
        answer: input.answer,
        mode: input.mode,
        exerciseOrigin: input.exerciseOrigin,
        evidenceExcerpt: input.evidenceExcerpt,
        chunk,
      });

      const now = this.nowIso();
      const sourceId = chunk?.sourceId ?? null;
      let concept = state.concepts.find(
        (c) =>
          c.archivedAt === null &&
          c.name === validated.conceptName &&
          c.sourceId === sourceId,
      );
      if (!concept) {
        concept = {
          id: makeId('con'),
          sourceId,
          chunkId: chunk?.id ?? null,
          name: validated.conceptName,
          origin: 'user_selected',
          ...defaultScheduleState(),
          lastReviewedAt: null,
          scheduler: SCHEDULER_ID,
          createdAt: now,
          archivedAt: null,
        };
        state.concepts.push(concept);
      }

      const cardId = makeId('crd');
      const revId = makeId('crv');
      const card: CardRecord = {
        id: cardId,
        conceptId: concept.id,
        sessionId: input.sessionId,
        kind: 'recall',
        status: 'draft',
        mode: validated.mode,
        currentRevisionId: revId,
        pausedReason: null,
        tags: normalizeTags(input.tags),
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      const revision: CardRevisionRecord = {
        id: revId,
        cardId,
        revisionNo: 1,
        question: validated.question,
        answer: validated.answer,
        evidenceChunkId: validated.evidenceChunkId,
        evidenceExcerpt: validated.evidenceExcerpt,
        exerciseOrigin: validated.origin,
        originNote: input.originNote,
        createdAt: now,
      };
      state.cards.push(card);
      state.cardRevisions.push(revision);

      if (input.sessionId) {
        const session = state.sessions.find((s) => s.id === input.sessionId);
        if (session) {
          session.conceptId = concept.id;
          session.updatedAt = now;
        }
      }
      state.onboarded = true;
      state.study.onboarded = true;
      state.eventLog.push({
        id: makeId('evt'),
        kind: 'card_drafted',
        payload: { cardId, origin: validated.origin, mode: validated.mode },
        createdAt: now,
      });
      return cardId;
    });

    return this.getCardDetail(cardId);
  }

  async updateCard(cardId: string, input: CardRevisionInput): Promise<CardUpdateResult> {
    return this.mutate((state) => {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new DomainError('card_not_found', '找不到这张卡片。');
      }
      if (card.status === 'archived') {
        throw new DomainError('card_archived', '已归档的卡片不能编辑。');
      }
      const question = input.question.trim();
      const answer = input.answer.trim();
      if (!question || !answer) {
        throw new DomainError('card_incomplete', '问题与答案都不能为空。');
      }
      if (charCount(question) > 500 || charCount(answer) > 4000) {
        throw new DomainError('card_too_long', '题目或答案过长。');
      }
      const chunk = input.evidenceChunkId
        ? state.chunks.find((c) => c.id === input.evidenceChunkId) ?? null
        : null;
      if (input.evidenceChunkId && !chunk) {
        throw new DomainError('chunk_not_found', '找不到引用的原文片段。');
      }

      const resolved = validateOriginAndEvidence({
        origin: input.exerciseOrigin,
        mode: card.mode,
        question,
        chunk,
        rawExcerpt: input.evidenceExcerpt,
      });

      const oldRev = state.cardRevisions.find((r) => r.id === card.currentRevisionId);
      if (!oldRev) {
        throw new DomainError('revision_not_found', '卡片没有可编辑的修订。');
      }
      const { semanticChange, needsScheduleDecision } = diffCardRevision(
        oldRev,
        { question, answer },
        card.status,
      );

      const now = this.nowIso();
      if (card.status === 'draft') {
        oldRev.question = question;
        oldRev.answer = answer;
        oldRev.evidenceChunkId = resolved.evidenceChunkId;
        oldRev.evidenceExcerpt = resolved.evidenceExcerpt;
        oldRev.exerciseOrigin = resolved.origin;
        oldRev.originNote = input.originNote;
      } else {
        const nextRevNo =
          state.cardRevisions
            .filter((r) => r.cardId === card.id)
            .reduce((max, r) => Math.max(max, r.revisionNo), 0) + 1;
        const newRevId = makeId('crv');
        state.cardRevisions.push({
          id: newRevId,
          cardId: card.id,
          revisionNo: nextRevNo,
          question,
          answer,
          evidenceChunkId: resolved.evidenceChunkId,
          evidenceExcerpt: resolved.evidenceExcerpt,
          exerciseOrigin: resolved.origin,
          originNote: input.originNote,
          createdAt: now,
        });
        card.currentRevisionId = newRevId;
        if (needsScheduleDecision) {
          card.status = 'paused';
          card.pausedReason = '修订待确认：保留原排期，或重置该概念排期';
        }
      }
      card.updatedAt = now;
      state.eventLog.push({
        id: makeId('evt'),
        kind: 'card_edited',
        payload: { cardId, semanticChange, needsDecision: needsScheduleDecision },
        createdAt: now,
      });

      return {
        card: this.buildCardDetail(state, card),
        semanticChange,
        needsScheduleDecision,
      };
    });
  }

  async acceptCard(cardId: string): Promise<CardDetail> {
    return this.mutate((state) => {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new DomainError('card_not_found', '找不到这张卡片。');
      }
      const rev = state.cardRevisions.find((r) => r.id === card.currentRevisionId);
      const chunk = rev?.evidenceChunkId
        ? state.chunks.find((c) => c.id === rev.evidenceChunkId)
        : undefined;
      const source = chunk ? state.sources.find((s) => s.id === chunk.sourceId) : undefined;
      const sourceArchived = Boolean(source && source.archivedAt !== null);
      assertCanAcceptCard(card, sourceArchived);

      card.status = 'active';
      card.pausedReason = null;
      card.updatedAt = this.nowIso();
      return this.buildCardDetail(state, card);
    });
  }

  async resolveCardRevision(cardId: string, decision: string): Promise<CardDetail> {
    return this.mutate((state) => {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new DomainError('card_not_found', '找不到这张卡片。');
      }
      const validDecision = assertCanResolveRevision(card, decision);
      const now = this.nowIso();
      if (validDecision === 'reset') {
        const concept = state.concepts.find((c) => c.id === card.conceptId);
        if (concept) {
          const resetState = defaultScheduleState();
          concept.state = resetState.state;
          concept.ease = resetState.ease;
          concept.intervalDays = resetState.intervalDays;
          concept.reps = resetState.reps;
          concept.lapses = resetState.lapses;
          concept.dueOn = resetState.dueOn;
          concept.lastReviewedAt = null;
        }
      }
      card.status = 'active';
      card.pausedReason = null;
      card.updatedAt = now;
      return this.buildCardDetail(state, card);
    });
  }

  async pauseCard(cardId: string, reason?: string | null): Promise<CardDetail> {
    return this.mutate((state) => {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new DomainError('card_not_found', '找不到这张卡片。');
      }
      assertCanPauseCard(card);
      card.status = 'paused';
      card.pausedReason = reason?.trim() || '手动暂停';
      card.updatedAt = this.nowIso();
      return this.buildCardDetail(state, card);
    });
  }

  async archiveCard(cardId: string): Promise<CardDetail> {
    return this.mutate((state) => {
      const card = state.cards.find((c) => c.id === cardId);
      if (!card) {
        throw new DomainError('card_not_found', '找不到这张卡片。');
      }
      assertCanArchiveCard(card);
      const now = this.nowIso();
      card.status = 'archived';
      card.archivedAt = now;
      card.updatedAt = now;
      return this.buildCardDetail(state, card);
    });
  }

  async listTags(): Promise<TagCount[]> {
    return this.readOnly((state) => {
      const counts = new Map<string, number>();
      for (const card of state.cards) {
        if (card.archivedAt !== null || card.status === 'archived') continue;
        for (const tag of normalizeTags(card.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return Array.from(counts, ([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
    });
  }

  async updateCardTags(cardId: string, tags: string[]): Promise<CardDetail> {
    return this.mutate((state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw new DomainError('card_not_found', '找不到这张卡片。');
      card.tags = normalizeTags(tags);
      card.updatedAt = this.nowIso();
      return this.buildCardDetail(state, card);
    });
  }

  async updateCardMistakeNote(cardId: string, note: string | null): Promise<CardDetail> {
    return this.mutate((state) => {
      const card = state.cards.find((item) => item.id === cardId);
      if (!card) throw new DomainError('card_not_found', '找不到这张卡片。');
      card.mistakeNote = note;
      card.updatedAt = this.nowIso();
      return this.buildCardDetail(state, card);
    });
  }

  async bulkUpdateCards(
    cardIds: string[],
    action: BulkCardAction,
    payload?: { tag?: string },
  ): Promise<BulkCardActionResult> {
    return this.mutate((state) => {
      const ids = Array.from(new Set(cardIds));
      const now = this.nowIso();
      const tag = normalizeTags(payload?.tag ? [payload.tag] : [])[0];
      let affectedCount = 0;
      let skippedCount = 0;
      for (const id of ids) {
        const card = state.cards.find((item) => item.id === id);
        if (!card || card.archivedAt !== null || card.status === 'archived') {
          skippedCount += 1;
          continue;
        }
        let changed = false;
        if (action === 'accept' && card.status === 'draft' && card.currentRevisionId) {
          const revision = state.cardRevisions.find((item) => item.id === card.currentRevisionId);
          const chunk = revision?.evidenceChunkId
            ? state.chunks.find((item) => item.id === revision.evidenceChunkId)
            : undefined;
          const source = chunk ? state.sources.find((item) => item.id === chunk.sourceId) : undefined;
          if (!source || source.archivedAt === null) {
            card.status = 'active';
            card.pausedReason = null;
            changed = true;
          }
        } else if (action === 'pause' && (card.status === 'active' || card.status === 'draft')) {
          card.status = 'paused';
          card.pausedReason = '手动批量暂停';
          changed = true;
        } else if (action === 'resume' && card.status === 'paused') {
          if (!card.pausedReason?.includes('修订') && !card.pausedReason?.includes('来源')) {
            card.status = 'active';
            card.pausedReason = null;
            changed = true;
          }
        } else if (action === 'archive') {
          card.status = 'archived';
          card.archivedAt = now;
          changed = true;
        } else if (action === 'addTag' && tag) {
          const current = normalizeTags(card.tags);
          const next = normalizeTags([...current, tag]);
          if (next.length !== current.length || next.some((value, index) => value !== current[index])) {
            card.tags = next;
            changed = true;
          }
        }
        if (changed) {
          card.updatedAt = now;
          affectedCount += 1;
        } else {
          skippedCount += 1;
        }
      }
      return { affectedCount, skippedCount };
    });
  }

  // ---------------- Guided Study (Unified on Source + Concept + Card + Attempt) ----------------

  async createGuidedLesson(params: {
    topic: string;
    sources: GuidedSource[];
    lesson: PreparedLesson;
  }): Promise<GuidedRun> {
    await this.mutate((state) => {
      const now = this.nowIso();
      const primary = params.sources[0];
      if (!primary) {
        throw new DomainError('guided_no_sources', '没有可用资料，无法创建课程。');
      }

      const sourceOrigin: SourceOrigin =
        primary.id === 'custom-user-source' ? 'guided_custom' : 'guided_catalog';
      const sourceId = makeId('src');
      const revisionId = makeId('rev');

      const sourceRecord: SourceRecord = {
        id: sourceId,
        title: primary.title,
        kind: sourceOrigin === 'guided_custom' ? 'txt' : 'md',
        origin: sourceOrigin,
        trustTier: sourceOrigin === 'guided_catalog' ? 1 : 2,
        note: `${primary.publisher} · ${primary.license}`,
        externalMeta: {
          catalogId: primary.id,
          publisher: primary.publisher,
          url: primary.url,
          license: primary.license,
          scope: primary.scope,
        },
        createdAt: now,
        lastReadAt: now,
        archivedAt: null,
      };
      const sourceRevision: SourceRevisionRecord = {
        id: revisionId,
        sourceId,
        revisionNo: 1,
        content: primary.text,
        contentHash: sha256Hex(primary.text),
        label: '导学来源',
        createdAt: now,
      };
      state.sources.push(sourceRecord);
      state.sourceRevisions.push(sourceRevision);

      const blocks = splitSourceBlocks(primary.text);
      const baseChunks: ChunkRecord[] = blocks.map((b) => {
        const around = contextAround(primary.text, b.start, b.end);
        return {
          id: makeId('chk'),
          sourceId,
          revisionId,
          ordinal: b.ordinal,
          heading: b.heading,
          locator: b.locator,
          quoteExact: b.text,
          prefix: around.prefix,
          suffix: around.suffix,
          startUtf16: b.start,
          endUtf16: b.end,
          createdAt: now,
        };
      });
      state.chunks.push(...baseChunks);

      const lessonId = makeId('les');
      const cardIds: string[] = [];
      const attemptIds: string[] = [];
      const today = this.todayKey(state);

      params.lesson.items.forEach((item, position) => {
        const located = locateQuote(primary.text, item.quote);
        let chunk = baseChunks.find((c) => c.quoteExact.includes(item.quote));
        if (!chunk) {
          const startUtf16 = located?.startUtf16 ?? 0;
          const endUtf16 = located?.endUtf16 ?? item.quote.length;
          const around = located
            ? { prefix: located.prefix, suffix: located.suffix }
            : contextAround(primary.text, startUtf16, endUtf16);
          chunk = {
            id: makeId('chk'),
            sourceId,
            revisionId,
            ordinal: baseChunks.length + position + 1,
            heading: primary.scope,
            locator: `导学摘录 ${position + 1}`,
            quoteExact: item.quote,
            prefix: around.prefix,
            suffix: around.suffix,
            startUtf16,
            endUtf16,
            createdAt: now,
          };
          baseChunks.push(chunk);
          state.chunks.push(chunk);
        }

        const conceptId = makeId('con');
        const concept: ConceptRecord = {
          id: conceptId,
          sourceId,
          chunkId: chunk.id,
          name: `${params.lesson.title} · 第 ${position + 1} 节`,
          origin: 'guided_lesson',
          ...defaultScheduleState(),
          lastReviewedAt: null,
          scheduler: SCHEDULER_ID,
          createdAt: now,
          archivedAt: null,
        };
        state.concepts.push(concept);

        const cardId = makeId('crd');
        const cardRevId = makeId('crv');
        const card: CardRecord = {
          id: cardId,
          conceptId,
          sessionId: null,
          kind: 'guided',
          status: 'active',
          mode: 'self',
          currentRevisionId: cardRevId,
          pausedReason: null,
          tags: [],
          guidedMeta: {
            lessonId,
            position,
            explanation: item.explanation,
            example: item.example,
            correction: item.correction,
            sourceId: primary.id,
          },
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        };
        const cardRevision: CardRevisionRecord = {
          id: cardRevId,
          cardId,
          revisionNo: 1,
          question: item.question,
          answer: item.answer,
          evidenceChunkId: chunk.id,
          evidenceExcerpt: item.quote,
          exerciseOrigin: 'generated',
          originNote: `导学课程：${params.lesson.title}`,
          createdAt: now,
        };
        state.cards.push(card);
        state.cardRevisions.push(cardRevision);
        cardIds.push(cardId);

        const attemptId = makeId('gat');
        const attempt: AttemptRecord = {
          id: attemptId,
          assignmentId: null,
          conceptId,
          cardId,
          revisionId: cardRevId,
          frozenRevision: { ...cardRevision },
          localDate: today,
          firstAnswer: '',
          draft: '',
          hintUsed: false,
          hintText: null,
          practiceAnswers: [],
          feedback: null,
          verdict: null,
          suggestedGrade: null,
          feedbackMode: 'self',
          aiError: null,
          status: 'awaiting',
          isDemo: state.study.demoMode,
          startedAt: '', // Empty until user enters 'question' stage
          answeredAt: null,
          feedbackAt: null,
          confirmedAt: null,
          latencyMs: null,
        };
        state.attempts.push(attempt);
        attemptIds.push(attemptId);
      });

      const lessonRecord: GuidedLessonRecord = {
        id: lessonId,
        topic: params.topic,
        title: params.lesson.title,
        overview: params.lesson.overview,
        sourceId,
        revisionId,
        cardIds,
        rounds: [
          {
            roundNo: 1,
            attemptIds,
            startedAt: now,
          },
        ],
        createdAt: now,
        resetAt: null,
      };
      state.guidedLessons.push(lessonRecord);
      state.onboarded = true;
      state.study.onboarded = true;
      state.studyDraft = '';
    });

    const run = await this.getGuidedRun();
    if (!run) {
      throw new DomainError('study_changed', '创建课程后未能加载学习进度。');
    }
    return run;
  }

  private projectGuidedRun(state: FoldDatabaseState): GuidedRun | null {
    const activeLesson = [...state.guidedLessons]
      .reverse()
      .find((l) => l.resetAt === null);
    if (!activeLesson) return null;

    const latestRound = activeLesson.rounds[activeLesson.rounds.length - 1];
    if (!latestRound) return null;

    const roundAttempts = latestRound.attemptIds
      .map((id) => state.attempts.find((a) => a.id === id))
      .filter((a): a is AttemptRecord => Boolean(a));
    const total = roundAttempts.length;
    if (total === 0) return null;

    const activeAttempt = roundAttempts.find((a) => a.confirmedAt === null);
    const lessonInfo = {
      id: activeLesson.id,
      title: activeLesson.title,
      topic: activeLesson.topic,
      overview: activeLesson.overview,
    };

    if (!activeAttempt) {
      const today = this.todayKey(state);
      const dueDates = activeLesson.cardIds
        .map((cid) => state.cards.find((c) => c.id === cid))
        .filter((c): c is CardRecord => Boolean(c))
        .map((c) => state.concepts.find((co) => co.id === c.conceptId)?.dueOn ?? null)
        .filter((d): d is string => d !== null)
        .sort();
      const earliestDue = dueDates[0] ?? null;
      return {
        lesson: lessonInfo,
        current: total,
        total,
        stage: 'done',
        completed: total,
        nextDueLabel: earliestDue ? nextDueLabel(earliestDue, today) : undefined,
        reviewAvailable: earliestDue !== null && earliestDue <= today,
      };
    }

    const currentIndex = roundAttempts.findIndex((a) => a.id === activeAttempt.id);
    const card = state.cards.find((c) => c.id === activeAttempt.cardId);
    const rev =
      activeAttempt.frozenRevision ??
      state.cardRevisions.find((r) => r.id === activeAttempt.revisionId);
    const source = state.sources.find((s) => s.id === activeLesson.sourceId);
    const sourceRev = state.sourceRevisions.find((r) => r.id === activeLesson.revisionId);

    if (!card || !rev || !card.guidedMeta) return null;

    const progress = {
      lesson: lessonInfo,
      current: currentIndex + 1,
      total,
    };

    const sourceProof = {
      label: source?.externalMeta?.publisher
        ? `${source.externalMeta.publisher} · ${source.title}`
        : source?.title ?? '学习材料',
      excerpt: rev.evidenceExcerpt,
      url: source?.externalMeta?.url,
      material: sourceRev?.content,
    };

    if (activeAttempt.answeredAt !== null) {
      return {
        ...progress,
        stage: 'compare',
        attemptId: activeAttempt.id,
        prompt: rev.question,
        answer: activeAttempt.firstAnswer || null,
        referenceAnswer: rev.answer,
        correction: card.guidedMeta.correction,
        source: sourceProof,
      };
    }

    if (activeAttempt.startedAt !== '') {
      // Blind recall: NEVER expose source, answer, referenceAnswer, or correction in question stage
      return {
        ...progress,
        stage: 'question',
        attemptId: activeAttempt.id,
        prompt: rev.question,
        draft: activeAttempt.draft,
      };
    }

    return {
      ...progress,
      stage: 'read',
      cardId: card.id,
      explanation: card.guidedMeta.explanation,
      example: card.guidedMeta.example,
      source: sourceProof,
    };
  }

  async getGuidedRun(): Promise<GuidedRun | null> {
    return this.readOnly((state) => this.projectGuidedRun(state));
  }

  async getGuidedStatus(): Promise<GuidedStatus> {
    const modelStatus = await this.getModelStatus();
    return this.readOnly((state) => ({
      modelConfigured: modelStatus.configured,
      demoMode: state.study.demoMode,
      run: this.projectGuidedRun(state),
    }));
  }

  async resetGuidedLesson(): Promise<GuidedStatus> {
    await this.mutate((state) => {
      const now = this.nowIso();
      for (const lesson of state.guidedLessons) {
        if (lesson.resetAt === null) {
          lesson.resetAt = now;
        }
      }
    });
    return this.getGuidedStatus();
  }

  async startGuidedQuestion(lessonId: string, cardId: string): Promise<GuidedRun> {
    return this.mutate((state) => {
      const activeLesson = [...state.guidedLessons]
        .reverse()
        .find((l) => l.resetAt === null && l.id === lessonId);
      if (!activeLesson) {
        throw new DomainError('study_changed', '学习位置已经变化，请重新打开当前页。');
      }
      const round = activeLesson.rounds[activeLesson.rounds.length - 1];
      const nextAttempt = round?.attemptIds
        .map((id) => state.attempts.find((a) => a.id === id))
        .find((a) => a && a.confirmedAt === null);
      if (!nextAttempt || nextAttempt.cardId !== cardId) {
        throw new DomainError('study_changed', '学习位置已经变化，请重新打开当前页。');
      }
      if (!nextAttempt.startedAt) {
        nextAttempt.startedAt = this.nowIso();
      }
      const run = this.projectGuidedRun(state);
      if (!run) throw new DomainError('study_changed', '学习位置已经变化，请重新打开当前页。');
      return run;
    });
  }

  async saveGuidedDraft(attemptId: string, draft: string): Promise<void> {
    if (charCount(draft) > 2500) {
      throw new DomainError('answer_too_long', '答案不能超过 2500 个字。');
    }
    await this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt || attempt.startedAt === '' || attempt.answeredAt !== null) {
        return;
      }
      attempt.draft = draft;
    });
  }

  async submitGuidedAnswer(attemptId: string, answer: string | null): Promise<GuidedRun> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt || attempt.startedAt === '') {
        throw new DomainError('study_changed', '学习位置已经变化，请重新打开当前页。');
      }
      const trimmed = answer === null ? null : answer.trim();
      if (trimmed !== null && (charCount(trimmed) < 1 || charCount(trimmed) > 2500)) {
        throw new DomainError('bad_answer', '请写下答案，或选择「想不起来」。');
      }
      if (attempt.answeredAt !== null) {
        const stored = attempt.firstAnswer || null;
        if (stored !== trimmed) {
          throw new DomainError('answer_locked', '首次作答已保存，不能改写。');
        }
      } else {
        attempt.firstAnswer = trimmed ?? '';
        attempt.draft = '';
        attempt.answeredAt = this.nowIso();
        attempt.feedbackMode = 'self';
        attempt.status = 'awaiting_self';
        if (trimmed === null) {
          attempt.suggestedGrade = 0;
        }
      }
      const run = this.projectGuidedRun(state);
      if (!run) throw new DomainError('study_changed', '学习位置已经变化。');
      return run;
    });
  }

  async confirmGuidedAnswer(attemptId: string, grade: number): Promise<GuidedRun> {
    if (!isValidGrade(grade)) {
      throw new DomainError('invalid_rating', '评级必须是 0–3。');
    }
    await this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt || attempt.answeredAt === null) {
        throw new DomainError('study_changed', '学习位置已经变化，请重新打开当前页。');
      }
      if (!attempt.firstAnswer.trim() && grade !== 0) {
        throw new DomainError('study_changed', '选择「想不起来」后请标记为需要再练。');
      }
      if (attempt.confirmedAt !== null) {
        const existingRev = state.reviews.find((r) => r.attemptId === attemptId);
        if (existingRev && existingRev.grade === grade) {
          return;
        }
        throw new DomainError('study_changed', '这条练习已确认。');
      }

      const concept = state.concepts.find((c) => c.id === attempt.conceptId);
      if (!concept) {
        throw new DomainError('concept_not_found', '找不到概念排期。');
      }
      const today = this.todayKey(state);
      const before: ScheduleState = {
        ease: concept.ease,
        intervalDays: concept.intervalDays,
        reps: concept.reps,
        lapses: concept.lapses,
        state: concept.state,
        dueOn: concept.dueOn,
      };
      const outcome = applyGrade(before, grade, today);
      const now = this.nowIso();
      concept.state = outcome.state;
      concept.ease = outcome.ease;
      concept.intervalDays = outcome.intervalDays;
      concept.reps = outcome.reps;
      concept.lapses = outcome.lapses;
      concept.dueOn = outcome.dueOn;
      concept.lastReviewedAt = now;

      attempt.status = 'confirmed';
      attempt.confirmedAt = now;

      state.reviews.push({
        id: makeId('rev2'),
        attemptId: attempt.id,
        conceptId: concept.id,
        cardId: attempt.cardId,
        revisionId: attempt.revisionId,
        grade,
        mode: 'self',
        scheduler: SCHEDULER_ID,
        localDate: today,
        stateBefore: JSON.stringify(before),
        stateAfter: JSON.stringify(outcome),
        reviewedAt: now,
      });
    });

    const run = await this.getGuidedRun();
    if (!run) throw new DomainError('study_changed', '学习位置已经变化。');
    return run;
  }

  async beginGuidedReview(lessonId: string): Promise<GuidedRun> {
    return this.mutate((state) => {
      const lesson = state.guidedLessons.find((l) => l.id === lessonId && l.resetAt === null);
      if (!lesson) {
        throw new DomainError('study_changed', '学习位置已经变化。');
      }
      const activeRun = this.projectGuidedRun(state);
      if (activeRun && activeRun.stage !== 'done') {
        return activeRun;
      }

      const today = this.todayKey(state);
      const now = this.nowIso();
      const dueCardIds = lesson.cardIds.filter((cardId) => {
        const card = state.cards.find((c) => c.id === cardId && c.archivedAt === null);
        if (!card) return false;
        const concept = state.concepts.find((co) => co.id === card.conceptId && co.archivedAt === null);
        return concept ? isDueReviewConcept(concept, today) : false;
      });

      if (dueCardIds.length > 0) {
        const attemptIds: string[] = [];
        for (const cardId of dueCardIds.slice(0, 3)) {
          const card = state.cards.find((c) => c.id === cardId)!;
          const rev = state.cardRevisions.find((r) => r.id === card.currentRevisionId)!;
          const attId = makeId('gat');
          state.attempts.push({
            id: attId,
            assignmentId: null,
            conceptId: card.conceptId,
            cardId: card.id,
            revisionId: rev.id,
            frozenRevision: { ...rev },
            localDate: today,
            firstAnswer: '',
            draft: '',
            hintUsed: false,
            hintText: null,
            practiceAnswers: [],
            feedback: null,
            verdict: null,
            suggestedGrade: null,
            feedbackMode: 'self',
            aiError: null,
            status: 'awaiting',
            isDemo: state.study.demoMode,
            startedAt: now, // review round starts straight at question
            answeredAt: null,
            feedbackAt: null,
            confirmedAt: null,
            latencyMs: null,
          });
          attemptIds.push(attId);
        }
        lesson.rounds.push({
          roundNo: lesson.rounds.length + 1,
          attemptIds,
          startedAt: now,
        });
      }

      const run = this.projectGuidedRun(state);
      if (!run) throw new DomainError('study_changed', '无法进入复习轮次。');
      return run;
    });
  }

  // ---------------- Review Queue, Blind Recall & Confirmation ----------------

  private activeCardsForConcept(state: FoldDatabaseState, conceptId: string): CardRecord[] {
    return state.cards.filter(
      (ca) =>
        ca.conceptId === conceptId &&
        ca.status === 'active' &&
        ca.archivedAt === null &&
        ca.currentRevisionId !== null,
    );
  }

  private pickCardForConcept(state: FoldDatabaseState, conceptId: string): CardRecord | null {
    const active = this.activeCardsForConcept(state, conceptId);
    if (active.length === 0) return null;
    const attemptCounts = new Map<string, number>(active.map((card) => [card.id, 0]));
    if (active.length > 1) {
      for (const a of state.attempts) {
        const count = attemptCounts.get(a.cardId);
        if (count !== undefined) attemptCounts.set(a.cardId, count + 1);
      }
    }
    return [...active].sort((a, b) => {
      const ca = attemptCounts.get(a.id) ?? 0;
      const cb = attemptCounts.get(b.id) ?? 0;
      if (ca !== cb) return ca - cb;
      const byUpd = a.updatedAt.localeCompare(b.updatedAt);
      return byUpd !== 0 ? byUpd : a.id.localeCompare(b.id);
    })[0];
  }

  private computeQueueStateForDay(state: FoldDatabaseState, today: string) {
    const activeConceptIds = new Set(
      state.cards
        .filter((ca) => ca.status === 'active' && ca.archivedAt === null && ca.currentRevisionId !== null)
        .map((ca) => ca.conceptId),
    );

    const eligibleConcepts = state.concepts.filter(
      (c) => c.archivedAt === null && activeConceptIds.has(c.id),
    );
    const dueCount = eligibleConcepts.filter((c) => isDueReviewConcept(c, today)).length;
    const newAvailable = eligibleConcepts.filter((c) => isNewConcept(c)).length;

    const todayAssignments = state.dailyAssignments.filter((d) => d.localDate === today);
    const todayReviews = state.reviews.filter((r) => r.localDate === today);
    const servedToday = new Map(todayAssignments.map((d) => [d.conceptId, d.kind]));
    for (const review of todayReviews) {
      if (servedToday.has(review.conceptId)) continue;

      let kind: DailyAssignmentRecord['kind'] = 'review';
      try {
        const before = JSON.parse(review.stateBefore) as Partial<ScheduleState> | null;
        if (before?.state === 'new') kind = 'new';
      } catch {
        // Older snapshots may lack valid scheduler state for a confirmed review.
      }
      servedToday.set(review.conceptId, kind);
    }
    const newServedToday = [...servedToday.values()].filter((kind) => kind === 'new').length;
    const reviewServedToday = servedToday.size - newServedToday;

    const openAttemptIds = new Set(
      todayAssignments
        .filter((d) => d.kind === 'review' && d.completedAt === null && d.attemptId)
        .map((d) => d.attemptId as string),
    );
    const openAttempts = new Map(
      openAttemptIds.size > 0
        ? state.attempts.filter((a) => openAttemptIds.has(a.id)).map((a) => [a.id, a] as const)
        : [],
    );
    const openReviewToday = todayAssignments.filter((d) => {
      if (d.kind !== 'review' || d.completedAt !== null) return false;
      const att = d.attemptId ? openAttempts.get(d.attemptId) : undefined;
      return !att || (att.status !== 'abandoned' && att.status !== 'confirmed');
    }).length;

    const blockedCount = this.computeBlockedConcepts(state, today).length;

    const stats = computeQueueStats({
      dueCount,
      newAvailable,
      reviewServedToday,
      newServedToday,
      reviewLimit: state.study.dailyReview,
      newLimit: state.study.dailyNew,
      openReviewToday,
      completedToday: todayReviews.length,
      blockedCount,
    });
    return { stats, servedToday };
  }

  private computeBlockedConcepts(state: FoldDatabaseState, today: string): BlockedConcept[] {
    const out: BlockedConcept[] = [];
    // Group once: scanning every card for every concept made this O(concepts × cards),
    // and it runs on every overview / review confirmation.
    const cardsByConcept = new Map<string, CardRecord[]>();
    for (const card of state.cards) {
      if (card.archivedAt !== null) continue;
      const list = cardsByConcept.get(card.conceptId);
      if (list) list.push(card);
      else cardsByConcept.set(card.conceptId, [card]);
    }
    for (const concept of state.concepts) {
      if (concept.archivedAt !== null) continue;
      const isDueOrNew = isDueReviewConcept(concept, today) || isNewConcept(concept);
      if (!isDueOrNew) continue;
      const cards = cardsByConcept.get(concept.id);
      if (!cards || cards.length === 0) continue;
      const hasActive = cards.some(
        (c) => c.status === 'active' && c.currentRevisionId !== null,
      );
      if (!hasActive) {
        const pausedCard = cards.find((c) => c.status === 'paused');
        const reason = pausedCard?.pausedReason
          ? pausedCard.pausedReason
          : cards.some((c) => c.status === 'draft')
            ? '只有草稿卡片，尚未「收下」启用'
            : '没有启用中的卡片';
        out.push({
          conceptId: concept.id,
          name: concept.name,
          reason,
          dueOn: concept.dueOn,
        });
      }
    }
    return out;
  }

  /**
   * Blind-recall & frozen-revision projection:
   * 1. Always loads frozen revision from `attempt.frozenRevision` / `attempt.revisionId` (never card.currentRevisionId).
   * 2. Overlays frozen question/excerpt/origin onto `attempt.card` so mid-flight card edits cannot leak.
   * 3. Strips reference answers (`revision.answer` and `card.answerPreview`) until `firstAnswer` is submitted.
   */
  private projectAttemptView(state: FoldDatabaseState, attempt: AttemptRecord): AttemptView {
    const card = state.cards.find((c) => c.id === attempt.cardId);
    const concept = state.concepts.find((c) => c.id === attempt.conceptId);
    const frozenRev =
      attempt.frozenRevision ??
      state.cardRevisions.find((r) => r.id === attempt.revisionId);
    if (!card || !concept || !frozenRev) {
      throw new DomainError('attempt_corrupt', '复习尝试关联的卡片或概念不存在。');
    }

    const baseCardSummary = this.buildCardSummary(state, card);
    const preAnswer = !attempt.firstAnswer.trim() && attempt.answeredAt === null;

    const cardSummary: CardSummary = {
      ...baseCardSummary,
      question: frozenRev.question,
      evidenceExcerpt: frozenRev.evidenceExcerpt,
      exerciseOrigin: frozenRev.exerciseOrigin,
      revisionId: frozenRev.id,
      answerPreview: preAnswer ? '' : truncateChars(frozenRev.answer, 120),
    };

    const revision: CardRevisionRecord = {
      ...frozenRev,
      answer: preAnswer ? '' : frozenRev.answer,
    };

    return {
      id: attempt.id,
      conceptId: attempt.conceptId,
      cardId: attempt.cardId,
      revisionId: attempt.revisionId,
      firstAnswer: attempt.firstAnswer,
      draft: attempt.draft,
      hintUsed: attempt.hintUsed,
      hintText: attempt.hintText,
      practiceAnswers: [...attempt.practiceAnswers],
      feedback: preAnswer ? null : attempt.feedback,
      verdict: attempt.verdict,
      suggestedGrade: attempt.suggestedGrade,
      feedbackMode: attempt.feedbackMode,
      aiError: attempt.aiError,
      status: attempt.status,
      isDemo: attempt.isDemo,
      startedAt: attempt.startedAt,
      answeredAt: attempt.answeredAt,
      latencyMs: attempt.latencyMs,
      card: cardSummary,
      revision,
      concept: this.buildConceptView(concept),
    };
  }

  async getQueueStats(dateOverride?: string): Promise<QueueStats> {
    return this.readOnly((state) =>
      this.computeQueueStateForDay(state, this.todayKey(state, dateOverride)).stats,
    );
  }

  async getQueuePreview(dateOverride?: string): Promise<QueuePreview> {
    return this.readOnly((state) => {
      const today = this.todayKey(state, dateOverride);
      const { stats, servedToday } = this.computeQueueStateForDay(state, today);

      const due: CardSummary[] = [];
      const newList: CardSummary[] = [];
      for (const concept of state.concepts) {
        if (concept.archivedAt !== null || servedToday.has(concept.id)) continue;
        const card = this.pickCardForConcept(state, concept.id);
        if (!card) continue;
        if (isDueReviewConcept(concept, today)) {
          due.push(this.buildCardSummary(state, card));
        } else if (isNewConcept(concept)) {
          newList.push(this.buildCardSummary(state, card));
        }
      }

      return {
        stats,
        due,
        new: newList,
        blocked: this.computeBlockedConcepts(state, today),
      };
    });
  }

  async nextReviewTask(dateOverride?: string): Promise<TaskOutcome> {
    return this.mutate((state) => {
      const today = this.todayKey(state, dateOverride);

      const openAssignment = state.dailyAssignments
        .filter((d) => d.localDate === today && d.completedAt === null)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .find((d) => {
          const att = d.attemptId ? state.attempts.find((a) => a.id === d.attemptId) : undefined;
          return att && att.status !== 'abandoned' && att.status !== 'confirmed';
        });

      if (openAssignment && openAssignment.attemptId) {
        const att = state.attempts.find((a) => a.id === openAssignment.attemptId);
        const concept = state.concepts.find((c) => c.id === openAssignment.conceptId);
        if (att && concept) {
          const { stats } = this.computeQueueStateForDay(state, today);
          const task: Task = {
            assignmentId: openAssignment.id,
            kind: openAssignment.kind,
            dueOn: concept.dueOn,
            attempt: this.projectAttemptView(state, att),
            stats,
            intervalPreviews: this.buildIntervalPreviews(concept, today),
          };
          return {
            task,
            blocked: this.computeBlockedConcepts(state, today),
            stats,
            message: null,
          };
        }
      }

      const { stats, servedToday } = this.computeQueueStateForDay(state, today);

      // Precompute per-concept lookups once instead of rescanning all cards/attempts per concept.
      const conceptsWithActiveCard = new Set<string>();
      for (const ca of state.cards) {
        if (ca.status === 'active' && ca.archivedAt === null && ca.currentRevisionId !== null) {
          conceptsWithActiveCard.add(ca.conceptId);
        }
      }
      const abandonedToday = new Map<string, number>();
      for (const a of state.attempts) {
        if (a.localDate === today && a.status === 'abandoned') {
          abandonedToday.set(a.conceptId, (abandonedToday.get(a.conceptId) ?? 0) + 1);
        }
      }

      const candidates = state.concepts
        .filter((c) => c.archivedAt === null && !servedToday.has(c.id))
        .map((concept) => {
          if (!conceptsWithActiveCard.has(concept.id)) return null;
          const abandonedTodayCount = abandonedToday.get(concept.id) ?? 0;
          if (isDueReviewConcept(concept, today)) {
            return { concept, kind: 'review' as const, abandonedTodayCount };
          }
          if (isNewConcept(concept)) {
            return { concept, kind: 'new' as const, abandonedTodayCount };
          }
          return null;
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);

      const selected = selectNextCandidate(candidates, stats);
      if (!selected) {
        const blocked = this.computeBlockedConcepts(state, today);
        const message =
          stats.dueCount === 0 && stats.newAvailable === 0
            ? blocked.length > 0
              ? '今天没有可直接复习的任务，有概念被暂停或未启用卡片。'
              : '今日复习与新卡已全部完成。'
            : '今日额度已用完。';
        return {
          task: null,
          blocked,
          stats,
          message,
        };
      }

      const card = this.pickCardForConcept(state, selected.concept.id)!;
      const rev = state.cardRevisions.find((r) => r.id === card.currentRevisionId)!;
      const now = this.nowIso();
      const assignmentId = makeId('asg');
      const attemptId = makeId('att');

      const assignment: DailyAssignmentRecord = {
        id: assignmentId,
        localDate: today,
        timezone: state.study.timezone,
        conceptId: selected.concept.id,
        cardId: card.id,
        revisionId: rev.id,
        kind: selected.kind,
        attemptId,
        createdAt: now,
        completedAt: null,
      };
      const attempt: AttemptRecord = {
        id: attemptId,
        assignmentId,
        conceptId: selected.concept.id,
        cardId: card.id,
        revisionId: rev.id,
        frozenRevision: { ...rev },
        localDate: today,
        firstAnswer: '',
        draft: '',
        hintUsed: false,
        hintText: null,
        practiceAnswers: [],
        feedback: null,
        verdict: null,
        suggestedGrade: null,
        feedbackMode: card.mode === 'self' ? 'self' : null,
        aiError: null,
        status: 'awaiting',
        isDemo: state.study.demoMode,
        startedAt: now,
        answeredAt: null,
        feedbackAt: null,
        confirmedAt: null,
        latencyMs: null,
      };
      state.dailyAssignments.push(assignment);
      state.attempts.push(attempt);

      const { stats: nextStats } = this.computeQueueStateForDay(state, today);
      return {
        task: {
          assignmentId,
          kind: selected.kind,
          dueOn: selected.concept.dueOn,
          attempt: this.projectAttemptView(state, attempt),
          stats: nextStats,
          intervalPreviews: this.buildIntervalPreviews(selected.concept, today),
        },
        blocked: this.computeBlockedConcepts(state, today),
        stats: nextStats,
        message: null,
      };
    });
  }

  async getReviewTask(attemptId: string): Promise<AttemptView> {
    return this.readOnly((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      return this.projectAttemptView(state, attempt);
    });
  }

  async abandonAttempt(attemptId: string): Promise<BooleanResult> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      if (attempt.status === 'confirmed') {
        throw new DomainError('already_confirmed', '已经确认的复习不能放弃。');
      }
      if (attempt.status === 'abandoned') {
        return { ok: true, changed: false };
      }
      attempt.status = 'abandoned';
      if (attempt.firstAnswer.trim().length === 0 && attempt.assignmentId) {
        state.dailyAssignments = state.dailyAssignments.filter(
          (d) => d.id !== attempt.assignmentId,
        );
        attempt.assignmentId = null;
      }
      return { ok: true, changed: true };
    });
  }

  async saveReviewDraft(attemptId: string, draft: string): Promise<void> {
    await this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt || attempt.answeredAt !== null || attempt.status === 'confirmed') {
        return;
      }
      attempt.draft = draft;
    });
  }

  async getReviewDraft(attemptId: string): Promise<string> {
    return this.readOnly((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      return attempt?.draft ?? '';
    });
  }

  async submitAnswer(
    attemptId: string,
    answer: string,
    latencyMs: number | null = null,
  ): Promise<AttemptView> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      if (attempt.status === 'confirmed') {
        throw new DomainError(
          'already_confirmed',
          '这次复习已经确认，不能改写首次答案。',
        );
      }
      if (attempt.firstAnswer.trim().length > 0) {
        throw new DomainError(
          'already_answered',
          '首次答案已经保存。提示后的练习会附在这条记录里，不会覆盖首次答案。',
        );
      }
      const trimmed = answer.trim();
      if (!trimmed) {
        throw new DomainError('empty_answer', '先写下你的答案，再提交。');
      }
      const card = state.cards.find((c) => c.id === attempt.cardId);
      if (
        !card ||
        card.status === 'archived' ||
        card.archivedAt !== null ||
        card.status === 'draft' ||
        (card.status !== 'active' && !attempt.frozenRevision)
      ) {
        throw new DomainError(
          'card_not_active',
          '这张卡当前不在启用状态，不能提交新的复习。',
        );
      }

      const isForgot = trimmed === '【想不起来】' || trimmed === '[想不起来]';
      const isSelf =
        card.mode === 'self' || attempt.feedbackMode === 'self' || isForgot;

      attempt.firstAnswer = trimmed;
      attempt.draft = '';
      attempt.answeredAt = this.nowIso();
      attempt.latencyMs = latencyMs;
      attempt.status = isSelf ? 'awaiting_self' : 'grading';
      attempt.feedbackMode = isSelf ? 'self' : null;
      attempt.suggestedGrade = isForgot ? 0 : attempt.suggestedGrade;
      attempt.aiError = null;

      return this.projectAttemptView(state, attempt);
    });
  }

  async saveAiFeedback(attemptId: string, feedback: Feedback): Promise<AttemptView> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      const now = this.nowIso();
      attempt.feedback = feedback;
      attempt.verdict = feedback.verdict;
      attempt.suggestedGrade = suggestedGrade(feedback.verdict);
      attempt.feedbackMode = 'ai';
      attempt.status =
        feedback.verdict === 'insufficient_evidence' ? 'insufficient' : 'feedback';
      attempt.feedbackAt = now;
      attempt.aiError = null;

      for (const obj of state.objections) {
        if (obj.attemptId === attemptId && obj.status === 'open') {
          obj.status = 'resolved';
          obj.resolvedAt = now;
        }
      }
      return this.projectAttemptView(state, attempt);
    });
  }

  async setAttemptGrading(attemptId: string): Promise<AttemptView> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      if (!attempt.firstAnswer.trim()) {
        throw new DomainError('answer_required', '还没有首次答案，不能请求批改。');
      }
      attempt.status = 'grading';
      attempt.aiError = null;
      return this.projectAttemptView(state, attempt);
    });
  }

  async getTaskByAttemptId(attemptId: string, dateOverride?: string): Promise<Task | null> {
    return this.readOnly((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) return null;
      const concept = state.concepts.find((c) => c.id === attempt.conceptId);
      if (!concept) return null;
      const today = this.todayKey(state, dateOverride);
      const assignment = attempt.assignmentId
        ? state.dailyAssignments.find((d) => d.id === attempt.assignmentId)
        : undefined;
      return {
        assignmentId: assignment?.id ?? attempt.id,
        kind: assignment?.kind ?? (isNewConcept(concept) ? 'new' : 'review'),
        dueOn: concept.dueOn,
        attempt: this.projectAttemptView(state, attempt),
        stats: this.computeQueueStateForDay(state, today).stats,
        intervalPreviews: this.buildIntervalPreviews(concept, today),
      };
    });
  }

  async getAttemptGradingContext(attemptId: string): Promise<{
    question: string;
    reference: string;
    answer: string;
    intent: string;
    evidence: Array<{ chunkId: string; text: string; sourceTitle: string | null; label: string | null }>;
  }> {
    return this.readOnly((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      const frozenRev =
        attempt.frozenRevision ??
        state.cardRevisions.find((r) => r.id === attempt.revisionId);
      if (!frozenRev) {
        throw new DomainError('revision_not_found', '找不到卡片修订记录。');
      }
      const card = state.cards.find((c) => c.id === attempt.cardId);
      const session = card?.sessionId
        ? state.sessions.find((s) => s.id === card.sessionId)
        : undefined;
      const evidence: Array<{
        chunkId: string;
        text: string;
        sourceTitle: string | null;
        label: string | null;
      }> = [];
      if (frozenRev.evidenceChunkId) {
        const chunk = state.chunks.find((c) => c.id === frozenRev.evidenceChunkId);
        if (chunk) {
          const source = state.sources.find((s) => s.id === chunk.sourceId);
          const rev = state.sourceRevisions.find((r) => r.id === chunk.revisionId);
          evidence.push({
            chunkId: chunk.id,
            text: chunk.quoteExact,
            sourceTitle: source?.title ?? null,
            label: rev?.label ?? null,
          });
        }
      }
      return {
        question: frozenRev.question,
        reference: frozenRev.answer,
        answer: attempt.firstAnswer,
        intent: session?.intent ?? 'review',
        evidence,
      };
    });
  }

  async saveAiFailure(attemptId: string, error: string): Promise<AttemptView> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      attempt.status = 'ai_failed';
      attempt.aiError = error;
      attempt.feedbackMode = null;
      return this.projectAttemptView(state, attempt);
    });
  }

  async switchToSelf(attemptId: string): Promise<AttemptView> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      if (attempt.status === 'confirmed') {
        throw new DomainError('already_confirmed', '这次复习已经确认。');
      }
      if (attempt.status === 'abandoned') {
        throw new DomainError('attempt_abandoned', '这次尝试已放弃。');
      }
      const prevStatus = attempt.status;
      const now = this.nowIso();
      attempt.feedbackMode = 'self';
      if (attempt.firstAnswer.trim().length > 0) {
        attempt.status = 'awaiting_self';
        for (const obj of state.objections) {
          if (obj.attemptId === attemptId && obj.status === 'open') {
            obj.status = 'resolved';
            obj.resolvedAt = now;
          }
        }
      }
      state.eventLog.push({
        id: makeId('evt'),
        kind: 'switched_to_self',
        payload: {
          attemptId,
          previousStatus: prevStatus,
          aiError: attempt.aiError,
        },
        createdAt: now,
      });
      return this.projectAttemptView(state, attempt);
    });
  }

  async requestHint(attemptId: string): Promise<string | null> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      if (!attempt.firstAnswer.trim()) {
        throw new DomainError('answer_first', '先写下首次独立回答，再看提示。');
      }
      const hint = attempt.feedback?.hint?.trim() || null;
      if (hint) {
        attempt.hintUsed = true;
        attempt.hintText = hint;
      }
      return hint;
    });
  }

  async practiceAnswer(attemptId: string, answer: string): Promise<AttemptView> {
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      if (attempt.status === 'confirmed') {
        throw new DomainError('already_confirmed', '这次复习已经确认。');
      }
      if (!attempt.firstAnswer.trim()) {
        throw new DomainError('answer_first', '先提交首次独立回答。');
      }
      const trimmed = answer.trim();
      if (!trimmed) {
        throw new DomainError('empty_answer', '练习答案不能为空。');
      }
      attempt.practiceAnswers.push({
        answer: trimmed,
        hintUsed: attempt.hintUsed,
        at: this.nowIso(),
      });
      return this.projectAttemptView(state, attempt);
    });
  }

  async raiseObjection(attemptId: string, reason: string): Promise<BooleanResult> {
    const trimmed = reason.trim();
    if (!trimmed) {
      throw new DomainError('reason_required', '请写下异议理由。');
    }
    return this.mutate((state) => {
      const attempt = state.attempts.find((a) => a.id === attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      const alreadyReviewed = state.reviews.some((r) => r.attemptId === attemptId);
      const now = this.nowIso();
      state.objections.push({
        id: makeId('obj'),
        attemptId,
        reason: trimmed,
        status: 'open',
        createdAt: now,
        resolvedAt: null,
      });
      if (!alreadyReviewed) {
        attempt.status = 'objected';
      }
      state.eventLog.push({
        id: makeId('evt'),
        kind: 'objection_raised',
        payload: { attemptId, afterReview: alreadyReviewed },
        createdAt: now,
      });
      return { ok: true, changed: !alreadyReviewed };
    });
  }

  private buildOverviewForState(state: FoldDatabaseState, today: string): Overview {
    const { stats } = this.computeQueueStateForDay(state, today);
    const drafts = state.cards.filter(
      (c) => c.status === 'draft' && c.archivedAt === null,
    ).length;
    const activeCards = state.cards.filter(
      (c) => c.status === 'active' && c.archivedAt === null,
    ).length;
    const totalConcepts = state.concepts.filter((c) => c.archivedAt === null).length;

    const last7: DayCount[] = [];
    for (let offset = -6; offset <= 0; offset += 1) {
      const date = addDaysIso(today, offset);
      const reviews = state.reviews.filter((r) => r.localDate === date).length;
      const dObj = new Date(`${date}T00:00:00Z`);
      const label = new Intl.DateTimeFormat('zh-CN', {
        weekday: 'short',
        timeZone: 'UTC',
      }).format(dObj);
      last7.push({ date, label, reviews });
    }

    let streakDays = 0;
    const reviewDates = new Set(state.reviews.map((r) => r.localDate));
    let cursor = today;
    if (!reviewDates.has(cursor)) {
      cursor = addDaysIso(today, -1);
    }
    while (reviewDates.has(cursor)) {
      streakDays += 1;
      cursor = addDaysIso(cursor, -1);
    }

    return {
      localDate: today,
      timezone: state.study.timezone,
      dueCount: stats.dueCount,
      newAvailable: stats.newAvailable,
      completedToday: stats.completedToday,
      reviewServedToday: stats.reviewServedToday,
      newServedToday: stats.newServedToday,
      reviewLimit: stats.reviewLimit,
      newLimit: stats.newLimit,
      backlog: stats.backlog,
      blockedCount: stats.blockedCount,
      drafts,
      activeCards,
      totalConcepts,
      streakDays,
      last7,
    };
  }

  async getOverview(dateOverride?: string): Promise<Overview> {
    return this.readOnly((state) =>
      this.buildOverviewForState(state, this.todayKey(state, dateOverride)),
    );
  }

  private reviewResultFromExisting(
    state: FoldDatabaseState,
    existing: ReviewRecord,
    today: string,
  ): ReviewResult {
    const parsedAfter = JSON.parse(existing.stateAfter) as ScheduleState;
    return {
      reviewId: existing.id,
      attemptId: existing.attemptId,
      conceptId: existing.conceptId,
      grade: existing.grade,
      mode: existing.mode,
      intervalDays: parsedAfter.intervalDays ?? 1,
      dueOn: parsedAfter.dueOn ?? today,
      state: parsedAfter.state ?? 'review',
      nextDueLabel: nextDueLabel(parsedAfter.dueOn ?? today, today),
      alreadyExisted: true,
      overview: this.buildOverviewForState(state, today),
    };
  }

  async confirmReview(
    input: ConfirmReviewInput,
    dateOverride?: string,
  ): Promise<ReviewResult> {
    if (!isValidGrade(input.grade)) {
      throw new DomainError('bad_grade', '评级必须是 0–3。');
    }
    const idempotencyKey = input.idempotencyKey.trim();
    if (!idempotencyKey) {
      throw new DomainError('idempotency_required', '缺少提交幂等键。');
    }

    return this.mutate((state) => {
      const today = this.todayKey(state, dateOverride);
      const attempt = state.attempts.find((a) => a.id === input.attemptId);
      if (!attempt) {
        throw new DomainError('attempt_not_found', '找不到这条复习尝试。');
      }
      const card = state.cards.find((c) => c.id === attempt.cardId);
      const effectiveMode: 'ai' | 'self' =
        attempt.feedbackMode ?? (card?.mode === 'self' ? 'self' : 'ai');

      const payloadHash = sha256Hex(
        `${input.attemptId}:${attempt.revisionId}:${input.grade}:${attempt.firstAnswer}:${effectiveMode}:${SCHEDULER_ID}`,
      );

      const existingIdem = state.idempotency.find(
        (rec) => rec.key === idempotencyKey && rec.command === 'confirm_review',
      );
      if (existingIdem) {
        if (existingIdem.payloadHash !== payloadHash) {
          throw new DomainError(
            'idempotency_conflict',
            '同一个提交键对应了不同的答案、版本或评级，已拒绝复用旧结果。',
          );
        }
        return {
          ...existingIdem.response,
          alreadyExisted: true,
          overview: this.buildOverviewForState(state, today),
        };
      }

      const existingReview = state.reviews.find((r) => r.attemptId === input.attemptId);
      if (existingReview) {
        return this.reviewResultFromExisting(state, existingReview, today);
      }

      if (
        !card ||
        card.status === 'archived' ||
        card.archivedAt !== null ||
        card.status === 'draft' ||
        (card.status !== 'active' && !attempt.frozenRevision)
      ) {
        throw new DomainError(
          'card_not_active',
          '这张卡当前不在启用状态，不能确认新的复习。',
        );
      }

      if (!attempt.firstAnswer.trim()) {
        throw new DomainError('answer_required', '还没有首次答案，不能提交复习。');
      }
      if (attempt.status === 'abandoned') {
        throw new DomainError('attempt_abandoned', '这次尝试已放弃。');
      }
      const hasOpenObjection = state.objections.some(
        (o) => o.attemptId === input.attemptId && o.status === 'open',
      );
      if (attempt.status === 'objected' || hasOpenObjection) {
        throw new DomainError(
          'attempt_objected',
          '当前反馈处于异议状态，请先改为自评或重新批改后再确认。',
        );
      }
      if (attempt.status === 'insufficient') {
        throw new DomainError(
          'insufficient_evidence',
          '这次反馈证据不足，不能提交调度。可以补充证据或使用自评。',
        );
      }
      if (attempt.status === 'ai_failed' && attempt.feedbackMode !== 'self') {
        throw new DomainError(
          'ai_failed',
          'AI 反馈失败，尚未产生有效评分。请重试，或明确改用自评。',
        );
      }
      if (effectiveMode === 'ai' && !attempt.feedback) {
        throw new DomainError('feedback_required', '还没有可核对的反馈，不能提交复习。');
      }

      const concept = state.concepts.find((c) => c.id === attempt.conceptId);
      if (!concept || concept.archivedAt !== null) {
        throw new DomainError('concept_archived', '这个概念已归档。');
      }

      const otherReviewToday = state.reviews.find(
        (r) =>
          r.conceptId === attempt.conceptId &&
          r.localDate === today &&
          r.attemptId !== input.attemptId,
      );
      if (otherReviewToday) {
        throw new DomainError(
          'concept_already_reviewed_today',
          '这个概念今天已经完成过一次复习。本次尝试保留为历史，不再重复排期。',
        );
      }

      const before: ScheduleState = {
        ease: concept.ease,
        intervalDays: concept.intervalDays,
        reps: concept.reps,
        lapses: concept.lapses,
        state: concept.state,
        dueOn: concept.dueOn,
      };
      const outcome = applyGrade(before, input.grade, today);
      const now = this.nowIso();

      concept.state = outcome.state;
      concept.ease = outcome.ease;
      concept.intervalDays = outcome.intervalDays;
      concept.reps = outcome.reps;
      concept.lapses = outcome.lapses;
      concept.dueOn = outcome.dueOn;
      concept.lastReviewedAt = now;
      concept.scheduler = SCHEDULER_ID;

      attempt.status = 'confirmed';
      attempt.confirmedAt = now;
      if (attempt.assignmentId) {
        const assignment = state.dailyAssignments.find(
          (d) => d.id === attempt.assignmentId,
        );
        if (assignment) assignment.completedAt = now;
      }

      const reviewId = makeId('rev2');
      const review: ReviewRecord = {
        id: reviewId,
        attemptId: attempt.id,
        conceptId: concept.id,
        cardId: attempt.cardId,
        revisionId: attempt.revisionId,
        grade: input.grade as ReviewGrade,
        mode: effectiveMode,
        scheduler: SCHEDULER_ID,
        localDate: today,
        stateBefore: JSON.stringify(before),
        stateAfter: JSON.stringify(outcome),
        reviewedAt: now,
      };
      state.reviews.push(review);

      const response: ReviewResult = {
        reviewId,
        attemptId: attempt.id,
        conceptId: concept.id,
        grade: input.grade as ReviewGrade,
        mode: effectiveMode,
        intervalDays: outcome.intervalDays,
        dueOn: outcome.dueOn,
        state: outcome.state,
        nextDueLabel: nextDueLabel(outcome.dueOn, today),
        alreadyExisted: false,
        overview: this.buildOverviewForState(state, today),
      };

      // The overview is recomputed on replay, so storing it would only bloat every record forever.
      // Keys guard against double-submits of a live session; a week of history is plenty.
      const idempotencyCutoff = new Date(Date.parse(now) - IDEMPOTENCY_RETENTION_MS).toISOString();
      state.idempotency = state.idempotency.filter((rec) => rec.createdAt >= idempotencyCutoff);
      const { overview: _omitOverview, ...storedResponse } = response;
      state.idempotency.push({
        key: idempotencyKey,
        command: 'confirm_review',
        payloadHash,
        response: storedResponse,
        createdAt: now,
      });

      return response;
    });
  }

  // ---------------- Export & Schema-Validated Import ----------------

  async exportStudyPack(options: {
    title: string;
    description?: string;
    sourceId?: string | null;
    cardIds?: string[];
  }): Promise<{ filename: string; content: string; cardCount: number }> {
    return this.readOnly((state) => {
      const selectedIds = options.cardIds ? new Set(options.cardIds) : null;
      const selectedCards = state.cards.filter((card) =>
        card.archivedAt === null && card.status !== 'archived' && (!selectedIds || selectedIds.has(card.id)));
      if (selectedCards.length === 0) {
        throw new DomainError('study_pack_cards', '没有可导出的卡片。');
      }
      let source: StudyPackV1['source'];
      if (options.sourceId) {
        const sourceRecord = state.sources.find((item) => item.id === options.sourceId);
        if (!sourceRecord) throw new DomainError('source_not_found', '找不到学习包关联的资料。');
        const revision = state.sourceRevisions
          .filter((item) => item.sourceId === sourceRecord.id)
          .sort((a, b) => b.revisionNo - a.revisionNo)[0];
        if (revision) source = { title: sourceRecord.title, kind: sourceRecord.kind, content: revision.content };
      }
      const cards = selectedCards.flatMap((card) => {
        const revision = state.cardRevisions.find((item) => item.id === card.currentRevisionId);
        if (!revision) return [];
        const concept = state.concepts.find((item) => item.id === card.conceptId);
        const tags = normalizeTags(card.tags);
        return [{
          conceptName: concept?.name ?? '未命名概念',
          question: revision.question,
          answer: revision.answer,
          ...(revision.evidenceExcerpt ? { evidenceExcerpt: revision.evidenceExcerpt } : {}),
          ...(tags.length ? { tags } : {}),
        }];
      });
      const title = options.title.trim();
      if (!title) throw new DomainError('study_pack_title', '学习包标题不能为空。');
      const content = serializeStudyPack({
        title,
        description: options.description ?? '',
        tags: normalizeTags(cards.flatMap((card) => card.tags ?? [])),
        exportedAt: this.nowIso(),
        ...(source !== undefined ? { source } : {}),
        cards,
      });
      const safeTitle = title.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-').slice(0, 60) || 'study-pack';
      return { filename: `${safeTitle}.foldpack.json`, content, cardCount: cards.length };
    });
  }

  async importStudyPack(
    pack: StudyPackV1,
    options: { autoAccept?: boolean } = {},
  ): Promise<StudyPackImportResult> {
    const cleanPack = parseStudyPack(JSON.stringify(pack));
    const preparedCards = cleanPack.cards.map((card) => ({
      card,
      validated: validateCardDraft({
        conceptName: card.conceptName,
        question: card.question,
        answer: card.answer,
        mode: 'self',
        exerciseOrigin: 'unspecified',
        evidenceExcerpt: '',
        chunk: null,
      }),
    }));
    let linkedSourceId: string | null = null;
    let linkedRevisionId: string | null = null;
    if (cleanPack.source) {
      const contentHash = sha256Hex(cleanPack.source.content);
      const existing = await this.readOnly((state) => {
        const revision = state.sourceRevisions.find((item) =>
          item.contentHash === contentHash && item.content === cleanPack.source?.content);
        const source = revision ? state.sources.find((item) => item.id === revision.sourceId) : undefined;
        return revision && source ? { sourceId: source.id, revisionId: revision.id } : null;
      });
      if (existing) {
        linkedSourceId = existing.sourceId;
        linkedRevisionId = existing.revisionId;
        await this.mutate((state) => {
          const source = state.sources.find((item) => item.id === existing.sourceId);
          if (source) {
            source.archivedAt = null;
            source.lastReadAt = this.nowIso();
          }
        });
      } else {
        const detail = await this.importSource({
          title: cleanPack.source.title,
          kind: cleanPack.source.kind ?? 'md',
          text: cleanPack.source.content,
          origin: 'import',
          note: `由学习包「${cleanPack.title}」导入`,
        });
        linkedSourceId = detail.source.id;
        linkedRevisionId = detail.revision.id;
      }
    }

    const autoAccept = options.autoAccept !== false;
    const tags = normalizeTags([
      ...cleanPack.tags,
      ...cleanPack.cards.flatMap((card) => card.tags ?? []),
    ]);
    const result = await this.mutate((state) => {
      const sourceRevision = linkedRevisionId
        ? state.sourceRevisions.find((item) => item.id === linkedRevisionId)
        : undefined;
      const sourceContent = sourceRevision?.content ?? '';
      const knownQuestions = new Set<string>();
      const revisionsById = new Map(state.cardRevisions.map((revision) => [revision.id, revision]));
      for (const existingCard of state.cards) {
        if (existingCard.archivedAt !== null || existingCard.status === 'archived') continue;
        const revision = existingCard.currentRevisionId ? revisionsById.get(existingCard.currentRevisionId) : undefined;
        if (revision) knownQuestions.add(normalizeWhitespace(revision.question).toLocaleLowerCase());
      }
      let createdCards = 0;
      let skippedDuplicates = 0;
      const now = this.nowIso();
      const conceptKey = (name: string, sourceId: string | null) => JSON.stringify([sourceId, name.trim()]);
      const conceptsByName = new Map<string, ConceptRecord>();
      for (const concept of state.concepts) {
        const key = conceptKey(concept.name, concept.sourceId);
        if (concept.archivedAt === null && !conceptsByName.has(key)) conceptsByName.set(key, concept);
      }
      let maxOrdinal = state.chunks
        .filter((chunk) => chunk.revisionId === linkedRevisionId)
        .reduce((max, chunk) => Math.max(max, chunk.ordinal), 0);
      for (const { card: packCard, validated } of preparedCards) {
        const questionKey = normalizeWhitespace(validated.question).toLocaleLowerCase();
        if (knownQuestions.has(questionKey)) {
          skippedDuplicates += 1;
          continue;
        }
        knownQuestions.add(questionKey);

        let evidenceChunk: ChunkRecord | undefined;
        const excerpt = packCard.evidenceExcerpt?.trim() ?? '';
        if (linkedSourceId && linkedRevisionId && excerpt && sourceContent.includes(excerpt)) {
          evidenceChunk = state.chunks.find((chunk) =>
            chunk.revisionId === linkedRevisionId && chunk.quoteExact.includes(excerpt));
          if (!evidenceChunk) {
            const startUtf16 = sourceContent.indexOf(excerpt);
            const endUtf16 = startUtf16 + excerpt.length;
            const around = contextAround(sourceContent, startUtf16, endUtf16);
            maxOrdinal += 1;
            evidenceChunk = {
              id: makeId('chk'),
              sourceId: linkedSourceId,
              revisionId: linkedRevisionId,
              ordinal: maxOrdinal,
              heading: null,
              locator: `学习包证据 ${maxOrdinal}`,
              quoteExact: excerpt,
              prefix: around.prefix,
              suffix: around.suffix,
              startUtf16,
              endUtf16,
              createdAt: now,
            };
            state.chunks.push(evidenceChunk);
          }
        }

        const key = conceptKey(validated.conceptName, evidenceChunk?.sourceId ?? null);
        let concept = conceptsByName.get(key);
        if (!concept) {
          concept = {
            id: makeId('con'),
            sourceId: evidenceChunk?.sourceId ?? null,
            chunkId: evidenceChunk?.id ?? null,
            name: validated.conceptName,
            origin: 'study_pack',
            ...defaultScheduleState(),
            lastReviewedAt: null,
            scheduler: SCHEDULER_ID,
            createdAt: now,
            archivedAt: null,
          };
          state.concepts.push(concept);
          conceptsByName.set(key, concept);
        }
        const cardId = makeId('crd');
        const revisionId = makeId('crv');
        const cardRecord: CardRecord = {
          id: cardId,
          conceptId: concept.id,
          sessionId: null,
          kind: 'recall',
          status: autoAccept ? 'active' : 'draft',
          mode: 'self',
          currentRevisionId: revisionId,
          pausedReason: null,
          tags: normalizeTags([...tags, ...(packCard.tags ?? [])]),
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
        };
        const revision: CardRevisionRecord = {
          id: revisionId,
          cardId,
          revisionNo: 1,
          question: validated.question,
          answer: validated.answer,
          evidenceChunkId: evidenceChunk?.id ?? null,
          evidenceExcerpt: evidenceChunk ? excerpt : '',
          exerciseOrigin: 'unspecified',
          originNote: `学习包导入：${cleanPack.title}`,
          createdAt: now,
        };
        state.cards.push(cardRecord);
        state.cardRevisions.push(revision);
        createdCards += 1;
      }
      if (createdCards > 0) {
        state.onboarded = true;
        state.study.onboarded = true;
      }
      return { createdCards, skippedDuplicates };
    });
    return {
      packTitle: cleanPack.title,
      sourceId: linkedSourceId,
      createdCards: result.createdCards,
      skippedDuplicates: result.skippedDuplicates,
      tags,
    };
  }

  async exportJsonSnapshot(): Promise<{
    snapshot: FoldExportSnapshot;
    content: string;
    bytes: number;
  }> {
    return this.readOnly((state) => {
      const snapshot = serializeJsonSnapshot(state, {
        appVersion: this.appVersion,
        exportedAt: this.nowIso(),
      });
      const content = JSON.stringify(snapshot, null, 2);
      const bytes =
        typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(content).length
          : content.length;
      return { snapshot, content, bytes };
    });
  }

  async importJsonSnapshot(rawJson: string): Promise<{
    importedSources: number;
    importedCards: number;
    importedReviews: number;
  }> {
    // Validate and parse BEFORE mutating state; rejects bad JSON/versions cleanly
    const validatedState = validateAndParseJsonSnapshot(rawJson);
    return this.mutate((state) => {
      Object.assign(state, cloneState(validatedState));
      return {
        importedSources: state.sources.length,
        importedCards: state.cards.length,
        importedReviews: state.reviews.length,
      };
    });
  }

  async exportAnkiTsv(): Promise<ExportResult> {
    return this.readOnly((state) => {
      const rows: AnkiExportRow[] = [];
      for (const card of state.cards) {
        if (card.archivedAt !== null || card.status === 'archived') continue;
        const concept = state.concepts.find((c) => c.id === card.conceptId);
        const rev = state.cardRevisions.find((r) => r.id === card.currentRevisionId);
        const chunk = rev?.evidenceChunkId
          ? state.chunks.find((c) => c.id === rev.evidenceChunkId)
          : undefined;
        const source = chunk
          ? state.sources.find((s) => s.id === chunk.sourceId)
          : undefined;
        const sourceRev = chunk
          ? state.sourceRevisions.find((r) => r.id === chunk.revisionId)
          : undefined;

        rows.push({
          question: rev?.question ?? '',
          answer: rev?.answer ?? '',
          evidenceExcerpt: rev?.evidenceExcerpt ?? '',
          exerciseOrigin: rev?.exerciseOrigin ?? 'unspecified',
          status: card.status,
          conceptName: concept?.name ?? '',
          sourceTitle: source?.title ?? null,
          locator: chunk?.locator ?? null,
          revisionLabel: sourceRev?.label ?? null,
          cardUpdatedAt: card.updatedAt,
        });
      }

      const tsv = serializeAnkiTsv(rows);
      return {
        path: 'fold-cards.tsv',
        rows: tsv.rows,
        bytes: tsv.bytes,
        content: tsv.content,
      };
    });
  }

  async getSnapshotMeta(): Promise<{ format: string; driverKind: string; sampleLoaded: boolean; appVersion: string }> {
    return this.readOnly((state) => ({
      format: EXPORT_FORMAT,
      driverKind: this.driver.kind,
      sampleLoaded: state.sampleLoaded,
      appVersion: this.appVersion,
    }));
  }
}
