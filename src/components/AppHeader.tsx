import {
  BookOpen,
  CalendarCheck,
  GraduationCap,
  Layers,
  ListChecks,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';

import { BrandMark } from '@/components/BrandMark';
import type { View } from '@/domain/types';
import { useApp } from '@/store';

type NavKey = 'today' | 'study' | 'library' | 'cards' | 'review' | 'settings';

function activeNavKey(view: View): NavKey | null {
  switch (view.name) {
    case 'today':
      return 'today';
    case 'study':
    case 'onboarding':
      return 'study';
    case 'library':
    case 'reader':
    case 'session':
      return 'library';
    case 'cards':
    case 'card':
    case 'mistakes':
      return 'cards';
    case 'review':
    case 'practice':
      return 'review';
    case 'settings':
      return 'settings';
    default:
      return null;
  }
}

export function AppHeader() {
  const view = useApp((state) => state.view);
  const overview = useApp((state) => state.overview);
  const settings = useApp((state) => state.settings);
  const theme = useApp((state) => state.theme);
  const setTheme = useApp((state) => state.setTheme);
  const navigate = useApp((state) => state.navigate);

  const active = activeNavKey(view);
  const due = overview?.dueCount ?? 0;
  const drafts = overview?.drafts ?? 0;
  const isDemo = Boolean(settings?.demoMode);

  const tabs: Array<{
    key: NavKey;
    label: string;
    icon: typeof CalendarCheck;
    count?: number;
  }> = [
    { key: 'today', label: '今日', icon: CalendarCheck },
    { key: 'study', label: '学习', icon: GraduationCap },
    { key: 'library', label: '书架', icon: BookOpen },
    { key: 'cards', label: '卡片', icon: Layers, count: drafts || undefined },
    { key: 'review', label: '复习', icon: ListChecks, count: due || undefined },
    { key: 'settings', label: '设置', icon: Settings },
  ];

  function go(key: NavKey) {
    switch (key) {
      case 'today':
        navigate({ name: 'today' });
        break;
      case 'study':
        navigate({ name: 'study' });
        break;
      case 'library':
        navigate({ name: 'library' });
        break;
      case 'cards':
        navigate({ name: 'cards' });
        break;
      case 'review':
        navigate({ name: 'review' });
        break;
      case 'settings':
        navigate({ name: 'settings', section: 'model' });
        break;
    }
  }

  return (
    <header className="app-header">
      <div className="app-header-inner">
        <button
          type="button"
          className="app-brand"
          onClick={() => navigate({ name: 'today' })}
          aria-label="折页首页"
        >
          <BrandMark size={22} />
          <span className="brand-name">折页</span>
          <span className="brand-en">FOLD</span>
        </button>

        <nav className="top-nav" aria-label="主导航">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isCurrent = active === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                data-nav={tab.key}
                className={`top-nav-item${isCurrent ? ' active' : ''}`}
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => go(tab.key)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.count ? <span className="nav-count">{tab.count}</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="app-header-actions">
          {isDemo ? (
            <span className="chip chip-amber app-demo-chip" title="当前处于零外发本地演示模式">
              演示模式
            </span>
          ) : null}
          <button
            type="button"
            className="theme-toggle-btn"
            aria-label={theme === 'ink' ? '切换为纸色主题' : '切换为墨色主题'}
            onClick={() => void setTheme(theme === 'ink' ? 'paper' : 'ink')}
          >
            {theme === 'ink' ? (
              <Sun size={14} aria-hidden="true" />
            ) : (
              <Moon size={14} aria-hidden="true" />
            )}
            <span>{theme === 'ink' ? '纸色' : '墨色'}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="打开命令面板"
            title="全局命令与搜索 (Ctrl/⌘ + K)"
            onClick={() => window.dispatchEvent(new CustomEvent('fold:open-command-palette'))}
          >
            ⌘K
          </button>
        </div>
      </div>
    </header>
  );
}
