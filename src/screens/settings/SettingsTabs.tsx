import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { BookOpen, Database, Palette, ShieldCheck, Sparkles } from 'lucide-react';

const CATEGORIES = [
  { id: 'model', label: '模型', icon: Sparkles },
  { id: 'study', label: '学习', icon: BookOpen },
  { id: 'theme', label: '外观', icon: Palette },
  { id: 'data', label: '数据', icon: Database },
  { id: 'privacy', label: '隐私', icon: ShieldCheck },
] as const;

export type Category = (typeof CATEGORIES)[number]['id'];

const COMPACT_NAV = '(max-width: 680px), (max-height: 360px)';

export function categoryFor(section?: string): Category {
  return CATEGORIES.find((item) => item.id === section)?.id ?? 'model';
}

export function SettingsTabs({
  active,
  summaries,
  dirty,
  onChange,
}: {
  active: Category;
  summaries: Record<Category, string>;
  dirty?: Partial<Record<Category, boolean>>;
  onChange: (category: Category) => void;
}) {
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT_NAV).matches);
  const tabRefs = useRef<Partial<Record<Category, HTMLButtonElement | null>>>({});

  useEffect(() => {
    const media = window.matchMedia(COMPACT_NAV);
    const sync = () => setCompact(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = CATEGORIES.length - 1;
    let next: number;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = last; break;
      case 'ArrowUp': if (compact) return; next = index === 0 ? last : index - 1; break;
      case 'ArrowDown': if (compact) return; next = index === last ? 0 : index + 1; break;
      case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
      case 'ArrowRight': next = index === last ? 0 : index + 1; break;
      default: return;
    }
    event.preventDefault();
    const id = CATEGORIES[next].id;
    onChange(id);
    tabRefs.current[id]?.focus({ preventScroll: true });
  }

  return (
    <div className="settings-tabs" role="tablist" aria-label="设置分类" aria-orientation={compact ? 'horizontal' : 'vertical'}>
      {CATEGORIES.map(({ id, label, icon: Icon }, index) => (
        <button
          key={id}
          type="button"
          id={`settings-tab-${id}`}
          ref={(button) => { tabRefs.current[id] = button; }}
          className="settings-tab"
          role="tab"
          aria-controls={`settings-${id}`}
          aria-selected={active === id}
          tabIndex={active === id ? 0 : -1}
          onClick={() => onChange(id)}
          onKeyDown={(event) => move(event, index)}
        >
          <Icon size={17} aria-hidden />
          <span>{label}</span>
          {dirty?.[id] ? <span className="settings-dirty-badge" aria-hidden="true">未保存</span> : null}
          <span className="settings-tab-summary" aria-hidden>{summaries[id]}</span>
        </button>
      ))}
    </div>
  );
}
