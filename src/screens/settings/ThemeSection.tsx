import { Check, Moon, Sun } from 'lucide-react';
import type { Theme } from '@/domain/types';
import { PanelHeading } from './shared';

export function ThemeSection({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  return (
    <>
      <PanelHeading title="外观" />
      <fieldset className="settings-fieldset">
        <legend className="settings-label">主题</legend>
        <div className="settings-theme-grid">
          {([
            { id: 'paper', label: '纸色', icon: Sun },
            { id: 'ink', label: '墨色', icon: Moon },
          ] as const).map(({ id, label, icon: Icon }) => (
            <label key={id} className="settings-theme-option">
              <input
                className="settings-theme-radio"
                type="radio"
                name="settings-theme"
                aria-label={label}
                checked={theme === id}
                onChange={() => onChange(id)}
              />
              <span className="settings-theme-preview" data-preview-theme={id} aria-hidden>
                <span className="settings-preview-bar">
                  <span /><span /><span />
                </span>
                <span className="settings-preview-columns">
                  <span className="settings-preview-nav"><span /><span /><span /></span>
                  <span className="settings-preview-page"><span /><span /><span /></span>
                </span>
              </span>
              <span className="settings-theme-label">
                <Icon size={15} aria-hidden />
                {label}
                <span className="settings-theme-check" aria-hidden><Check size={12} strokeWidth={2.8} /></span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
