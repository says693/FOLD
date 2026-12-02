import { useCallback, useEffect, useState } from 'react';

import { AppHeader } from '@/components/AppHeader';
import { BrandMark } from '@/components/BrandMark';
import { CloudConsent } from '@/components/CloudConsent';
import { CommandPalette } from '@/components/CommandPalette';
import { ShortcutModal } from '@/components/ShortcutModal';
import { ToastStack } from '@/components/ToastStack';
import { CardDetailScreen } from '@/screens/CardDetail';
import { CardsScreen } from '@/screens/Cards';
import { LibraryScreen } from '@/screens/Library';
import { MistakesScreen } from '@/screens/Mistakes';
import { OnboardingScreen } from '@/screens/Onboarding';
import { PanoramaScreen } from '@/screens/Panorama';
import { PracticeScreen } from '@/screens/Practice';
import { ReaderScreen } from '@/screens/Reader';
import { ReviewScreen } from '@/screens/Review';
import { SessionScreen } from '@/screens/Session';
import { SettingsScreen } from '@/screens/Settings';
import { StudyScreen } from '@/screens/Study';
import { TodayScreen } from '@/screens/Today';
import { useApp } from '@/store';

export default function App() {
  const ready = useApp((state) => state.ready);
  const fatalError = useApp((state) => state.fatalError);
  const view = useApp((state) => state.view);
  const init = useApp((state) => state.init);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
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

      if (shortcutsOpen) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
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
        <main className="content">{renderView()}</main>
      </div>
      <CloudConsent />
      <ShortcutModal open={shortcutsOpen} onClose={closeShortcuts} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenShortcuts={() => {
          setPaletteOpen(false);
          setShortcutsOpen(true);
        }}
      />
      <ToastStack />
    </div>
  );
}
