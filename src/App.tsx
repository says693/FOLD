import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';

import { AppHeader } from '@/components/AppHeader';
import { BrandMark } from '@/components/BrandMark';
import { ChunkErrorBoundary } from '@/components/ChunkErrorBoundary';
import { CloudConsent } from '@/components/CloudConsent';
import { ToastStack } from '@/components/ToastStack';
import { Loading } from '@/components/ui';
import { DB_REVISION_KEY } from '@/services/storage';
import { useApp } from '@/store';

function createLazyScreens() {
  return {
    CardDetailScreen: lazy(() => import('@/screens/CardDetail').then((m) => ({ default: m.CardDetailScreen }))),
    CardsScreen: lazy(() => import('@/screens/Cards').then((m) => ({ default: m.CardsScreen }))),
    LibraryScreen: lazy(() => import('@/screens/Library').then((m) => ({ default: m.LibraryScreen }))),
    MistakesScreen: lazy(() => import('@/screens/Mistakes').then((m) => ({ default: m.MistakesScreen }))),
    OnboardingScreen: lazy(() => import('@/screens/Onboarding').then((m) => ({ default: m.OnboardingScreen }))),
    PanoramaScreen: lazy(() => import('@/screens/Panorama').then((m) => ({ default: m.PanoramaScreen }))),
    PracticeScreen: lazy(() => import('@/screens/Practice').then((m) => ({ default: m.PracticeScreen }))),
    ReaderScreen: lazy(() => import('@/screens/Reader').then((m) => ({ default: m.ReaderScreen }))),
    ReviewScreen: lazy(() => import('@/screens/Review').then((m) => ({ default: m.ReviewScreen }))),
    SessionScreen: lazy(() => import('@/screens/Session').then((m) => ({ default: m.SessionScreen }))),
    SettingsScreen: lazy(() => import('@/screens/Settings').then((m) => ({ default: m.SettingsScreen }))),
    StudyScreen: lazy(() => import('@/screens/Study').then((m) => ({ default: m.StudyScreen }))),
    TodayScreen: lazy(() => import('@/screens/Today').then((m) => ({ default: m.TodayScreen }))),
    CommandPalette: lazy(() => import('@/components/CommandPalette').then((m) => ({ default: m.CommandPalette }))),
    ShortcutModal: lazy(() => import('@/components/ShortcutModal').then((m) => ({ default: m.ShortcutModal }))),
  };
}

