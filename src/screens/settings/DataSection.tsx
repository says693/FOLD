import { useRef, useState, type ChangeEvent } from 'react';
import { Database, Download, HardDrive, Repeat2, Sparkles, Trash2, Upload } from 'lucide-react';

import { Modal } from '@/components/Modal';
import { Spinner } from '@/components/ui';
import {
  clearBackupGuardState,
  loadBackupGuardState,
  recordBackupExport,
  type BackupGuardState,
} from '@/domain/backup-guard';
import type { SettingsView } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { downloadText, readTextFile } from '@/services/files';
import { useApp } from '@/store';
import { PanelHeading, SettingsRow, storageLabel } from './shared';

function todayFileStamp(): string {
  const date = new Date();
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

function formatBackupDate(value: string | null): string {
  if (!value) return '尚未导出 JSON 快照';
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '尚未导出 JSON 快照';
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function DataSection({ view, reload }: { view: SettingsView; reload: () => Promise<void> }) {
  const sources = useApp((state) => state.sources);
  const sessions = useApp((state) => state.sessions);
  const overview = useApp((state) => state.overview);
  const refreshAll = useApp((state) => state.refreshAll);
  const refreshLibrary = useApp((state) => state.refreshLibrary);
  const toast = useApp((state) => state.toast);
  const toasts = useApp((state) => state.toasts);
  const dismissToast = useApp((state) => state.dismissToast);

  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'tsv' | 'json' | 'import' | 'demo' | 'reset' | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [importStatus, setImportStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [backupState, setBackupState] = useState<BackupGuardState>(() => loadBackupGuardState());

  async function refreshWorkspace() {
    await reload();
    await refreshAll();
    await refreshLibrary();
  }

  async function exportData(kind: 'tsv' | 'json') {
    if (busy) return;
    setBusy(kind);
    try {
      const result = kind === 'tsv' ? await appService.exportAnkiTsv() : await appService.exportJsonSnapshot();
      const filename = `fold-cards-${todayFileStamp()}.${kind}`;
      const mime = kind === 'tsv' ? 'text/tab-separated-values;charset=utf-8' : 'application/json;charset=utf-8';
      if (typeof result.content !== 'string' || !downloadText(filename, result.content, mime)) {
        throw new Error('当前环境无法下载文件。');
      }
      if (kind === 'json') setBackupState(recordBackupExport(overview?.activeCards ?? 0));
      toast('success', '已导出', `${result.rows} 行`);
    } catch (error) {
      toast('error', '导出失败', normalizeError(error).message);
    } finally {
      setBusy(null);
    }
  }

  async function importData(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file || busy) {
      input.value = '';
      return;
    }
    setBusy('import');
    toasts
      .filter((item) => item.title.startsWith('导入成功 ·') || item.title.startsWith('导入失败 ·'))
      .forEach((item) => dismissToast(item.id));
    setImportStatus(null);
    try {
      const raw = await readTextFile(file);
      const result = await appService.importJsonSnapshot(raw);
      await refreshWorkspace();
      try {
        const freshOverview = await appService.overview();
        setBackupState(recordBackupExport(freshOverview.activeCards));
      } catch {
        setBackupState(recordBackupExport(result.importedCards));
      }
      const message = `导入成功 · ${result.importedSources} 个来源 · ${result.importedCards} 张卡片 · ${result.importedReviews} 条复习记录`;
      setImportStatus({ ok: true, message });
      toast('success', message);
    } catch (error) {
      const message = `导入失败 · ${normalizeError(error).message}`;
      setImportStatus({ ok: false, message });
      toast('error', message);
    } finally {
      input.value = '';
      setBusy(null);
    }
  }

  async function loadDemo() {
    if (busy) return;
    setBusy('demo');
    try {
      await appService.loadDemoWorkspace();
      await refreshWorkspace();
      toast('success', '示例材料已载入');
    } catch (error) {
      toast('error', '载入失败', normalizeError(error).message);
    } finally {
      setBusy(null);
    }
  }

  async function resetWorkspace() {
    if (busy) return;
    setBusy('reset');
    try {
      await appService.resetWorkspace();
      clearBackupGuardState();
      setBackupState(loadBackupGuardState());
      await refreshWorkspace();
      setImportStatus(null);
      setResetOpen(false);
      toast('success', '本地工作区已重置');
    } catch (error) {
      toast('error', '重置失败', normalizeError(error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PanelHeading title="本机数据" detail="学习数据保存在当前浏览器。" />
      <div className="settings-list">
        <SettingsRow icon={Database} label="存储方式" detail={storageLabel(view.storageDriver)} />
        <SettingsRow icon={HardDrive} label="应用版本" detail={view.appVersion} />
        <SettingsRow icon={Repeat2} label="调度器" detail="fold-sm2e-1 · 简化 SM-2" />
        <SettingsRow icon={Sparkles} label="模型连接" detail={view.model.configured ? `${view.model.provider} · ${view.model.model}` : '未配置'} />
        <SettingsRow icon={Database} label="学习记录" detail={`${sources.length} 个来源 · ${sessions.length} 条线索 · ${overview?.activeCards ?? 0} 张启用卡片 · ${overview?.drafts ?? 0} 张草稿 · ${overview?.totalConcepts ?? 0} 个概念`} />
      </div>
      <div className="settings-list">
        <SettingsRow icon={Download} label="导出学习记录" detail={`TSV 可导入 Anki。JSON 包含学习记录，不含 API Key。 · ${formatBackupDate(backupState.lastExportedAt)}`}>
          <div className="settings-actions">
            <button type="button" className="btn btn-subtle" disabled={Boolean(busy)} onClick={() => void exportData('tsv')}>
              {busy === 'tsv' ? <Spinner size={14} /> : <Download size={14} aria-hidden />} 导出 TSV
            </button>
            <button type="button" className="btn btn-subtle" disabled={Boolean(busy)} onClick={() => void exportData('json')}>
              {busy === 'json' ? <Spinner size={14} /> : <Download size={14} aria-hidden />} 导出 JSON
            </button>
          </div>
        </SettingsRow>
        <SettingsRow icon={Upload} label="恢复工作区" detail="从 JSON 快照恢复，替换当前学习记录。">
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={(event) => void importData(event)} />
          <button type="button" className="btn btn-subtle" disabled={Boolean(busy)} onClick={() => fileInput.current?.click()}>
            {busy === 'import' ? <Spinner size={14} /> : <Upload size={14} aria-hidden />} 导入 JSON 快照
          </button>
        </SettingsRow>
        {importStatus && !toasts.some((item) => item.title === importStatus.message) ? (
          <div className="settings-test-result" role="status" data-result={importStatus.ok ? 'ok' : 'bad'}>
            {importStatus.message}
          </div>
        ) : null}
        <SettingsRow icon={Sparkles} label="示例材料" detail="载入示例来源与学习卡片。">
          <button type="button" className="btn btn-subtle" disabled={Boolean(busy) || view.sampleLoaded} onClick={() => void loadDemo()}>
            {busy === 'demo' ? <Spinner size={14} /> : <Sparkles size={14} aria-hidden />} 载入示例材料
          </button>
        </SettingsRow>
        <SettingsRow icon={Trash2} label="重置工作区" detail="清除当前本地学习数据和配置。">
          <button type="button" className="btn btn-ghost danger" disabled={Boolean(busy)} onClick={() => setResetOpen(true)}>
            <Trash2 size={14} aria-hidden /> 重置本地工作区
          </button>
        </SettingsRow>
      </div>
      <Modal open={resetOpen} title="重置本地工作区？"
        subtitle="当前浏览器的学习记录与配置将被清除。请先导出需要保留的数据。"
        onClose={() => { if (!busy) setResetOpen(false); }}
        footer={<>
          <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => setResetOpen(false)}>取消</button>
          <button type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={() => void resetWorkspace()}>
            {busy === 'reset' ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />} 确认重置
          </button>
        </>}
      >
        <p className="settings-hint">重置后可重新配置模型或导入快照。</p>
      </Modal>
    </>
  );
}
