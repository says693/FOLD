import type { LearningInsights, PracticeScope } from '@/domain/types';
import type { MilestoneSummary } from '@/domain/milestones';

export function InsightsCard({
  insights,
  onPractice,
  onOpenCards,
  onOpenMistakes,
  onExportDigest,
  milestoneSummary,
}: {
  insights: LearningInsights;
  onPractice: (scope: PracticeScope) => void;
  onOpenCards: (status?: string) => void;
  onOpenMistakes?: () => void;
  onExportDigest?: () => void | Promise<void>;
  milestoneSummary?: MilestoneSummary;
}) {
  const retention = insights.retention;
  if (
    insights.activeCardCount === 0 &&
    insights.draftCount === 0 &&
    insights.pausedCount === 0 &&
    insights.heatmap.length === 0 &&
    insights.mistakeCount === 0 &&
    (retention?.totalReviews ?? 0) === 0 &&
    !onExportDigest
  ) {
    return null;
  }

  const masteryTotal = Math.max(0, insights.mastery.total);
  const masteryWidth = (count: number) =>
    masteryTotal > 0 ? `${Math.max(0, (count / masteryTotal) * 100)}%` : '0%';
  const maxForecast = Math.max(0, ...insights.next7.map((day) => day.count));
  const retentionPct = (value: number | null) => value !== null ? `${value}%` : '—';
  const ratingCategories = [
    { key: 'again', label: '忘记' },
    { key: 'hard', label: '困难' },
    { key: 'good', label: '正确' },
    { key: 'easy', label: '轻松' },
  ] as const;

  return (
    <section className="insights-card" aria-label="学习洞察与自由刷题">
      <div className="insights-head">
        <div>
          <div className="eyebrow">学习概览</div>
          <h2>掌握度与七日预测</h2>
        </div>
        {insights.overdueCount > 0 ? (
          <span className="overdue-badge">已到期 {insights.overdueCount} 张</span>
        ) : null}
      </div>

      <div
        className="mastery-bar"
        role="img"
        aria-label={`掌握度分布，共 ${masteryTotal} 张卡片`}
      >
        <span
          className="mastery-seg mastered"
          style={{ width: masteryWidth(insights.mastery.mastered) }}
        />
        <span
          className="mastery-seg consolidating"
          style={{ width: masteryWidth(insights.mastery.consolidating) }}
        />
        <span
          className="mastery-seg fresh"
          style={{ width: masteryWidth(insights.mastery.fresh) }}
        />
        <span
          className="mastery-seg weak"
          style={{ width: masteryWidth(insights.mastery.weak) }}
        />
      </div>
      <div className="mastery-legend">
        <span className="mastery-key mastered">
          已掌握 <strong>{insights.mastery.mastered}</strong>
        </span>
        <span className="mastery-key consolidating">
          巩固中 <strong>{insights.mastery.consolidating}</strong>
        </span>
        <span className="mastery-key fresh">
          新卡 <strong>{insights.mastery.fresh}</strong>
        </span>
        <span className="mastery-key weak">
          薄弱 <strong>{insights.mastery.weak}</strong>
        </span>
      </div>

      {retention && retention.totalReviews > 0 ? (
        <div className="retention-panel">
          <div className="retention-head">
            <strong>记忆留存率</strong>
            {retention.bestTimeSlot ? (
              <span className="retention-slot-pill">
                最佳时段：{retention.bestTimeSlot.label}（{retention.bestTimeSlot.retentionPct}%）
              </span>
            ) : null}
          </div>
          <div className="retention-kpis">
            <div className="retention-kpi">
              <span>总留存率</span>
              <strong>{retentionPct(retention.overallRetentionPct)}</strong>
            </div>
            <div className="retention-kpi">
              <span>近 7 天</span>
              <strong>{retentionPct(retention.recent7dRetentionPct)}</strong>
            </div>
            <div className="retention-kpi">
              <span>近 30 天</span>
              <strong>{retentionPct(retention.recent30dRetentionPct)}</strong>
            </div>
          </div>
          <div className="rating-dist-bar" role="img" aria-label={`复习评分分布，共 ${retention.ratings.total} 次`}>
            {ratingCategories.map(({ key }) => (
              <span
                key={key}
                className={`rating-seg ${key}`}
                style={{ width: `${retention.ratings.total > 0 ? retention.ratings[key] / retention.ratings.total * 100 : 0}%` }}
              />
            ))}
          </div>
          <div className="rating-legend">
            {ratingCategories.map(({ key, label }) => (
              <span key={key} className={`rating-key ${key}`}>
                {label} <strong>{retention.ratings[key]}</strong>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {milestoneSummary ? (
        <div className="milestones-strip">
          <div className="milestones-head">学习里程碑 · {milestoneSummary.unlockedCount}/{milestoneSummary.totalCount}</div>
          <p className="milestone-next-hint">{milestoneSummary.nextHint}</p>
          <div className="milestone-grid">
            {milestoneSummary.milestones.map((milestone) => (
              <div className={`milestone-pill${milestone.unlocked ? ' unlocked' : ''}`} key={milestone.id}>
                <strong>{milestone.title}</strong>
                <span>{milestone.unlocked ? '✓' : `${milestone.current}/${milestone.target}`}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="forecast-chart" aria-label="未来七日到期卡片预测">
        {insights.next7.map((day) => {
          const height = maxForecast > 0 ? (Math.max(0, day.count) / maxForecast) * 100 : 0;
          return (
            <div className="forecast-col" key={day.date}>
              <span className="forecast-count">{day.count}</span>
              <div className="forecast-track">
                <span
                  className="forecast-fill"
                  style={{ height: `${height}%` }}
                  aria-hidden="true"
                />
              </div>
              <span className="forecast-day">{day.label}</span>
            </div>
          );
        })}
      </div>

      {insights.heatmap.length > 0 ? (
        <div className="heatmap-section" aria-label="过去 84 天复习热力图">
          <div className="eyebrow">过去 84 天</div>
          <div className="heatmap-grid">
            {insights.heatmap.map((cell) => {
              const label = `${cell.date} · ${cell.count} 次复习`;
              return (
                <span
                  key={cell.date}
                  className={`heatmap-cell heatmap-l${cell.level}`}
                  title={label}
                  aria-label={label}
                />
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="insights-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={insights.activeCardCount === 0}
          onClick={() => onPractice({ kind: 'all' })}
        >
          自由刷题 ({insights.activeCardCount})
        </button>
        {insights.weakCount > 0 ? (
          <button
            type="button"
            className="btn btn-subtle"
            onClick={() => onPractice({ kind: 'weak' })}
          >
            薄弱题专项 ({insights.weakCount})
          </button>
        ) : null}
        {insights.draftCount > 0 ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => onOpenCards('draft')}
          >
            处理 {insights.draftCount} 张草稿
          </button>
        ) : null}
        {insights.mistakeCount > 0 && onOpenMistakes ? (
          <button type="button" className="btn btn-ghost" onClick={onOpenMistakes}>
            错题本 ({insights.mistakeCount})
          </button>
        ) : null}
        {onExportDigest ? (
          <button type="button" className="btn btn-ghost" onClick={() => void onExportDigest()}>
            导出学习周报 (.md)
          </button>
        ) : null}
      </div>
      <p className="insights-caption">
        自由刷题仅读取卡片，不会修改 SM-2 排期或今日复习额度。
      </p>
    </section>
  );
}
