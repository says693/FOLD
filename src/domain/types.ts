import type { RetentionAnalytics } from './retention';

export type Theme = 'ink' | 'paper';
export type LearningIntent = 'learn' | 'review' | 'unspecified';
export type ExerciseOrigin = 'source_exact' | 'adapted' | 'generated' | 'unspecified';
export type CardMode = 'ai' | 'self';
export type CardStatus = 'draft' | 'active' | 'paused' | 'archived';
export type CardKind = 'recall' | 'guided';
export type ScheduleStateName = 'new' | 'learning' | 'review' | 'relearning';
export type SourceOrigin =
  | 'import'
  | 'sample'
  | 'external'
  | 'revision'
  | 'guided_catalog'
  | 'guided_custom';
export type SourceKind = string;
export type Verdict = 'correct' | 'partial' | 'wrong' | 'insufficient_evidence';
export type AttemptStatus =
  | 'awaiting'
  | 'grading'
  | 'awaiting_self'
  | 'ai_failed'
  | 'feedback'
  | 'insufficient'
  | 'objected'
  | 'confirmed'
  | 'abandoned';
export type ProviderId = 'deepseek' | 'openai' | 'openrouter' | 'ollama' | 'custom';
export type MessageRole = 'user' | 'assistant' | 'system';
export type MessageStatus = 'streaming' | 'complete' | 'failed' | 'aborted';
export type SchedulerId = 'fold-sm2e-1';
export type ReviewGrade = 0 | 1 | 2 | 3;

export interface IntervalPreview {
  intervalDays: number;
  dueOn: string;
  state: ScheduleStateName;
  label: string;
}

export type IntervalPreviews = Record<ReviewGrade, IntervalPreview>;

export interface ApiError {
  code: string;
  message: string;
}

export class DomainError extends Error implements ApiError {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }

  toApiError(): ApiError {
    return { code: this.code, message: this.message };
  }
}

export interface ExternalSourceMeta {
  catalogId?: string;
  publisher?: string;
  url?: string;
  license?: string;
  scope?: string;
}

export interface SourceRecord {
  id: string;
  title: string;
  kind: string;
  origin: SourceOrigin;
  trustTier: 0 | 1 | 2;
  note: string | null;
  externalMeta?: ExternalSourceMeta;
  createdAt: string;
  lastReadAt: string | null;
  archivedAt: string | null;
}

export interface SourceRevisionRecord {
  id: string;
  sourceId: string;
  revisionNo: number;
  content: string;
  contentHash: string;
  label: string | null;
  createdAt: string;
}

export interface ChunkRecord {
  id: string;
  sourceId: string;
  revisionId: string;
  ordinal: number;
  heading: string | null;
  locator: string | null;
  quoteExact: string;
  prefix: string;
  suffix: string;
  startUtf16: number;
  endUtf16: number;
  createdAt: string;
}

export interface ConceptRecord {
  id: string;
  sourceId: string | null;
  chunkId: string | null;
  name: string;
  origin: string;
  state: ScheduleStateName;
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  dueOn: string | null;
  lastReviewedAt: string | null;
  scheduler: SchedulerId;
  createdAt: string;
  archivedAt: string | null;
}

export interface GuidedCardMeta {
  lessonId: string;
  position: number;
  explanation: string;
  example: string;
  correction: string;
  sourceId: string;
}

