import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export function PanelHeading({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return (
    <header className="settings-panel-head">
      <div>
        <h2>{title}</h2>
        {detail ? <p>{detail}</p> : null}
      </div>
      {children}
    </header>
  );
}

export function SettingsRow({ icon: Icon, label, detail, children }: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="settings-row">
      <Icon size={17} className="settings-row-icon" aria-hidden />
      <div className="settings-row-copy">
        <div className="settings-row-label">{label}</div>
        {detail ? <p>{detail}</p> : null}
      </div>
      {children ? <div className="settings-row-control">{children}</div> : null}
    </div>
  );
}

export function storageLabel(driver: string) {
  const labels: Record<string, string> = {
    indexeddb: 'IndexedDB',
    localstorage: 'localStorage',
    memory: '内存',
  };
  return labels[driver.toLowerCase()] ?? driver;
}
