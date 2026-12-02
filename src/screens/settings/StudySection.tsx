import { ChevronDown, Clock3, Layers, Repeat2, Save } from 'lucide-react';
import { NumberControl, Spinner } from '@/components/ui';
import { PanelHeading, SettingsRow } from './shared';

const TIMEZONES = [
  ['Asia/Shanghai', '中国标准时间 · 上海'],
  ['Asia/Hong_Kong', '香港时间'],
  ['Asia/Tokyo', '日本标准时间 · 东京'],
  ['Asia/Singapore', '新加坡时间'],
  ['Europe/London', '英国时间 · 伦敦'],
  ['America/New_York', '美国东部时间 · 纽约'],
  ['UTC', '协调世界时 · UTC'],
];

interface StudySectionProps {
  dailyNew: number;
  dailyReview: number;
  timezone: string;
  studyDirty: boolean;
  savingStudy: boolean;
  setDailyNew: (value: number) => void;
  setDailyReview: (value: number) => void;
  setTimezone: (value: string) => void;
  saveStudy: () => Promise<void>;
}

export function StudySection({
  dailyNew, dailyReview, timezone, studyDirty, savingStudy,
  setDailyNew, setDailyReview, setTimezone, saveStudy,
}: StudySectionProps) {
  return (
    <>
      <PanelHeading title="学习节奏" detail="每日预算与到期时区">
        {studyDirty ? <span className="settings-dirty-badge">未保存更改</span> : null}
      </PanelHeading>
      <fieldset className="settings-fieldset settings-list" aria-label="学习设置" disabled={savingStudy}>
        <SettingsRow icon={Layers} label="每日新卡上限" detail="只限制每天领取的新卡">
          <div role="group" aria-label="每日新卡上限">
            <NumberControl value={dailyNew} onChange={setDailyNew} min={1} max={200} />
          </div>
        </SettingsRow>
        <SettingsRow icon={Repeat2} label="每日复习上限" detail="积压保留原到期日">
          <div role="group" aria-label="每日复习上限">
            <NumberControl value={dailyReview} onChange={setDailyReview} min={1} max={500} />
          </div>
        </SettingsRow>
        <SettingsRow icon={Clock3} label="本地时区" detail="用于计算复习到期日">
          <div className="settings-timezone">
            <select className="select" aria-label="本地时区" value={timezone} onChange={(event) => setTimezone(event.target.value)}>
              {!TIMEZONES.some(([value]) => value === timezone) ? <option value={timezone}>{timezone}</option> : null}
              {TIMEZONES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden />
          </div>
        </SettingsRow>
      </fieldset>
      <div className="settings-actions">
        <button type="button" className="btn btn-primary" disabled={savingStudy} onClick={() => void saveStudy()}>
          {savingStudy ? <Spinner size={15} /> : <Save size={15} aria-hidden />}
          保存学习设置
        </button>
      </div>
    </>
  );
}
