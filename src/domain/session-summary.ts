import type { ReviewGrade } from './types';

export const MAX_SESSION_ENTRIES = 1000;

export interface ReviewSessionEntry {
  attemptId: string;
  cardId: string;
  conceptName: string;
  grade: ReviewGrade;
  latencyMs: number | null;
  intervalDays: number;
  alreadyExisted?: boolean;
}

export interface ReviewSessionStats {
  totalConfirmed: number;
  gradeCounts: Record<ReviewGrade, number>;
  retentionPct: number | null;
  avgLatencyMs: number | null;
  relearningCount: number;
  summaryText: string;
}

function isReviewGrade(value: unknown): value is ReviewGrade {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function recordSessionEntry(
  entries: readonly ReviewSessionEntry[],
  next: ReviewSessionEntry,
): ReviewSessionEntry[] {
  const attemptId = typeof next.attemptId === 'string' ? next.attemptId.trim() : '';
  if (attemptId && entries.some((entry) => entry.attemptId.trim() === attemptId)) return entries.slice();

  const entry = {
    ...next,
    attemptId: attemptId || next.attemptId,
    grade: isReviewGrade(next.grade) ? next.grade : 2,
  };
  return [...entries, entry].slice(-MAX_SESSION_ENTRIES);
}

export function summarizeReviewSession(entries: readonly ReviewSessionEntry[]): ReviewSessionStats {
  const gradeCounts: Record<ReviewGrade, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  let latencyTotal = 0;
  let latencyCount = 0;

  for (const entry of entries) {
    if (isReviewGrade(entry.grade)) gradeCounts[entry.grade] += 1;
    if (typeof entry.latencyMs === 'number' && Number.isFinite(entry.latencyMs) && entry.latencyMs >= 0) {
      latencyTotal += entry.latencyMs;
      latencyCount += 1;
    }
  }

  const totalConfirmed = entries.length;
  const retentionPct = totalConfirmed === 0
    ? null
    : Math.round(((gradeCounts[2] + gradeCounts[3]) / totalConfirmed) * 100);
  const avgLatencyMs = latencyCount === 0 ? null : Math.round(latencyTotal / latencyCount);
  let summaryText = '';

  if (retentionPct !== null) {
    summaryText = `本轮已确认 ${totalConfirmed} 张，记住率 ${retentionPct}%`;
    if (avgLatencyMs !== null) {
      const duration = avgLatencyMs >= 1000
        ? `${Math.round(avgLatencyMs / 1000)} 秒`
        : avgLatencyMs >= 500 ? '1 秒' : '<1 秒';
      summaryText += `，均速 ${duration}`;
    }
  }

  return {
    totalConfirmed,
    gradeCounts,
    retentionPct,
    avgLatencyMs,
    relearningCount: gradeCounts[0],
    summaryText,
  };
}