export interface CardRecord {
  id: string;
  conceptId: string;
  sessionId: string | null;
  kind: CardKind;
  status: CardStatus;
  mode: CardMode;
  currentRevisionId: string | null;
  pausedReason: string | null;
  guidedMeta?: GuidedCardMeta;
  tags?: string[];
  mistakeNote?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface CardRevisionRecord {
  id: string;
  cardId: string;
  revisionNo: number;
  question: string;
  answer: string;
  evidenceChunkId: string | null;
  evidenceExcerpt: string;
  exerciseOrigin: ExerciseOrigin;
  originNote: string | null;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  parentId: string | null;
  forkMessageId: string | null;
  forkChunkId: string | null;
  forkExact: string | null;
  seedName: string;
  conceptId: string | null;
  kind: string;
  intent: LearningIntent;
  summary: string | null;
  depth: number;
  parentAnchor: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  sessionId: string;
  ordinal: number;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  error: string | null;
  cites: string[];
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface EvidenceRef {
  chunkId: string;
  excerpt: string;
  sourceTitle: string | null;
  label: string | null;
  matched: boolean;
}

export interface Feedback {
  verdict: Verdict;
  hits: string[];
  observedErrors: string[];
  missingPoints: string[];
  hint: string | null;
  evidence: EvidenceRef[];
  note: string | null;
  model: string | null;
}

export interface PracticeAnswer {
  answer: string;
  hintUsed: boolean;
  at: string;
}

export interface DailyAssignmentRecord {
  id: string;
  localDate: string;
  timezone: string;
  conceptId: string;
  cardId: string;
  revisionId: string;
  kind: 'new' | 'review';
  attemptId: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AttemptRecord {
  id: string;
  assignmentId: string | null;
  conceptId: string;
  cardId: string;
  revisionId: string;
  frozenRevision?: CardRevisionRecord;
  localDate: string;
  firstAnswer: string;
  draft: string;
  hintUsed: boolean;
  hintText: string | null;
  practiceAnswers: PracticeAnswer[];
  feedback: Feedback | null;
  verdict: Verdict | null;
  suggestedGrade: ReviewGrade | null;
  feedbackMode: 'ai' | 'self' | null;
  aiError: string | null;
  status: AttemptStatus;
  isDemo: boolean;
  startedAt: string;
  answeredAt: string | null;
  feedbackAt: string | null;
  confirmedAt: string | null;
  latencyMs: number | null;
}

export interface ReviewRecord {
  id: string;
  attemptId: string;
  conceptId: string;
  cardId: string;
  revisionId: string;
  grade: ReviewGrade;
  mode: 'ai' | 'self';
  scheduler: SchedulerId;
  localDate: string;
  stateBefore: string;
  stateAfter: string;
  reviewedAt: string;
}

export interface ObjectionRecord {
  id: string;
  attemptId: string;
  reason: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt: string | null;
}

export interface IdempotencyRecord {
  key: string;
  command: string;
  payloadHash: string;
  /** Stored without `overview`; it is rebuilt from current state when a key is replayed. */
  response: Omit<ReviewResult, 'overview'> & { overview?: Overview };
  createdAt: string;
}

export interface EventLogRecord {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface GuidedRoundRecord {
  roundNo: number;
  attemptIds: string[];
  startedAt: string;
}

export interface GuidedLessonRecord {
  id: string;
  topic: string;
  title: string;
  overview: string;
  sourceId: string;
  revisionId: string;
  cardIds: string[];
  rounds: GuidedRoundRecord[];
  createdAt: string;
  resetAt: string | null;
}

export interface ModelConfig {
  provider: ProviderId;
  baseUrl: string;
  model: string;
  temperature: number;
  apiKey: string;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface ModelStatus {
  configured: boolean;
  provider: ProviderId | string;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  temperature?: number;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface StudySettings {
  dailyNew: number;
  dailyReview: number;
  timezone: string;
  theme: Theme;
  demoMode: boolean;
  onboarded: boolean;
}

export interface GuidedSource {
  id: string;
  title: string;
  publisher: string;
  url: string;
  license: string;
  scope: string;
  text: string;
}

export interface GuidedSourceProof {
  label: string;
  excerpt: string;
  url?: string;
  material?: string;
}

export interface GuidedProgress {
  lesson: { id: string; title: string; topic: string; overview?: string };
  current: number;
  total: number;
}

export type GuidedRun = GuidedProgress &
  (
    | {
        stage: 'read';
        cardId: string;
        explanation: string;
        example: string;
        source?: GuidedSourceProof;
      }
    | {
        stage: 'question';
        attemptId: string;
        prompt: string;
        draft?: string;
      }
    | {
        stage: 'compare';
        attemptId: string;
        prompt: string;
        answer: string | null;
        referenceAnswer: string;
        correction?: string;
        source?: GuidedSourceProof;
      }
    | {
        stage: 'done';
        completed: number;
        nextDueLabel?: string;
        reviewAvailable: boolean;
      }
  );

export interface GuidedStatus {
  modelConfigured: boolean;
  demoMode: boolean;
  run: GuidedRun | null;
}

export interface PreparedLessonItem {
  explanation: string;
  example: string;
  question: string;
  answer: string;
  correction: string;
  sourceId: string;
  quote: string;
}

export interface PreparedLesson {
  title: string;
  overview: string;
  items: PreparedLessonItem[];
}

export interface SourceSummary {
  id: string;
  title: string;
  kind: string;
  origin: SourceOrigin;
  trustTier: number;
  revisionCount: number;
  currentRevisionNo: number;
  chunkCount: number;
  createdAt: string;
  lastReadAt: string | null;
  archived: boolean;
  note: string | null;
  externalMeta?: ExternalSourceMeta;
}

export interface RevisionSummary {
  id: string;
  revisionNo: number;
  label: string | null;
  createdAt: string;
  contentHash: string;
  charCount: number;
}

export interface SourceDetail {
  source: SourceSummary;
  revision: SourceRevisionRecord;
  revisions: RevisionSummary[];
  chunks: ChunkView[];
}

export interface ChunkView {
  id: string;
  sourceId: string;
  revisionId: string;
  ordinal: number;
  heading: string | null;
  locator: string | null;
  quoteExact: string;
  prefix: string;
  suffix: string;
  startUtf16: number;
  endUtf16: number;
  sessionCount: number;
  cardCount: number;
  createdAt: string;
}

export interface ChunkInput {
  sourceId: string;
  revisionId: string;
  quoteExact: string;
  prefix: string;
  suffix: string;
  startUtf16: number;
  endUtf16: number;
  heading?: string | null;
  locator?: string | null;
}

export interface SessionSummary {
  id: string;
  parentId: string | null;
  seedName: string;
  kind: string;
  intent: LearningIntent;
  depth: number;
  forkChunkId: string | null;
  forkMessageId: string | null;
  forkExact: string | null;
  parentAnchor: string | null;
  conceptId: string | null;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  messageCount: number;
  lastMessage: string | null;
  forkCount: number;
}

export interface MessageView {
  id: string;
  sessionId: string;
  ordinal: number;
  role: MessageRole;
  content: string;
  status: MessageStatus;
  error: string | null;
  cites: string[];
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface SessionDetail {
  session: SessionSummary;
  messages: MessageView[];
  parent: SessionSummary | null;
  chunk: ChunkView | null;
  source: SourceSummary | null;
  drafts: CardSummary[];
}

export interface ConceptView {
  id: string;
  name: string;
  sourceId: string | null;
  chunkId: string | null;
  origin: string;
  state: ScheduleStateName;
  ease: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  dueOn: string | null;
  lastReviewedAt: string | null;
  scheduler: SchedulerId;
  createdAt: string;
  archived: boolean;
}

export interface CardSummary {
  id: string;
  conceptId: string;
  conceptName: string;
  kind: CardKind;
  status: CardStatus;
  mode: CardMode;
  question: string;
  answerPreview: string;
  exerciseOrigin: ExerciseOrigin;
  evidenceExcerpt: string;
  sourceId: string | null;
  sourceTitle: string | null;
  revisionId: string | null;
  updatedAt: string;
  dueOn: string | null;
  pausedReason: string | null;
  reps: number;
  lapses: number;
  tags?: string[];
  mistakeNote?: string | null;
}

export interface CardDetail {
  summary: CardSummary;
  concept: ConceptView;
  revisions: CardRevisionRecord[];
  evidence: ChunkView | null;
  tags?: string[];
  mistakeNote?: string | null;
}

export interface AttemptView {
  id: string;
  conceptId: string;
  cardId: string;
  revisionId: string;
  firstAnswer: string;
  draft: string;
  hintUsed: boolean;
  hintText: string | null;
  practiceAnswers: PracticeAnswer[];
  feedback: Feedback | null;
  verdict: Verdict | null;
  suggestedGrade: ReviewGrade | null;
  feedbackMode: 'ai' | 'self' | null;
  aiError: string | null;
  status: AttemptStatus;
  isDemo: boolean;
  startedAt: string;
  answeredAt: string | null;
  latencyMs: number | null;
  card: CardSummary;
  revision: CardRevisionRecord;
  concept: ConceptView;
}

export interface QueueStats {
  dueCount: number;
  newAvailable: number;
  reviewServedToday: number;
  newServedToday: number;
  reviewLimit: number;
  newLimit: number;
  reviewRemaining: number;
  newRemaining: number;
  completedToday: number;
  backlog: number;
  blockedCount: number;
}

export interface BlockedConcept {
  conceptId: string;
  name: string;
  reason: string;
  dueOn: string | null;
}

export interface Task {
  assignmentId: string;
  kind: 'new' | 'review';
  dueOn: string | null;
  attempt: AttemptView;
  stats: QueueStats;
  intervalPreviews?: IntervalPreviews;
}

export interface TaskOutcome {
  task: Task | null;
  blocked: BlockedConcept[];
  stats: QueueStats;
  message: string | null;
}

export interface DayCount {
  date: string;
  label: string;
  reviews: number;
}

export interface Overview {
  localDate: string;
  timezone: string;
  dueCount: number;
  newAvailable: number;
  completedToday: number;
  reviewServedToday: number;
  newServedToday: number;
  reviewLimit: number;
  newLimit: number;
  backlog: number;
  blockedCount: number;
  drafts: number;
  activeCards: number;
  totalConcepts: number;
  streakDays: number;
  last7: DayCount[];
}

export interface ReviewResult {
  reviewId: string;
  attemptId: string;
  conceptId: string;
  grade: ReviewGrade;
  mode: 'ai' | 'self';
  intervalDays: number;
  dueOn: string;
  state: ScheduleStateName;
  nextDueLabel: string;
  alreadyExisted: boolean;
  overview: Overview;
}

export interface ExportResult {
  path: string;
  rows: number;
  bytes: number;
  content?: string;
}

export interface BooleanResult {
  ok: boolean;
  changed: boolean;
}

export interface ConfirmReviewInput {
  attemptId: string;
  grade: number;
  idempotencyKey: string;
}

export interface CardUpdateResult {
  card: CardDetail;
  semanticChange: boolean;
  needsScheduleDecision: boolean;
}

export interface CardDraftInput {
  conceptName: string;
  question: string;
  answer: string;
  evidenceChunkId: string | null;
  evidenceExcerpt: string;
  exerciseOrigin: ExerciseOrigin;
  originNote: string | null;
  mode: CardMode;
  sessionId: string | null;
  tags?: string[];
}

export interface CardRevisionInput {
  question: string;
  answer: string;
  evidenceChunkId: string | null;
  evidenceExcerpt: string;
  exerciseOrigin: ExerciseOrigin;
  originNote: string | null;
}

export interface ModelConfigInput {
  provider: ProviderId | string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  temperature?: number;
}

export interface StudySettingsInput {
  dailyNew: number;
  dailyReview: number;
  timezone: string;
  theme?: Theme;
  demoMode?: boolean;
}

export interface TestModelResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  model: string;
}

export interface CardGenerationResult {
  draft: CardDetail;
  evidence: EvidenceRef;
}

export interface QueuePreview {
  stats: QueueStats;
  due: CardSummary[];
  new: CardSummary[];
  blocked: BlockedConcept[];
}

export interface SourceAnnotation {
  chunkId: string;
  quoteExact: string;
  heading: string | null;
  locator: string | null;
  startUtf16: number;
  endUtf16: number;
  sessionId: string | null;
  sessionName: string | null;
  cardId: string | null;
  cardQuestion: string | null;
  kind: 'session' | 'card' | 'both' | 'none';
}

export interface SessionCreateInput {
  chunkId?: string | null;
  parentId?: string | null;
  forkMessageId?: string | null;
  name?: string | null;
  intent?: LearningIntent;
  kind?: string | null;
}

export interface ImportSourceInput {
  title: string;
  kind: string;
  text: string;
  label?: string | null;
  origin?: SourceOrigin | null;
  note?: string | null;
  replaceSourceId?: string | null;
  externalMeta?: ExternalSourceMeta;
}

export interface ChatMessage {
  role: MessageRole;
  content: string;
}

export type CloudRequestPurpose =
  | 'chat'
  | 'grade'
  | 'generate_card'
  | 'generate_lesson'
  | 'test_connection';

export interface CloudRequestPreview {
  id: string;
  purpose: CloudRequestPurpose;
  provider: ProviderId | string;
  endpoint: string;
  model: string;
  messageCount: number;
  charCount: number;
  payloadPreview: string;
  messages: ChatMessage[];
}

export interface FoldSettingEntry {
  key: string;
  value: string;
  updatedAt: string;
}

export interface FoldExportSnapshot {
  format: 'fold-export/1';
  schemaVersion: 'fold-export/1';
  exportedAt: string;
  appVersion: string;
  scheduler: SchedulerId;
  note: string;
  counts: {
    sources: number;
    sourceRevisions: number;
    chunks: number;
    concepts: number;
    cards: number;
    cardRevisions: number;
    sessions: number;
    messages: number;
    attempts: number;
    reviews: number;
    dailyAssignments: number;
    guidedLessons: number;
  };
  data: {
    sources: SourceRecord[];
    sourceRevisions: SourceRevisionRecord[];
    chunks: ChunkRecord[];
    concepts: ConceptRecord[];
    cards: CardRecord[];
    cardRevisions: CardRevisionRecord[];
    sessions: SessionRecord[];
    messages: MessageRecord[];
    attempts: AttemptRecord[];
    reviews: ReviewRecord[];
    dailyAssignments: DailyAssignmentRecord[];
    objections: ObjectionRecord[];
    guidedLessons: GuidedLessonRecord[];
    settings: FoldSettingEntry[];
  };
}

export interface FoldDatabaseState {
  version: 2;
  onboarded: boolean;
  sampleLoaded: boolean;
  study: StudySettings;
  modelMeta: Omit<ModelConfig, 'apiKey'>;
  sources: SourceRecord[];
  sourceRevisions: SourceRevisionRecord[];
  chunks: ChunkRecord[];
  concepts: ConceptRecord[];
  cards: CardRecord[];
  cardRevisions: CardRevisionRecord[];
  sessions: SessionRecord[];
  messages: MessageRecord[];
  dailyAssignments: DailyAssignmentRecord[];
  attempts: AttemptRecord[];
  reviews: ReviewRecord[];
  objections: ObjectionRecord[];
  idempotency: IdempotencyRecord[];
  eventLog: EventLogRecord[];
  guidedLessons: GuidedLessonRecord[];
  studyDraft: string;
}

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'error';
  title: string;
  detail?: string;
}

export interface Bootstrap {
  appVersion: string;
  storageDriver: string;
  isFirstRun: boolean;
  guidedReady: boolean;
  model: ModelStatus;
  settings: StudySettings;
  overview: Overview;
  sources: SourceSummary[];
  sessions: SessionSummary[];
  sampleLoaded: boolean;
}

export interface SettingsView {
  model: ModelStatus;
  study: StudySettings;
  storageDriver: string;
  appVersion: string;
  sampleLoaded: boolean;
}

export type BatchCardFormat = 'qa' | 'delimiter' | 'tsv' | 'csv' | 'markdown' | 'cloze' | 'unknown';

export interface BatchParsedCard {
  conceptName: string;
  question: string;
  answer: string;
  tags?: string[];
}

export interface BatchParseResult {
  detectedFormat: BatchCardFormat;
  items: BatchParsedCard[];
  skipped: Array<{ line: number; reason: string }>;
}

export interface ExtractedSourceCard {
  conceptName: string;
  question: string;
  answer: string;
  quoteExact: string;
  prefix: string;
  suffix: string;
  startUtf16: number;
  endUtf16: number;
  heading: string | null;
  locator: string | null;
}

export interface BatchImportResult {
  createdCount: number;
  autoAccepted: boolean;
  cards: CardSummary[];
}

export interface ExtractCardsResult {
  createdCount: number;
  skippedDuplicates: number;
  cards: CardSummary[];
}

export interface PracticeScope {
  kind: 'all' | 'weak' | 'source' | 'tag';
  sourceId?: string | null;
  tag?: string | null;
  shuffle?: boolean;
}

export interface PracticeCardItem {
  cardId: string;
  conceptId: string;
  conceptName: string;
  question: string;
  answer: string;
  evidenceExcerpt: string;
  sourceTitle: string | null;
  sourceId: string | null;
  lapses: number;
  state: ScheduleStateName;
  dueOn: string | null;
  tags?: string[];
}

export interface TagCount {
  tag: string;
  count: number;
}

export type BulkCardAction = 'accept' | 'pause' | 'resume' | 'archive' | 'addTag';

export interface BulkCardActionResult {
  affectedCount: number;
  skippedCount: number;
}

export interface StudyPackCard {
  conceptName: string;
  question: string;
  answer: string;
  evidenceExcerpt?: string;
  tags?: string[];
}

export interface StudyPackV1 {
  format: 'fold-pack/1';
  title: string;
  description: string;
  category?: string;
  tags: string[];
  exportedAt?: string;
  source?: { title: string; kind?: SourceKind; content: string } | null;
  cards: StudyPackCard[];
}

export interface StarterPackMeta extends StudyPackV1 {
  id: string;
  difficulty: '入门' | '进阶' | '考试冲刺';
  estimatedMinutes: number;
}

export interface StudyPackImportResult {
  packTitle: string;
  sourceId: string | null;
  createdCards: number;
  skippedDuplicates: number;
  tags: string[];
}

export interface LearningInsights {
  localDate: string;
  activeCardCount: number;
  draftCount: number;
  pausedCount: number;
  weakCount: number;
  overdueCount: number;
  mastery: { fresh: number; consolidating: number; mastered: number; weak: number; total: number };
  next7: Array<{ date: string; label: string; count: number }>;
  practiceSources: Array<{ id: string; title: string; count: number }>;
  heatmap: HeatmapCell[];
  mistakeCount: number;
  retention?: RetentionAnalytics;
}

export interface HeatmapCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface MistakeEntry {
  cardId: string;
  cardStatus?: CardStatus;
  conceptId: string;
  conceptName: string;
  question: string;
  answer: string;
  evidenceExcerpt: string;
  sourceTitle: string | null;
  tags: string[];
  lapses: number;
  state: ScheduleStateName;
  wrongCount: number;
  partialCount: number;
  latestObservedErrors: string[];
  mistakeNote: string | null;
  lastAttemptAt: string | null;
}

export interface ExamGoal {
  title: string;
  targetDate: string;
  updatedAt: string;
}

export interface ExamPacing {
  daysLeft: number;
  isPast: boolean;
  totalPending: number;
  activeCards: number;
  draftCount: number;
  dueOrOverdueCount: number;
  recommendedDailyNew: number;
  recommendedDailyReview: number;
  statusLabel: string;
  feasibility: 'comfortable' | 'steady' | 'intense' | 'overdue';
}

export type View =
  | { name: 'onboarding' }
  | { name: 'study' }
  | { name: 'today' }
  | { name: 'library'; openImport?: boolean }
  | {
      name: 'reader';
      sourceId: string;
      revisionId?: string | null;
      focusChunkId?: string | null;
      focusRange?: { start: number; end: number } | null;
    }
  | { name: 'session'; sessionId: string; focusMessageId?: string | null; layout?: 'single' | 'panorama' }
  | { name: 'cards'; status?: string }
  | { name: 'card'; cardId: string }
  | { name: 'review'; attemptId?: string | null }
  | { name: 'practice'; scope?: PracticeScope }
  | { name: 'mistakes' }
  | { name: 'settings'; section?: string };
