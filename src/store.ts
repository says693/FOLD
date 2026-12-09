import { create } from 'zustand';

import type {
  Bootstrap,
  CloudRequestPreview,
  ModelStatus,
  Overview,
  SessionSummary,
  SourceSummary,
  StudySettings,
  StudySettingsInput,
  Theme,
  ToastMessage,
  View,
} from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';

let cloudResolver: ((ok: boolean) => void) | null = null;
let preferenceWrites: Promise<unknown> = Promise.resolve();
let themeRevision = 0;

interface AppStore {
  ready: boolean;
  fatalError: string | null;
  bootstrap: Bootstrap | null;
  overview: Overview | null;
  sources: SourceSummary[];
  sessions: SessionSummary[];
  settings: StudySettings | null;
  model: ModelStatus | null;
  view: View;
  reviewNavTick: number;
  history: View[];
  theme: Theme;
  toasts: ToastMessage[];
  cloudPreview: CloudRequestPreview | null;
  init: () => Promise<void>;
  markOnboarded: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshOverview: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  navigate: (view: View, options?: { replace?: boolean; returnTo?: View }) => void;
  goBack: () => void;
  setTheme: (theme: Theme) => Promise<void>;
  setDemoMode: (demoMode: boolean) => Promise<void>;
  saveStudySettings: (input: StudySettingsInput) => Promise<StudySettings>;
  toast: (tone: ToastMessage['tone'], title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
  requestCloudConsent: (preview: CloudRequestPreview) => Promise<boolean>;
  resolveCloudConsent: (ok: boolean) => void;
  applyOverview: (overview: Overview) => void;
}

function applyTheme(theme: Theme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'paper' ? 'light' : 'dark';
}

function queuePreferenceWrite<T>(write: () => Promise<T>): Promise<T> {
  const result = preferenceWrites.then(write);
  preferenceWrites = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function patchPreferences(state: AppStore, patch: Partial<StudySettings>) {
  if (!state.settings) return {};
  const settings = { ...state.settings, ...patch };
  return {
    settings,
    bootstrap: state.bootstrap ? { ...state.bootstrap, settings } : state.bootstrap,
  };
}

function isSameView(a: View, b: View): boolean {
  if (a.name !== b.name) return false;
  if (a.name === 'reader' && b.name === 'reader') {
    return a.sourceId === b.sourceId && (a.revisionId ?? null) === (b.revisionId ?? null);
  }
  if (a.name === 'session' && b.name === 'session') {
    return a.sessionId === b.sessionId && (a.layout ?? 'single') === (b.layout ?? 'single');
  }
  if (a.name === 'card' && b.name === 'card') {
    return a.cardId === b.cardId;
  }
  return true;
}

export const useApp = create<AppStore>((set, get) => ({
  ready: false,
  fatalError: null,
  bootstrap: null,
  overview: null,
  sources: [],
  sessions: [],
  settings: null,
  model: null,
  view: { name: 'onboarding' },
  reviewNavTick: 0,
  history: [],
  theme: 'paper',
  toasts: [],
  cloudPreview: null,

  init: async () => {
    try {
      const stored = await appService.bootstrap();
      const theme: Theme = stored.settings.theme === 'ink' ? 'ink' : 'paper';
      const bootstrap: Bootstrap = { ...stored, settings: { ...stored.settings, theme } };
      applyTheme(theme);

      const firstView: View = bootstrap.guidedReady
        ? { name: 'study' }
        : bootstrap.isFirstRun
          ? { name: 'onboarding' }
          : { name: 'today' };

      set({
        ready: true,
        fatalError: null,
        bootstrap,
        overview: bootstrap.overview,
        sources: bootstrap.sources,
        sessions: bootstrap.sessions,
        settings: bootstrap.settings,
        model: bootstrap.model,
        theme,
        view: firstView,
        history: [],
      });
      if (bootstrap.storageDriver === 'memory') {
        get().toast(
          'error',
          '本次学习不会被保存',
          '浏览器禁用了本地存储（IndexedDB 与 localStorage 均不可用），关闭页面后进度会丢失。请退出无痕模式或允许站点数据后重新打开。',
        );
      }
    } catch (error) {
      const normalized = normalizeError(error);
      set({ ready: true, fatalError: normalized.message });
    }
  },

  markOnboarded: async () => {
    set((state) => {
      const { bootstrap = state.bootstrap, ...preferences } = patchPreferences(state, {
        onboarded: true,
      });
      return {
        ...preferences,
        bootstrap: bootstrap ? { ...bootstrap, isFirstRun: false } : bootstrap,
      };
    });
    await appService.completeOnboarding().catch(() => undefined);
  },

  refreshAll: async () => {
    try {
      const bootstrap = await appService.bootstrap();
      const theme: Theme = bootstrap.settings.theme === 'ink' ? 'ink' : 'paper';
      applyTheme(theme);
      set({
        bootstrap,
        overview: bootstrap.overview,
        sources: bootstrap.sources,
        sessions: bootstrap.sessions,
        settings: bootstrap.settings,
        model: bootstrap.model,
        theme,
      });
    } catch (error) {
      get().toast('error', '刷新失败', normalizeError(error).message);
    }
  },

  refreshOverview: async () => {
    try {
      const overview = await appService.overview();
      set((state) => ({
        overview,
        bootstrap: state.bootstrap ? { ...state.bootstrap, overview } : state.bootstrap,
      }));
    } catch {
      // Transient refresh failures should not interrupt study.
    }
  },

  refreshLibrary: async () => {
    try {
      const [sources, sessions] = await Promise.all([
        appService.listSources(),
        appService.listSessions(),
      ]);
      set((state) => ({
        sources,
        sessions,
        bootstrap: state.bootstrap ? { ...state.bootstrap, sources, sessions } : state.bootstrap,
      }));
    } catch (error) {
      get().toast('error', '书架刷新失败', normalizeError(error).message);
    }
  },

  navigate: (view, options) => {
    const { view: current, history, reviewNavTick } = get();
    const same = isSameView(current, view);
    const nextHistory =
      same || options?.replace ? history : [...history, options?.returnTo ?? current];
    set({
      view,
      history: nextHistory.slice(-30),
      reviewNavTick: view.name === 'review' && !view.attemptId ? reviewNavTick + 1 : reviewNavTick,
    });
  },

  goBack: () => {
    const history = [...get().history];
    const previous = history.pop();
    const view: View = previous ?? { name: 'today' };
    set({ view, history });
  },

  setTheme: async (theme) => {
    const revision = ++themeRevision;
    applyTheme(theme);
    set((state) => ({ theme, ...patchPreferences(state, { theme }) }));
    try {
      await queuePreferenceWrite(() => appService.setTheme(theme));
    } catch (error) {
      if (revision === themeRevision) {
        get().toast('error', '主题未保存', normalizeError(error).message);
      }
    }
  },

  setDemoMode: async (demoMode) => {
    set((state) => patchPreferences(state, { demoMode }));
    try {
      await queuePreferenceWrite(() => appService.setDemoMode(demoMode));
    } catch (error) {
      get().toast('error', '模式切换失败', normalizeError(error).message);
    }
  },

  saveStudySettings: (input) =>
    queuePreferenceWrite(async () => {
      const saved = await appService.saveStudySettings(input);
      set((state) =>
        patchPreferences(state, {
          dailyNew: saved.dailyNew,
          dailyReview: saved.dailyReview,
          timezone: saved.timezone,
          demoMode: saved.demoMode,
        }),
      );
      return get().settings ?? saved;
    }),

  toast: (tone, title, detail) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const toast: ToastMessage = { id, tone, title, detail };
    set((state) => ({ toasts: [...state.toasts.slice(-3), toast] }));
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        get().dismissToast(id);
      }, 4600);
    }
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }));
  },

  requestCloudConsent: (preview) =>
    new Promise<boolean>((resolve) => {
      if (cloudResolver) {
        cloudResolver(false);
        cloudResolver = null;
      }
      cloudResolver = resolve;
      set({ cloudPreview: preview });
    }),

  resolveCloudConsent: (ok) => {
    set({ cloudPreview: null });
    const resolver = cloudResolver;
    cloudResolver = null;
    resolver?.(ok);
  },

  applyOverview: (overview) => {
    set((state) => ({
      overview,
      bootstrap: state.bootstrap ? { ...state.bootstrap, overview } : state.bootstrap,
    }));
  },
}));
