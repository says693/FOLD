import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, HardDrive } from 'lucide-react';

import { ErrorState, Loading } from '@/components/ui';
import type { ModelStatus, SettingsView } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';
import { SettingsTabs, categoryFor, type Category } from './settings/SettingsTabs';
import { ModelSection } from './settings/ModelSection';
import { StudySection } from './settings/StudySection';
import { ThemeSection } from './settings/ThemeSection';
import { DataSection } from './settings/DataSection';
import { PrivacySection } from './settings/PrivacySection';
import { storageLabel } from './settings/shared';

import '@/styles/settings.css';

export function SettingsScreen({ section }: { section?: string }) {
  const bootstrap = useApp((state) => state.bootstrap);
  const theme = useApp((state) => state.theme);
  const setTheme = useApp((state) => state.setTheme);
  const saveStudySettings = useApp((state) => state.saveStudySettings);
  const refreshOverview = useApp((state) => state.refreshOverview);
  const goBack = useApp((state) => state.goBack);
  const toast = useApp((state) => state.toast);

  const [active, setActive] = useState(() => categoryFor(section));
  const scrollRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<SettingsView | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [modelRevision, setModelRevision] = useState(0);
  const [dailyNew, setDailyNew] = useState(10);
  const [dailyReview, setDailyReview] = useState(50);
  const [timezone, setTimezone] = useState('Asia/Shanghai');
  const [savingStudy, setSavingStudy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const next = await appService.settingsView();
      setView(next);
      setModelRevision((current) => current + 1);
      setDailyNew(next.study.dailyNew);
      setDailyReview(next.study.dailyReview);
      setTimezone(next.study.timezone);
    } catch (error) {
      setLoadError(normalizeError(error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setActive(categoryFor(section)); }, [section]);

  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [active]);

  function updateModel(model: ModelStatus) {
    setView((current) => current ? { ...current, model } : current);
  }

  async function saveStudy() {
    if (savingStudy) return;
    setSavingStudy(true);
    try {
      const next = await saveStudySettings({ dailyNew, dailyReview, timezone });
      setView((current) => current ? { ...current, study: next } : current);
      setDailyNew(next.dailyNew);
      setDailyReview(next.dailyReview);
      setTimezone(next.timezone);
      await refreshOverview();
      toast('success', '学习设置已保存', '从下一次取任务开始使用新的每日预算。');
    } catch (error) {
      toast('error', '保存失败', normalizeError(error).message);
    } finally {
      setSavingStudy(false);
    }
  }

  const study = view?.study;
  const studyDirty = Boolean(study && (
    dailyNew !== study.dailyNew ||
    dailyReview !== study.dailyReview ||
    timezone !== study.timezone
  ));
  const summaries = {
    model: view?.model.configured ? '已配置' : '未配置',
    study: study ? `${study.dailyNew} / ${study.dailyReview}` : '',
    theme: theme === 'paper' ? '纸色' : '墨色',
    data: view ? storageLabel(view.storageDriver) : '',
    privacy: '逐次确认',
  };
  const panel = (id: Category) => ({
    id: `settings-${id}`,
    role: 'tabpanel' as const,
    'aria-labelledby': `settings-tab-${id}`,
    tabIndex: 0,
    hidden: active !== id,
    className: 'settings-panel',
  });

  return (
    <div className="settings-screen">
      <aside className="settings-rail">
        <div className="settings-rail-head">
          <button
            type="button"
            className={`settings-back${bootstrap?.isFirstRun ? ' settings-back-onboarding' : ''}`}
            title={bootstrap?.isFirstRun ? '返回引导' : '返回上一步'}
            aria-label={bootstrap?.isFirstRun ? '返回引导' : '返回上一步'}
            onClick={goBack}
          >
            <ArrowLeft size={16} aria-hidden />
            {bootstrap?.isFirstRun ? <span>返回引导</span> : null}
          </button>
          <h1>设置</h1>
        </div>
        <SettingsTabs active={active} summaries={summaries} dirty={{ study: studyDirty }} onChange={setActive} />
        <div className="settings-rail-footer">
          <HardDrive size={14} aria-hidden />
          本机配置
        </div>
      </aside>
      <div className="scroll settings-scroll" ref={scrollRef}>
        {!view ? (
          loading
            ? <Loading label="正在读取本机配置…" />
            : <ErrorState message={loadError} onRetry={() => void load()} />
        ) : <>
          <section {...panel('model')}>
            <ModelSection key={modelRevision} activeModel={view.model} visible={active === 'model'} onUpdate={updateModel} />
          </section>
          <section {...panel('study')}>
            <StudySection
              dailyNew={dailyNew} dailyReview={dailyReview} timezone={timezone}
              studyDirty={studyDirty} savingStudy={savingStudy}
              setDailyNew={setDailyNew} setDailyReview={setDailyReview} setTimezone={setTimezone}
              saveStudy={saveStudy}
            />
          </section>
          <section {...panel('theme')}>
            <ThemeSection theme={theme} onChange={(next) => void setTheme(next)} />
          </section>
          <section {...panel('data')}>
            <DataSection view={view} reload={load} />
          </section>
          <section {...panel('privacy')}>
            <PrivacySection model={view.model} />
          </section>
        </>}
      </div>
    </div>
  );
}