export default function App() {
  const ready = useApp((state) => state.ready);
  const fatalError = useApp((state) => state.fatalError);
  const view = useApp((state) => state.view);
  const init = useApp((state) => state.init);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [chunkRetryCount, setChunkRetryCount] = useState(0);
  const screens = useMemo(() => createLazyScreens(), [chunkRetryCount]);
  const {
    CardDetailScreen, CardsScreen, LibraryScreen, MistakesScreen, OnboardingScreen,
    PanoramaScreen, PracticeScreen, ReaderScreen, ReviewScreen, SessionScreen,
    SettingsScreen, StudyScreen, TodayScreen, CommandPalette, ShortcutModal,
  } = screens;
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  useEffect(() => {
    void init();
  }, [init]);

  // Another tab committed a write: the repository re-reads storage on its next access,
  // so refresh the summary data shown here instead of displaying (and building on) stale state.
  const refreshAll = useApp((s) => s.refreshAll);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === DB_REVISION_KEY && useApp.getState().ready) void refreshAll();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [refreshAll]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && (paletteOpen || shortcutsOpen)) {
        event.preventDefault();
        setPaletteOpen(false);
        setShortcutsOpen(false);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        if (!paletteOpen && document.querySelector('.modal-backdrop, [role="dialog"]')) return;
        event.preventDefault();
        setShortcutsOpen(false);
        setPaletteOpen((open) => !open);
        return;
      }

      if (event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const focused = document.activeElement;
        if (
          event.repeat ||
          paletteOpen ||
          (focused instanceof HTMLElement &&
            (focused.matches('input, textarea, select') || focused.isContentEditable))
        ) {
          return;
        }
        if (shortcutsOpen) {
          event.preventDefault();
          closeShortcuts();
        } else if (ready && !fatalError && !document.querySelector('.modal-backdrop, [role="dialog"]')) {
          event.preventDefault();
          setShortcutsOpen(true);
        }
        return;
      }

      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const focused = document.activeElement;
      if (
        paletteOpen || shortcutsOpen || document.querySelector('.modal-backdrop, [role="dialog"]') ||
        (focused instanceof HTMLElement &&
          (focused.matches('input, textarea, select') || focused.isContentEditable))
      ) return;
      const store = useApp.getState();
      if (store.view.name === 'onboarding' || store.view.name === 'study') return;
      if (event.key === '1') {
        event.preventDefault();
        store.navigate({ name: 'today' });
      } else if (event.key === '2') {
        event.preventDefault();
        store.navigate({ name: 'study' });
      } else if (event.key === '3') {
        event.preventDefault();
        store.navigate({ name: 'library' });
      } else if (event.key === '4') {
        event.preventDefault();
        store.navigate({ name: 'cards' });
      } else if (event.key === '5') {
        event.preventDefault();
        store.navigate({ name: 'review' });
      } else if (event.key === '6') {
        event.preventDefault();
        store.navigate({ name: 'settings', section: 'model' });
      }
    };
    const openPalette = () => setPaletteOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('fold:open-command-palette', openPalette);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('fold:open-command-palette', openPalette);
    };
  }, [closeShortcuts, fatalError, paletteOpen, ready, shortcutsOpen]);

  if (!ready) {
    return (
      <div className="app-root">
        <div className="app-shell">
          <div className="boot-screen">
            <BrandMark size={54} className="boot-mark" title="折页" />
            <div className="boot-title">折页</div>
            <p className="boot-copy">正在打开浏览器学习库…</p>
          </div>
        </div>
      </div>
    );
  }

  if (fatalError) {
    return (
      <div className="app-root">
        <div className="app-shell">
          <div className="boot-screen">
            <BrandMark size={54} className="boot-mark" title="折页" />
            <div className="boot-title">没有打开</div>
            <p className="boot-copy">浏览器本地存储或界面资源没有加载完成。你的原始文件没有被修改。</p>
            <div className="boot-error">{fatalError}</div>
            <button type="button" className="btn btn-primary" onClick={() => void init()}>
              重新打开
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isGuided = view.name === 'onboarding' || view.name === 'study';
  const viewKey = JSON.stringify(view);

  function renderView() {
    switch (view.name) {
      case 'onboarding':
        return <OnboardingScreen />;
      case 'study':
        return <StudyScreen />;
      case 'today':
        return <TodayScreen />;
      case 'library':
        return <LibraryScreen initialOpenImport={Boolean(view.openImport)} />;
      case 'reader':
        return (
          <ReaderScreen
            sourceId={view.sourceId}
            revisionId={view.revisionId ?? null}
            focusRange={view.focusRange ?? null}
          />
        );
      case 'session':
        return view.layout === 'panorama' ? (
          <PanoramaScreen sessionId={view.sessionId} />
        ) : (
          <SessionScreen sessionId={view.sessionId} />
        );
      case 'review':
        return <ReviewScreen attemptId={view.attemptId ?? null} />;
      case 'practice':
        return <PracticeScreen scope={view.scope} />;
      case 'mistakes':
        return <MistakesScreen />;
      case 'cards':
        return <CardsScreen initialStatus={view.status} />;
      case 'card':
        return <CardDetailScreen cardId={view.cardId} />;
      case 'settings':
        return <SettingsScreen section={view.section} />;
      default:
        return <TodayScreen />;
    }
  }

  return (
    <div className="app-root" data-view={view.name}>
      <div className="app-shell">
        {!isGuided ? <AppHeader /> : null}
        <main className="content">
          <ChunkErrorBoundary resetKey={viewKey} onRetry={() => setChunkRetryCount((c) => c + 1)}>
            <Suspense fallback={<Loading label="正在加载界面…" />}>{renderView()}</Suspense>
          </ChunkErrorBoundary>
        </main>
      </div>
      <CloudConsent />
      {shortcutsOpen ? (
        <ChunkErrorBoundary resetKey="shortcuts" onRetry={() => setChunkRetryCount((c) => c + 1)}>
          <Suspense fallback={<div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="正在加载对话框" />}>
            <ShortcutModal open={shortcutsOpen} onClose={closeShortcuts} />
          </Suspense>
        </ChunkErrorBoundary>
      ) : null}
      {paletteOpen ? (
        <ChunkErrorBoundary resetKey="command-palette" onRetry={() => setChunkRetryCount((c) => c + 1)}>
          <Suspense fallback={<div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="正在加载对话框" />}>
            <CommandPalette
              open={paletteOpen}
              onClose={() => setPaletteOpen(false)}
              onOpenShortcuts={() => {
                setPaletteOpen(false);
                setShortcutsOpen(true);
              }}
            />
          </Suspense>
        </ChunkErrorBoundary>
      ) : null}
      <ToastStack />
    </div>
  );
}
