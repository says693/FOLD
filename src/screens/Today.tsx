import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  CircleAlert,
  Download,
  FileText,
  GraduationCap,
  ListChecks,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';

import {
  evaluateBackupReminder,
  loadBackupGuardState,
  recordBackupExport,
  snoozeBackupReminder,
} from '@/domain/backup-guard';
import {
  clearCatchupRestore,
  computeCatchupPlan,
  loadCatchupRestore,
  saveCatchupRestore,
} from '@/domain/catchup-plan';
import type { CatchupRestoreSnapshot, CatchupTargetDays } from '@/domain/catchup-plan';
import type { BlockedConcept, LearningInsights, QueuePreview } from '@/domain/types';
import { computeStudyMilestones } from '@/domain/milestones';
import { exportStudyDigestMarkdown } from '@/domain/study-digest';
import { computeWeeklyGoalProgress, loadWeeklyGoalTarget, saveWeeklyGoalTarget } from '@/domain/weekly-goal';
import { BeginnerGuideCard } from '@/components/BeginnerGuideCard';
import { ExamGoalCard } from '@/components/ExamGoalCard';
import { FocusTimerPill } from '@/components/FocusTimerPill';
import { InsightsCard } from '@/components/InsightsCard';
import {
  formatTodayCN,
  greeting,
  intentLabel,
  relativeTime,
  sourceKindLabel,
  trustLabel,
  weekdayCN,
} from '@/lib/format';
import { appService } from '@/services/app-service';
import { downloadText } from '@/services/files';
import { normalizeError } from '@/lib/errors';
import { useApp } from '@/store';

function todayFileStamp(): string {
  const date = new Date();
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

function Seal({ due, served }: { due: number; served: number }) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const total = due + served;
  const fraction = total > 0 ? due / total : 0;
  const dash = circumference * fraction;

  return (
    <div className="seal" title={`今天剩余 ${due} 个到期概念`}>
      <svg className="seal-svg" viewBox="0 0 124 124" aria-hidden="true">
        <circle className="seal-ticks" cx="62" cy="62" r="48" strokeDasharray="1 7.6" />
        <circle className="seal-track" cx="62" cy="62" r={radius} />
        <circle
          className="seal-fill"
          cx="62"
          cy="62"
          r={radius}
          strokeDasharray={`${dash} ${circumference}`}
        />
      </svg>
      <div className="seal-center">
        <span className={`seal-number${due === 0 ? ' zero' : ''}`}>
          {String(due).padStart(2, '0')}
        </span>
        <span className="seal-label">{due === 0 ? '今日清空' : '今日到期'}</span>
      </div>
    </div>
  );
}

export function TodayScreen() {
  const overview = useApp((state) => state.overview);
  const sources = useApp((state) => state.sources);
  const sessions = useApp((state) => state.sessions);
  const model = useApp((state) => state.model);
  const settings = useApp((state) => state.settings);
  const navigate = useApp((state) => state.navigate);
  const refreshAll = useApp((state) => state.refreshAll);
  const saveStudySettings = useApp((state) => state.saveStudySettings);
  const toast = useApp((state) => state.toast);
  const [preview, setPreview] = useState<QueuePreview | null>(null);
  const [insights, setInsights] = useState<LearningInsights | null>(null);
  const [backupState, setBackupState] = useState(() => loadBackupGuardState());
  const [backingUp, setBackingUp] = useState(false);
  const [catchupDays, setCatchupDays] = useState<CatchupTargetDays>(5);
  const [catchupRestore, setCatchupRestore] = useState<CatchupRestoreSnapshot | null>(() => loadCatchupRestore());
  const [catchupBusy, setCatchupBusy] = useState(false);
  const [weeklyGoalTarget, setWeeklyGoalTarget] = useState<number>(() => loadWeeklyGoalTarget());
  const loadRevision = useRef(0);

  const load = useCallback(async () => {
    const revision = ++loadRevision.current;
    await refreshAll();
    const [previewResult, insightsResult] = await Promise.allSettled([
      appService.queuePreview(),
      appService.learningInsights(),
    ]);
    if (revision !== loadRevision.current) return;
    if (previewResult.status === 'fulfilled') setPreview(previewResult.value);
    if (insightsResult.status === 'fulfilled') setInsights(insightsResult.value);
  }, [refreshAll]);

  useEffect(() => {
    void load();
    return () => {
      loadRevision.current += 1;
    };
  }, [load]);

  const due = overview?.dueCount ?? 0;
  const fresh = overview?.newAvailable ?? 0;
  const completed = overview?.completedToday ?? 0;
  const served = overview?.reviewServedToday ?? 0;
  const newServed = overview?.newServedToday ?? 0;
  const newLimit = overview?.newLimit ?? 10;
  const reviewLimit = overview?.reviewLimit ?? 50;
  const reviewRemaining = Math.max(0, reviewLimit - served);
  const totalReviews = insights?.retention?.totalReviews ?? Math.max(
    completed,
    insights?.heatmap.reduce((sum, day) => sum + day.count, 0) ?? 0,
  );
  const backupReminder = evaluateBackupReminder({
    activeCards: overview?.activeCards ?? insights?.activeCardCount ?? 0,
    totalReviews,
    state: backupState,
  });
  const catchupPlan = insights ? computeCatchupPlan({
    overdueCount: insights.overdueCount,
    currentDailyNew: settings?.dailyNew ?? 10,
    currentDailyReview: settings?.dailyReview ?? 50,
    targetDays: catchupDays,
  }) : null;
  const milestoneSummary = insights ? computeStudyMilestones({
    activeCards: overview?.activeCards ?? insights.activeCardCount,
    masteredCards: insights.mastery.mastered,
    totalReviews,
    streakDays: overview?.streakDays ?? 0,
    completedToday: completed,
    dueCount: due,
  }) : undefined;
  const newRemaining = Math.max(0, newLimit - newServed);
  const freshToday = Math.min(fresh, newRemaining);
  const totalDayTarget = Math.max(
    1,
    completed + Math.min(due, reviewRemaining) + freshToday,
  );
  const week = overview?.last7 ?? [];
  const weekMax = Math.max(1, ...week.map((day) => day.reviews));
  const weekTotal = week.reduce((sum, day) => sum + day.reviews, 0);
  const weeklyGoalProgress = computeWeeklyGoalProgress(week, weeklyGoalTarget);
  const blocked: BlockedConcept[] = preview?.blocked ?? [];
  const date = overview?.localDate;

  function updateWeeklyGoal(days: number) {
    setWeeklyGoalTarget(saveWeeklyGoalTarget(days));
  }

  async function exportDigest() {
    if (!insights) return;
    try {
      const mistakes = await appService.listMistakes();
      const markdown = exportStudyDigestMarkdown({
        localDate: insights.localDate,
        streak: overview?.streakDays ?? 0,
        completedToday: completed,
        insights,
        week,
        mistakes,
      });
      const downloaded = downloadText(
        `fold-digest-${insights.localDate}.md`,
        markdown,
        'text/markdown;charset=utf-8',
      );
      if (downloaded) toast('success', '学习周报已导出', 'Markdown 文件已下载。');
      else toast('error', '学习周报导出失败', '当前环境无法下载文件。');
    } catch (error) {
      toast('error', '学习周报导出失败', normalizeError(error).message);
    }
  }

  async function quickBackupJson() {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const result = await appService.exportJsonSnapshot();
      const filename = `fold-cards-${todayFileStamp()}.json`;
      if (typeof result.content !== 'string' || !downloadText(
        filename,
        result.content,
        'application/json;charset=utf-8',
      )) {
        throw new Error('当前环境无法下载文件。');
      }
      setBackupState(recordBackupExport(overview?.activeCards ?? insights?.activeCardCount ?? 0));
      toast('success', 'JSON 快照已备份', '学习数据已下载到本地。');
    } catch (error) {
      toast('error', 'JSON 快照备份失败', normalizeError(error).message);
    } finally {
      setBackingUp(false);
    }
  }

  function snoozeBackup() {
    setBackupState(snoozeBackupReminder(7));
  }

  async function applyCatchup() {
    if (!catchupPlan?.needed || catchupBusy) return;
    setCatchupBusy(true);
    try {
      if (!catchupRestore) {
        const snapshot: CatchupRestoreSnapshot = {
          previousDailyNew: settings?.dailyNew ?? 10,
          previousDailyReview: settings?.dailyReview ?? 50,
          appliedAt: new Date().toISOString(),
          targetDays: catchupDays,
        };
        saveCatchupRestore(snapshot);
        setCatchupRestore(snapshot);
      }
      await saveStudySettings({
        dailyNew: catchupPlan.recommendedDailyNew,
        dailyReview: catchupPlan.recommendedDailyReview,
        timezone: settings?.timezone ?? overview?.timezone ?? 'Asia/Shanghai',
      });
      await load();
      toast('success', '追赶配额已应用', `已按 ${catchupDays} 天计划调整每日新卡与复习上限。`);
    } catch (error) {
      toast('error', '追赶配额应用失败', normalizeError(error).message);
    } finally {
      setCatchupBusy(false);
    }
  }

  async function restoreCatchupSettings() {
    if (!catchupRestore || catchupBusy) return;
    setCatchupBusy(true);
    try {
      await saveStudySettings({
        dailyNew: catchupRestore.previousDailyNew,
        dailyReview: catchupRestore.previousDailyReview,
        timezone: settings?.timezone ?? overview?.timezone ?? 'Asia/Shanghai',
      });
      clearCatchupRestore();
      setCatchupRestore(null);
      await load();
      toast('success', '原配额已恢复', '每日新卡与复习上限已恢复到追赶计划前的设置。');
    } catch (error) {
      toast('error', '恢复原配额失败', normalizeError(error).message);
    } finally {
      setCatchupBusy(false);
    }
  }

  function dismissCatchupRestore() {
    clearCatchupRestore();
    setCatchupRestore(null);
  }

  let heroTitle;
  let heroSub;
  let primaryLabel: string;
  let primaryTarget: 'review' | 'library';
  let eyebrow: string;
  if (due > 0 && reviewRemaining > 0) {
    eyebrow = '今日复习';
    heroTitle = (
      <>
        有 <em>{due}</em> 个概念，等你先想起来。
      </>
    );
    heroSub = '合上书作答。批改只提示可核对之处，最终评级由你决定。';
    primaryLabel = '开始复习';
    primaryTarget = 'review';
  } else if (freshToday > 0) {
    eyebrow = '今日新卡';
    heroTitle = (
      <>
        今天可领 <em>{freshToday}</em> 张新卡。
      </>
    );
    heroSub = `新卡每日上限 ${newLimit} 张${fresh > freshToday ? `（书库共 ${fresh} 张待学）` : ''}。收下草稿后，才会真正进入队列。`;
    primaryLabel = '开始今日新卡';
    primaryTarget = 'review';
  } else if (due > 0 || fresh > 0) {
    eyebrow = '今日额度已满';
    heroTitle = <>今天的额度已经用完。</>;
    heroSub = `今日配额已完成；剩余 ${due} 个到期概念保留原到期日，明天继续。`;
    primaryLabel = '浏览书架';
    primaryTarget = 'library';
  } else {
    eyebrow = '今日已清空';
    heroTitle = <>今天的页，已经合上。</>;
    heroSub = '没有到期复习，也没有新卡。去读一段新材料，或用引导学习准备一节新课。';
    primaryLabel = '去读一段';
    primaryTarget = 'library';
  }

  return (
    <div className="today-screen">
      <div className="scroll today-scroll">
        <div className="today-container">
          <div className="today-head">
            <div>
              <div className="date-line">{formatTodayCN(date)}</div>
              <h1 className="greeting-title">
                {greeting()}，
                <br />
                今天读哪一页？
              </h1>
              <p className="greeting-sub">
                {due > 0
                  ? '先处理到期复习，再决定要不要加新卡。积压会保留真实到期日。'
                  : '从原文开始，而不是从空白卡片开始。每张卡都留着它出生时的那句话。'}
              </p>
            </div>
            <div className="today-head-side">
              <div className="streak">
                <span className="streak-number">
                  {String(overview?.streakDays ?? 0).padStart(2, '0')}
                </span>
                <span className="streak-label">连续天数</span>
              </div>
            </div>
          </div>

          <section className="review-hero">
            <div>
              <div className="hero-eyebrow">{eyebrow}</div>
              <h2 className="hero-title">{heroTitle}</h2>
              <p className="hero-sub">{heroSub}</p>
              <div className="hero-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() =>
                    primaryTarget === 'review'
                      ? navigate({ name: 'review' })
                      : navigate({ name: 'library' })
                  }
                >
                  {primaryTarget === 'review' ? (
                    <ListChecks size={14} aria-hidden="true" />
                  ) : (
                    <BookOpen size={14} aria-hidden="true" />
                  )}
                  {primaryLabel}
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-subtle"
                  onClick={() => navigate({ name: 'study' })}
                >
                  <GraduationCap size={14} aria-hidden="true" />
                  引导学习
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => navigate({ name: 'library' })}
                >
                  浏览书架
                </button>
                <FocusTimerPill />
              </div>
            </div>
            <div className="hero-side">
              <Seal due={due} served={served} />
              <div className="seal-foot">
                已复习 {served} / {reviewLimit}
                <br />
                新卡 {overview?.newServedToday ?? 0} / {newLimit}
              </div>
            </div>
          </section>

          <div className="stat-strip">
            <div className="stat-box">
              <div className="stat-label">到期复习</div>
              <div className="stat-value">
                {due}
                <small> 个概念</small>
              </div>
              <div className="progress-track stat-bar">
                <div
                  className="progress-fill"
                  style={{
                    width: `${reviewLimit > 0 ? Math.min(100, (served / reviewLimit) * 100) : 0}%`,
                  }}
                />
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">今日完成</div>
              <div className="stat-value">
                {completed}
                <small> 次确认</small>
              </div>
              <div className="progress-track stat-bar">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.min(100, (completed / totalDayTarget) * 100)}%` }}
                />
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-label">今日新卡</div>
              <div className="stat-value">
                {freshToday}
                <small> 张{fresh > freshToday ? ` / ${fresh}` : ''}</small>
              </div>
              <div className="progress-track stat-bar">
                <div
                  className="progress-fill"
                  style={{
                    width: `${newLimit > 0 ? Math.min(100, (newServed / newLimit) * 100) : 0}%`,
                  }}
                />
              </div>
            </div>
          </div>

          {blocked.length > 0 ? (
            <div className="blocked-strip">
              <CircleAlert size={15} aria-hidden="true" />
              <div className="blocked-copy">
                <strong>{overview?.blockedCount ?? blocked.length} 个概念被暂停。</strong>{' '}
                {blocked[0].name}：{blocked[0].reason}
                {blocked.length > 1 ? `，另有 ${blocked.length - 1} 个。` : ''}
                <button
                  type="button"
                  className="link"
                  style={{ marginLeft: 8 }}
                  onClick={() => navigate({ name: 'cards', status: 'paused' })}
                >
                  去处理
                </button>
              </div>
            </div>
          ) : null}

          {!settings?.demoMode && model && !model.configured ? (
            <div className="model-banner" style={{ marginTop: 14 }}>
              <Sparkles size={14} aria-hidden="true" />
              <span>
                模型尚未配置。你仍可阅读、手写卡片与自评；对话和自动出卡会保持静默，不会伪造结果。
              </span>
              <button
                type="button"
                className="link"
                onClick={() => navigate({ name: 'settings', section: 'model' })}
              >
                去配置
              </button>
            </div>
          ) : null}

          {backupReminder.shouldRemind ? (
            <div className="backup-reminder-strip" data-level={backupReminder.level} role="region" aria-label="学习数据备份提醒">
              <ShieldAlert size={16} aria-hidden="true" />
              <div className="backup-reminder-copy">
                <strong>{backupReminder.title}</strong>
                <span>{backupReminder.detail}</span>
              </div>
              <div className="backup-reminder-actions">
                <button type="button" className="btn btn-sm btn-primary" disabled={backingUp} onClick={() => void quickBackupJson()}>
                  <Download size={13} aria-hidden="true" />
                  {backingUp ? '正在备份…' : '一键备份 JSON'}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={backingUp} onClick={snoozeBackup}>
                  7 天后再提醒
                </button>
              </div>
            </div>
          ) : null}

          {catchupPlan?.needed ? (
            <section className="catchup-panel" aria-label="积压追赶计划">
              <div className="catchup-head">
                <strong>{catchupPlan.headline}</strong>
                <span>{catchupPlan.detail}</span>
              </div>
              <div className="catchup-targets" role="group" aria-label="选择追赶天数">
                {([3, 5, 7] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    className={`btn btn-sm ${catchupDays === days ? 'btn-primary' : 'btn-ghost'}`}
                    aria-pressed={catchupDays === days}
                    disabled={catchupBusy}
                    onClick={() => setCatchupDays(days)}
                  >
                    {days} 天
                  </button>
                ))}
              </div>
              <div className="catchup-actions">
                <button type="button" className="btn btn-sm btn-primary" disabled={catchupBusy} onClick={() => void applyCatchup()}>
                  {catchupBusy ? '正在保存…' : '应用追赶配额'}
                </button>
                {catchupRestore ? (
                  <button type="button" className="btn btn-sm btn-ghost" disabled={catchupBusy} onClick={() => void restoreCatchupSettings()}>
                    恢复原配额
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}

          {!catchupPlan?.needed && catchupRestore && insights && insights.overdueCount === 0 ? (
            <section className="catchup-restore-banner" aria-label="恢复追赶前配额">
              <span>积压已清空。可以恢复追赶计划前的每日配额，或保留当前设置。</span>
              <div className="catchup-actions">
                <button type="button" className="btn btn-sm btn-subtle" disabled={catchupBusy} onClick={() => void restoreCatchupSettings()}>
                  恢复原配额
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={catchupBusy} onClick={dismissCatchupRestore}>
                  保持当前配额
                </button>
              </div>
            </section>
          ) : null}

          <section className="today-section">
            <div className="section-head">
              <div className="eyebrow">
                <TrendingUp size={12} style={{ verticalAlign: -2, marginRight: 6 }} aria-hidden="true" />
                过去七天
              </div>
              <div className="section-head-actions">
                <span className="faint small">{weekTotal} 次复习</span>
              </div>
            </div>
            <div className="week-panel">
              <div className="week-head">
                <div>
                  <div className="week-total">
                    {weekTotal}
                    <small>次</small>
                  </div>
                  <div className="faint small">只统计已确认的复习，不使用预测值。</div>
                </div>
                <CalendarDays size={16} className="faint" aria-hidden="true" />
              </div>
              <div className="week-bars">
                {week.map((day) => (
                  <div
                    key={day.date}
                    className={`week-col${day.date === date ? ' today' : ''}`}
                  >
                    <div className="week-track">
                      <div
                        className="week-fill"
                        style={{
                          height: `${day.reviews > 0 ? Math.max(10, (day.reviews / weekMax) * 100) : 0}%`,
                        }}
                        title={`${day.date} · ${day.reviews} 次`}
                      />
                    </div>
                    <span className="week-day">{weekdayCN(day.date).slice(-1)}</span>
                  </div>
                ))}
              </div>
              <div className="weekly-goal-bar">
                <div className="weekly-goal-head">
                  <span className={`weekly-goal-status${weeklyGoalProgress.achieved ? ' achieved' : ''}`}>
                    {weeklyGoalProgress.statusLabel}
                  </span>
                  <div className="weekly-goal-target" role="group" aria-label="每周学习天数目标">
                    <span className="faint small">目标</span>
                    {[3, 4, 5, 6, 7].map((days) => (
                      <button
                        key={days}
                        type="button"
                        className={`weekly-goal-btn${weeklyGoalTarget === days ? ' active' : ''}`}
                        aria-pressed={weeklyGoalTarget === days}
                        onClick={() => updateWeeklyGoal(days)}
                      >
                        {days}天
                      </button>
                    ))}
                  </div>
                </div>
                <div
                  className="weekly-goal-track"
                  role="progressbar"
                  aria-label="本周学习目标进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={weeklyGoalProgress.pct}
                >
                  <div
                    className={`weekly-goal-fill${weeklyGoalProgress.achieved ? ' achieved' : ''}`}
                    style={{ width: `${weeklyGoalProgress.pct}%` }}
                  />
                </div>
              </div>
            </div>
          </section>

          <div className="today-columns">
            {sessions.length > 0 ? (
              <section className="today-section">
                <div className="section-head">
                  <div className="eyebrow">最近的线索</div>
                  <button
                    type="button"
                    className="link small"
                    onClick={() => navigate({ name: 'library' })}
                  >
                    全部
                  </button>
                </div>
                <div className="recent-list">
                  {sessions.slice(0, 4).map((session) => (
                    <button
                      key={session.id}
                      type="button"
                      className="recent-row"
                      onClick={() => navigate({ name: 'session', sessionId: session.id })}
                    >
                      <span className="recent-spine" />
                      <span className="recent-main">
                        <span className="recent-title">{session.seedName}</span>
                        <span className="recent-meta">
                          <span>{intentLabel(session.intent)}</span>
                          <span>·</span>
                          <span>{session.messageCount} 条消息</span>
                          <span>·</span>
                          <span>{relativeTime(session.updatedAt)}</span>
                        </span>
                      </span>
                      <span className="recent-arrow" aria-hidden="true">
                        ↗
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            {sources.length > 0 ? (
              <section className="today-section">
                <div className="section-head">
                  <div className="eyebrow">正在读</div>
                  <button
                    type="button"
                    className="link small"
                    onClick={() => navigate({ name: 'library' })}
                  >
                    书架
                  </button>
                </div>
                <div>
                  {sources.slice(0, 4).map((source) => (
                    <button
                      key={source.id}
                      type="button"
                      className="source-mini-row"
                      onClick={() => navigate({ name: 'reader', sourceId: source.id })}
                    >
                      <span className="source-mini-badge">{source.title.slice(0, 1)}</span>
                      <span className="recent-main">
                        <span className="recent-title">{source.title}</span>
                        <span className="recent-meta">
                          <span>{trustLabel(source.trustTier)}</span>
                          <span>·</span>
                          <span>{sourceKindLabel(source.kind)}</span>
                          <span>·</span>
                          <span>{source.chunkCount} 个片段</span>
                        </span>
                      </span>
                      <FileText size={14} className="faint" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </div>

          {insights ? (
            <InsightsCard
              insights={insights}
              milestoneSummary={milestoneSummary}
              onPractice={(scope) => navigate({ name: 'practice', scope })}
              onOpenCards={(status) => navigate({ name: 'cards', status })}
              onOpenMistakes={() => navigate({ name: 'mistakes' })}
              onExportDigest={exportDigest}
            />
          ) : null}
          {insights ? (
            <ExamGoalCard
              insights={insights}
              studySettings={settings ? { dailyNew: settings.dailyNew, dailyReview: settings.dailyReview } : null}
              localDate={insights.localDate}
              onAppliedSettings={load}
            />
          ) : null}
          <BeginnerGuideCard
            sourcesCount={sources.length}
            activeCards={insights?.activeCardCount ?? 0}
            completedToday={completed}
            streak={overview?.streakDays ?? 0}
            onNavigate={(view) => navigate(view)}
          />

          <div className="today-footnote">
            <span>调度器 FOLD-SM2E-1 · {overview?.timezone ?? 'Asia/Shanghai'}</span>
            <span>不会伪造到期日</span>
          </div>
        </div>
      </div>
    </div>
  );
}
