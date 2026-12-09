import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Copy,
  FilePlus2,
  Highlighter,
  MessageSquarePlus,
  PenLine,
  ShieldCheck,
  X,
} from 'lucide-react';

import { CardLintHints } from '@/components/CardLintHints';
import { ImportModal } from '@/components/ImportModal';
import { Modal } from '@/components/Modal';
import { SpeakButton } from '@/components/SpeakButton';
import { ErrorState, Field, Loading, Spinner } from '@/components/ui';
import {
  extractReaderToc,
  loadReaderFontSize,
  loadReaderProgress,
  saveReaderFontSize,
  saveReaderProgress,
  type ReaderFontSize,
} from '@/domain/reader-toc';
import { buildSelectionClozeDraft } from '@/domain/selection-cloze';
import {
  contentHashShort,
  contextAround,
  sourceKicker,
  splitSourceBlocks,
  truncateChars,
} from '@/domain/source';
import type { SourceAnnotation, SourceDetail } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { formatDateCN, relativeTime, sourceKindLabel, trustLabel } from '@/lib/format';
import { highlightOffsets, readSelection, type SelectionInfo } from '@/lib/selection';
import { stopSpeaking } from '@/lib/speech';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

interface ReaderProps {
  sourceId: string;
  revisionId: string | null;
  focusRange?: { start: number; end: number } | null;
}

export function ReaderScreen({ sourceId, revisionId, focusRange = null }: ReaderProps) {
  const navigate = useApp((state) => state.navigate);
  const goBack = useApp((state) => state.goBack);
  const refreshLibrary = useApp((state) => state.refreshLibrary);
  const refreshOverview = useApp((state) => state.refreshOverview);
  const markOnboarded = useApp((state) => state.markOnboarded);
  const toast = useApp((state) => state.toast);

  const [activeRevisionId, setActiveRevisionId] = useState<string | null>(revisionId);
  const [detail, setDetail] = useState<SourceDetail | null>(null);
  const [annotations, setAnnotations] = useState<SourceAnnotation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<SelectionInfo | null>(null);
  const [forking, setForking] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [marginDrawerOpen, setMarginDrawerOpen] = useState(false);
  const [cardSelection, setCardSelection] = useState<SelectionInfo | null>(null);
  const [cardConcept, setCardConcept] = useState('');
  const [cardQuestion, setCardQuestion] = useState('');
  const [cardAnswer, setCardAnswer] = useState('');
  const [cardOriginMode, setCardOriginMode] = useState<'manual' | 'cloze'>('manual');
  const [cardBusy, setCardBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [draftBanner, setDraftBanner] = useState(false);
  const [marked, setMarked] = useState<{ start: number; end: number } | null>(null);
  const [fontSize, setFontSize] = useState<ReaderFontSize>(() => loadReaderFontSize());
  const [readProgress, setReadProgress] = useState(() => loadReaderProgress(sourceId));
  const scrollRef = useRef<HTMLElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTop = useRef(0);
  const progressTimer = useRef<number | null>(null);
  const pendingProgress = useRef<{ sourceId: string; ratio: number } | null>(null);

  useEffect(() => {
    setReadProgress(loadReaderProgress(sourceId));
    lastScrollTop.current = 0;
    return () => {
      if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
      progressTimer.current = null;
      if (pendingProgress.current) {
        saveReaderProgress(pendingProgress.current.sourceId, pendingProgress.current.ratio);
        pendingProgress.current = null;
      }
    };
  }, [sourceId]);

  useEffect(() => {
    setActiveRevisionId(revisionId);
  }, [revisionId, sourceId]);

  useEffect(() => () => stopSpeaking(), [sourceId, activeRevisionId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSelection(null);
    setMarked(null);
    if (!cardBusy) {
      setCardSelection(null);
      setCardConcept('');
      setCardQuestion('');
      setCardAnswer('');
      setCardOriginMode('manual');
    }

    appService
      .sourceDetail(sourceId, activeRevisionId)
      .then(async (next) => {
        if (cancelled) return;
        setDetail(next);
        setLoading(false);
        try {
          const rows = await appService.listAnnotations(next.source.id, next.revision.id);
          if (!cancelled) setAnnotations(rows);
        } catch {
          if (!cancelled) setAnnotations([]);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(normalizeError(err).message);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sourceId, activeRevisionId]);

  const blocks = useMemo(() => {
    if (!detail) return [];
    const content = detail.revision.content;
    return splitSourceBlocks(content).map((block) => {
      if (!block.isHeading) return block;
      // The splitter removes Markdown markers; keep their level as display metadata only.
      const lineStart = content.lastIndexOf('\n', block.start - 1) + 1;
      const level = /^\s*(#{1,6})\s+/.exec(content.slice(lineStart, block.start))?.[1].length ?? 1;
      return { ...block, level };
    });
  }, [detail]);
  const toc = useMemo(() => extractReaderToc(blocks), [blocks]);
  const cardEvidencePreview = cardSelection ? truncateChars(cardSelection.exact, 220) : '';
  const cardEvidenceWasTruncated =
    cardSelection !== null &&
    (cardSelection.exact.length > cardEvidencePreview.length ||
      Array.from(cardSelection.exact).length > 220);

  useEffect(() => {
    if (!detail || detail.source.id !== sourceId || focusRange) return;
    const savedProgress = loadReaderProgress(sourceId);
    const frame = window.requestAnimationFrame(() => {
      const container = scrollRef.current;
      if (!container) return;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTop = savedProgress > 0.02 ? savedProgress * maxScroll : 0;
      lastScrollTop.current = container.scrollTop;
      setReadProgress(maxScroll > 0 ? container.scrollTop / maxScroll : 0);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [detail, sourceId, focusRange]);

  useEffect(() => {
    if (!detail || !focusRange) return;
    setMarked({ start: focusRange.start, end: focusRange.end });
    const timer = window.setTimeout(() => {
      highlightOffsets(articleRef.current, focusRange.start, focusRange.end);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [detail, focusRange]);

  const onSelectionEnd = useCallback(() => {
    if (!detail) return;
    const active = window.getSelection();
    const anchor = active?.anchorNode;
    if (anchor && toolbarRef.current?.contains(anchor)) return;
    if (anchor && anchor.parentElement?.closest('.reader-margin')) return;
    const info = readSelection(detail.revision.content, articleRef.current);
    if (!info || info.exact.length < 1) {
      setSelection(null);
      return;
    }
    setSelection(info);
  }, [detail]);

  useEffect(() => {
    document.addEventListener('mouseup', onSelectionEnd);
    document.addEventListener('keyup', onSelectionEnd);
    return () => {
      document.removeEventListener('mouseup', onSelectionEnd);
      document.removeEventListener('keyup', onSelectionEnd);
    };
  }, [onSelectionEnd]);

  async function openFork() {
    if (!detail || !selection || forking) return;
    setForking(true);
    try {
      const chunk = await appService.createChunk({
        sourceId: detail.source.id,
        revisionId: detail.revision.id,
        quoteExact: selection.exact,
        prefix: selection.prefix,
        suffix: selection.suffix,
        startUtf16: selection.startUtf16,
        endUtf16: selection.endUtf16,
        heading: selection.heading,
        locator: selection.locator,
      });
      const name = selection.exact.replace(/\s+/g, ' ').trim().slice(0, 42);
      const session = await appService.createSession({
        chunkId: chunk.id,
        name,
        intent: 'learn',
      });
      await refreshLibrary();
      window.getSelection()?.removeAllRanges();
      setSelection(null);
      toast('success', '已开一个临时分叉', '原文没有被改写。这条线索保存了逐字引用与来源版本。');
      navigate({ name: 'session', sessionId: session.session.id, layout: 'panorama' });
    } catch (err) {
      toast('error', '没能开分叉', normalizeError(err).message);
      setForking(false);
    }
  }

  function openSelectionCardModal() {
    if (!detail || !selection) return;
    setCardSelection(selection);
    setCardConcept(selection.heading || detail.source.title);
    setCardQuestion('');
    setCardAnswer('');
    setCardOriginMode('manual');
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }

  function applySelectionCloze(target: SelectionInfo, fromToolbar: boolean) {
    if (!detail) return;
    const content = detail.revision.content;
    const built = buildSelectionClozeDraft({
      content,
      startUtf16: target.startUtf16,
      endUtf16: target.endUtf16,
      sourceTitle: detail.source.title,
    });
    if (!built.ok) {
      toast('info', '无法转为挖空卡', built.error);
      return;
    }

    const { prefix, suffix } = contextAround(
      content,
      built.draft.evidenceStartUtf16,
      built.draft.evidenceEndUtf16,
    );
    const nextSelection: SelectionInfo = {
      ...target,
      exact: content.slice(built.draft.evidenceStartUtf16, built.draft.evidenceEndUtf16),
      prefix,
      suffix,
      startUtf16: built.draft.evidenceStartUtf16,
      endUtf16: built.draft.evidenceEndUtf16,
    };
    setCardSelection(nextSelection);
    setCardConcept(built.draft.conceptName);
    setCardQuestion(built.draft.question);
    setCardAnswer(built.draft.answer);
    setCardOriginMode('cloze');
    if (fromToolbar) {
      window.getSelection()?.removeAllRanges();
      setSelection(null);
    }
  }

  function openSelectionClozeModal() {
    if (selection) applySelectionCloze(selection, true);
  }

  function convertSelectionToCloze() {
    if (cardSelection) applySelectionCloze(cardSelection, false);
  }

  function closeSelectionCardModal() {
    if (cardBusy) return;
    setCardSelection(null);
    setCardOriginMode('manual');
  }

  async function saveSelectionCard() {
    if (!detail || !cardSelection || cardBusy) return;
    if (!cardConcept.trim() || !cardQuestion.trim() || !cardAnswer.trim()) {
      toast('info', '还差一点', '概念名、题目与参考答案都需要填写。');
      return;
    }
    setCardBusy(true);
    try {
      const chunk = await appService.createChunk({
        sourceId: detail.source.id,
        revisionId: detail.revision.id,
        quoteExact: cardSelection.exact,
        prefix: cardSelection.prefix,
        suffix: cardSelection.suffix,
        startUtf16: cardSelection.startUtf16,
        endUtf16: cardSelection.endUtf16,
        heading: cardSelection.heading,
        locator: cardSelection.locator,
      });
      const created = await appService.createCardDraft({
        conceptName: cardConcept.trim(),
        question: cardQuestion.trim(),
        answer: cardAnswer.trim(),
        evidenceChunkId: chunk.id,
        evidenceExcerpt: truncateChars(cardSelection.exact, 220),
        exerciseOrigin: 'adapted',
        originNote:
          cardOriginMode === 'cloze'
            ? '从阅读选区一键挖空 · 自评草稿'
            : '从阅读选区直接创建 · 自评草稿',
        mode: 'self',
        sessionId: null,
      });
      setCardSelection(null);
      setCardOriginMode('manual');
      await Promise.all([refreshLibrary(), refreshOverview(), markOnboarded()]);
      toast('success', '已保存为带证据草稿', '检查后点击「收下」即可进入队列。');
      navigate({ name: 'card', cardId: created.summary.id });
    } catch (err) {
      toast('error', '建卡失败', normalizeError(err).message);
    } finally {
      setCardBusy(false);
    }
  }

  async function extractDraftCards() {
    if (!detail || extracting || cardBusy) return;
    setExtracting(true);
    setDraftBanner(false);
    try {
      const result = await appService.extractDraftCardsFromSource(sourceId, detail.revision.id ?? revisionId);
      await Promise.all([refreshOverview(), markOnboarded()]);
      if (result.createdCount > 0) {
        toast('success', `已拆出 ${result.createdCount} 张草稿卡`);
        setDraftBanner(true);
      } else if (result.skippedDuplicates > 0) {
        toast('info', '没有新增草稿卡', `${result.skippedDuplicates} 张重复卡片已存在。`);
      } else {
        toast('info', '没有拆出草稿卡', '这份材料里没有找到可提取的标题或定义。');
      }
    } catch (err) {
      toast('error', '拆卡失败', normalizeError(err).message);
    } finally {
      setExtracting(false);
    }
  }

  async function copyQuote() {
    if (!detail || !selection) return;
    const text = `“${selection.exact}”\n— ${detail.source.title} · ${selection.locator ?? selection.heading ?? '原文'}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('success', '引用已复制', '包含来源与位置，粘贴到别处仍可追溯。');
    } catch {
      toast('error', '复制失败', '浏览器没有授予剪贴板权限。可以手动选中文字复制。');
    }
  }

  function markSelection() {
    if (!selection) return;
    highlightOffsets(articleRef.current, selection.startUtf16, selection.endUtf16);
    setMarked({ start: selection.startUtf16, end: selection.endUtf16 });
    setSelection(null);
  }

  function focusAnnotation(annotation: SourceAnnotation) {
    highlightOffsets(articleRef.current, annotation.startUtf16, annotation.endUtf16);
    setMarked({ start: annotation.startUtf16, end: annotation.endUtf16 });
    setMarginDrawerOpen(false);
  }

  function changeFontSize(direction: -1 | 1) {
    const sizes: ReaderFontSize[] = [14, 16, 18];
    const next = sizes[Math.max(0, Math.min(sizes.length - 1, sizes.indexOf(fontSize) + direction))];
    setFontSize(next);
    saveReaderFontSize(next);
  }

  function focusTocBlock(blockIndex: number) {
    const block = articleRef.current?.querySelector<HTMLElement>(`[data-block-index="${blockIndex}"]`);
    block?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
    setMarginDrawerOpen(false);
  }

  if (loading && !detail) {
    return (
      <div className="reader-screen">
        <Loading label="正在铺开原文…" />
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="reader-screen">
        <ErrorState
          message={error}
          onRetry={() => setActiveRevisionId((value) => value ?? revisionId)}
        />
      </div>
    );
  }

  if (!detail) return null;

  const revision = detail.revision;
  const source = detail.source;
  const marginRows = annotations;

  return (
    <div className="reader-screen">
      <div className="reader-toolbar">
        <button type="button" className="icon-btn" aria-label="返回" onClick={goBack}>
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <div className="reader-toolbar-main">
          <div className="reader-toolbar-title">{source.title}</div>
          <div className="reader-toolbar-meta">
            <span>{trustLabel(source.trustTier)}</span>
            <span>·</span>
            <span>{sourceKindLabel(source.kind)}</span>
            <span>·</span>
            <span>R{revision.revisionNo}</span>
            {loading ? <Spinner size={11} /> : null}
          </div>
        </div>
        <div className="reader-toolbar-actions">
          <div className="reader-font-controls" role="group" aria-label="正文字号">
            <button type="button" aria-label="减小字号" disabled={fontSize === 14} onClick={() => changeFontSize(-1)}>A-</button>
            <span aria-live="polite">{fontSize}px</span>
            <button type="button" aria-label="增大字号" disabled={fontSize === 18} onClick={() => changeFontSize(1)}>A+</button>
          </div>
          <span className="reader-speech-action" onMouseDown={(event) => event.preventDefault()}>
            <SpeakButton
              key={`${detail.source.id}:${detail.revision.id}`}
              text={selection?.exact || detail.revision.content.slice(0, 1200)}
              label={selection?.exact ? '朗读选中文本' : '朗读正文'}
            />
          </span>
          <button
            type="button"
            className={`btn btn-sm btn-ghost reader-margin-toggle${marginDrawerOpen ? ' active' : ''}`}
            aria-expanded={marginDrawerOpen}
            onClick={() => setMarginDrawerOpen((open) => !open)}
          >
            <Highlighter size={13} aria-hidden="true" />
            目录 / 折痕 ({marginRows.length})
          </button>
          <button
            type="button"
            className="revision-pill"
            onClick={() => setRevisionOpen(true)}
          >
            第 {revision.revisionNo} 版
            <ChevronDown size={11} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={extracting || cardBusy}
            onClick={() => void extractDraftCards()}
          >
            {extracting ? <Spinner size={13} aria-hidden="true" /> : null}
            一键拆为草稿卡
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setImportOpen(true)}
            title="保存一个新修订"
          >
            <FilePlus2 size={13} aria-hidden="true" />
            新修订
          </button>
        </div>
      </div>

      <div className="reader-layout">
        <div className="reader-pane">
          <div className="reader-progress-track" role="progressbar" aria-label="阅读进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(readProgress * 100)}>
            <div className="reader-progress-fill" style={{ width: `${Math.round(readProgress * 100)}%` }} />
          </div>
          <main
            ref={scrollRef}
            className="reader-main"
            onScroll={(event) => {
              const container = event.currentTarget;
              const top = container.scrollTop;
              if (Math.abs(top - lastScrollTop.current) > 36) {
                setSelection(null);
              }
              lastScrollTop.current = top;
              if (loading || detail.source.id !== sourceId) return;
              const maxScroll = container.scrollHeight - container.clientHeight;
              const ratio = maxScroll > 0 ? Math.max(0, Math.min(1, top / maxScroll)) : 0;
              setReadProgress(ratio);
              pendingProgress.current = { sourceId, ratio };
              if (progressTimer.current !== null) window.clearTimeout(progressTimer.current);
              progressTimer.current = window.setTimeout(() => {
                if (pendingProgress.current) {
                  saveReaderProgress(pendingProgress.current.sourceId, pendingProgress.current.ratio);
                  pendingProgress.current = null;
                }
                progressTimer.current = null;
              }, 180);
            }}
          >
            {draftBanner ? (
              <div className="settings-note" role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>草稿卡已创建，可以前往卡片库检查并收下。</span>
                <span style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate({ name: 'cards', status: 'draft' })}>去卡片库查看草稿</button>
                  <button type="button" className="icon-btn" aria-label="关闭提示" onClick={() => setDraftBanner(false)}><X size={13} /></button>
                </span>
              </div>
            ) : null}
            <article className="reader-sheet" ref={articleRef}>
              <div className="reader-kicker">
                <span>{sourceKicker(source.origin)}</span>
                <span>
                  {formatDateCN(source.createdAt)} ·{' '}
                  {revision.label ?? `版本 ${revision.revisionNo}`}
                </span>
              </div>
              <h1 className="reader-title">{source.title}</h1>
              <div className="reader-byline">
                <span>{trustLabel(source.trustTier)}</span>
                {source.origin === 'external' ? (
                  <>
                    <span className="dot-sep" />
                    <span>来源未提供</span>
                  </>
                ) : null}
                <span className="dot-sep" />
                <span>{detail.chunks.length} 个片段</span>
                <span className="dot-sep" />
                <span>{revision.content.length.toLocaleString('zh-CN')} 字符</span>
                <span className="dot-sep" />
                <span>SHA {contentHashShort(revision.contentHash)}</span>
                <span className="dot-sep" />
                <span>{marginRows.length} 处折痕</span>
              </div>

              <div className="reader-body" style={{ fontSize }}>
                {blocks.map((block, index) => {
                  const annotated = marginRows.some(
                    (annotation) =>
                      block.start <= annotation.endUtf16 && block.end >= annotation.startUtf16,
                  );
                  const isMarked = Boolean(
                    marked && block.start <= marked.end && block.end >= marked.start,
                  );
                  return (
                    <div
                      key={`${block.start}-${block.ordinal}`}
                      className={`${block.isHeading ? 'reader-heading' : 'reader-block'}${
                        annotated ? ' is-annotated' : ''
                      }`}
                      data-start={block.start}
                      data-block-index={index}
                      data-end={block.end}
                      data-heading={block.heading ?? ''}
                      data-locator={block.locator}
                      data-ordinal={
                        block.isHeading ? undefined : String(block.ordinal).padStart(2, '0')
                      }
                      data-marked={isMarked ? 'true' : 'false'}
                    >
                      {block.text}
                    </div>
                  );
                })}
              </div>

              {source.note ? <div className="reader-source-note">{source.note}</div> : null}

              <div className="reader-foot">
                这份材料保存于 {formatDateCN(revision.createdAt)} · 当前版本 R{revision.revisionNo} ·{' '}
                {revision.content.length.toLocaleString('zh-CN')} 字符
                <br />
                选中任意一段原文，可以开一个临时分叉或直接建卡。折页只保存逐字偏移，不改写原文。
              </div>
            </article>
          </main>
        </div>

        {marginDrawerOpen ? (
          <div
            className="drawer-backdrop"
            role="presentation"
            onClick={() => setMarginDrawerOpen(false)}
          />
        ) : null}

        <aside className={`reader-margin${marginDrawerOpen ? ' is-open' : ''}`}>
          <div className="margin-head">
            <div>
              <div className="eyebrow">原文折痕</div>
              <div className="margin-count" style={{ marginTop: 3 }}>
                {marginRows.length} 处折痕
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <Highlighter size={14} className="faint" aria-hidden="true" />
              <button
                type="button"
                className="icon-btn drawer-close-btn"
                aria-label="关闭折痕边栏"
                onClick={() => setMarginDrawerOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {toc.length > 0 ? (
            <nav className="reader-toc" aria-label="文章目录">
              <div className="eyebrow">文章目录</div>
              {toc.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`reader-toc-item${item.level > 1 ? ` reader-toc-l${item.level}` : ''}`}
                  onClick={() => focusTocBlock(item.blockIndex)}
                >
                  {item.title}
                </button>
              ))}
            </nav>
          ) : null}

          {marginRows.length === 0 ? (
            <div className="margin-empty">
              <Highlighter size={36} aria-hidden="true" />
              <div>还没有折痕。</div>
              <div style={{ marginTop: 4 }}>在原文中选中一句话，开启第一个分叉或建卡。</div>
            </div>
          ) : (
            <div className="margin-list">
              {marginRows.map((annotation) => (
                <div
                  key={`${annotation.chunkId}-${annotation.kind}-${annotation.sessionId ?? 'none'}-${annotation.cardId ?? 'none'}`}
                  className="annotation-item"
                  role="button"
                  tabIndex={0}
                  onClick={() => focusAnnotation(annotation)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') focusAnnotation(annotation);
                  }}
                >
                  <div className="annotation-top">
                    <span
                      className={`chip ${annotation.kind === 'card' ? 'chip-jade' : 'chip-accent'}`}
                    >
                      {annotation.kind === 'card' ? '卡片' : '线索'}
                    </span>
                    <span className="annotation-loc ellipsis">
                      {annotation.locator ?? '原文'}
                    </span>
                  </div>
                  <div className="annotation-quote">“{annotation.quoteExact}”</div>
                  {annotation.cardQuestion ? (
                    <div className="annotation-question">{annotation.cardQuestion}</div>
                  ) : null}
                  <div className="annotation-link-row">
                    <span className="tiny faint ellipsis" style={{ flex: 1 }}>
                      {annotation.sessionName ?? '证据卡片'}
                    </span>
                    {annotation.sessionId ? (
                      <button
                        type="button"
                        className="link tiny"
                        onClick={(event) => {
                          event.stopPropagation();
                          navigate({ name: 'session', sessionId: annotation.sessionId! });
                        }}
                      >
                        进入线索
                      </button>
                    ) : null}
                    {annotation.cardId ? (
                      <button
                        type="button"
                        className="link tiny"
                        onClick={(event) => {
                          event.stopPropagation();
                          navigate({ name: 'card', cardId: annotation.cardId! });
                        }}
                      >
                        查看卡片
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="margin-source">
            <div className="margin-revision">
              <ShieldCheck size={13} aria-hidden="true" />
              <span>当前证据锁定在 R{revision.revisionNo}</span>
            </div>
            <div>内容哈希 {revision.contentHash.slice(0, 18)}…</div>
            <div>最近阅读 {relativeTime(source.lastReadAt)}</div>
            <div style={{ marginTop: 6 }}>
              保存新修订不会改写已有卡片。旧卡片仍指向它们出生时的版本。
            </div>
          </div>
        </aside>
      </div>

      {selection ? (
        <div
          ref={toolbarRef}
          className="selection-toolbar"
          data-selection-toolbar
          style={{
            left: Math.max(
              12,
              Math.min(
                Math.max(12, window.innerWidth - 360),
                (selection.rect?.left ?? 20) + (selection.rect?.width ?? 0) / 2 - 170,
              ),
            ),
            top: Math.max(
              62,
              (selection.rect?.top ?? 120) > 84
                ? (selection.rect?.top ?? 120) - 44
                : (selection.rect?.bottom ?? 140) + 10,
            ),
          }}
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            type="button"
            className="selection-action"
            onClick={() => void openFork()}
            disabled={forking}
          >
            {forking ? (
              <Spinner size={11} />
            ) : (
              <MessageSquarePlus size={12} style={{ verticalAlign: -2 }} aria-hidden="true" />
            )}{' '}
            <strong>开分叉</strong>
          </button>
          <button
            type="button"
            className="selection-action"
            onClick={openSelectionCardModal}
          >
            <PenLine size={11} style={{ verticalAlign: -2 }} aria-hidden="true" /> 从选区建卡
          </button>
          <button
            type="button"
            className="selection-action"
            onClick={openSelectionClozeModal}
          >
            选区变挖空
          </button>
          <button
            type="button"
            className="selection-action"
            onClick={() => void copyQuote()}
          >
            <Copy size={11} style={{ verticalAlign: -2 }} aria-hidden="true" /> 复制引用
          </button>
          <button type="button" className="selection-action" onClick={markSelection}>
            <Highlighter size={11} style={{ verticalAlign: -2 }} aria-hidden="true" /> 标出
          </button>
          <span className="selection-action faint" style={{ pointerEvents: 'none' }}>
            {selection.exact.length} 字
          </span>
        </div>
      ) : null}

      <Modal
        open={revisionOpen}
        title="来源版本"
        subtitle="每个版本独立保存内容与偏移。卡片只认它出生时的那一版。"
        onClose={() => setRevisionOpen(false)}
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setRevisionOpen(false)}
            >
              关闭
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setRevisionOpen(false);
                setImportOpen(true);
              }}
            >
              <FilePlus2 size={14} aria-hidden="true" />
              保存新修订
            </button>
          </>
        }
      >
        <div className="revision-list">
          {detail.revisions.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`revision-item revision-item-btn${item.id === revision.id ? ' active' : ''}`}
              onClick={() => {
                setActiveRevisionId(item.id);
                setRevisionOpen(false);
              }}
            >
              <span className="revision-no">R{item.revisionNo}</span>
              <span>
                <span className="revision-question">
                  {item.label ?? `版本 ${item.revisionNo}`}
                </span>
                <span className="revision-meta">
                  {formatDateCN(item.createdAt)} · {item.charCount.toLocaleString('zh-CN')} 字符 ·{' '}
                  {item.id === revision.id ? '正在阅读' : '切换到此版'}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="settings-note">
          导入新修订后，旧卡片不会自动换绑。若证据在新版中仍能逐字定位，你可以逐张确认；否则请重新选句建卡。
        </div>
      </Modal>

      <ImportModal
        open={importOpen}
        replaceSource={source}
        onClose={() => setImportOpen(false)}
        onImported={(next) => {
          setActiveRevisionId(next.revision.id);
          setRevisionOpen(false);
        }}
      />

      <Modal
        open={Boolean(cardSelection)}
        title="从选区直接建卡"
        subtitle="离线手写卡片，逐字绑定当前选中的原文位置。保存为草稿后可在卡片详情检查并收下。"
        onClose={closeSelectionCardModal}
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={closeSelectionCardModal}
              disabled={cardBusy}
            >
              取消
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void saveSelectionCard()}
              disabled={cardBusy}
            >
              {cardBusy ? <Spinner /> : <PenLine size={14} aria-hidden="true" />}
              保存草稿
            </button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {cardSelection ? (
            <div className="evidence-box" style={{ marginTop: 0 }}>
              <div
                className="evidence-excerpt"
                title={cardEvidenceWasTruncated ? cardSelection.exact : undefined}
              >
                “{cardEvidencePreview}”
              </div>
              <div className="evidence-meta">
                <span>{source.title}</span>
                <span>·</span>
                <span>{cardSelection.locator ?? '原文'}</span>
              </div>
            </div>
          ) : null}
          <div className="reader-modal-cloze-bar">
            {cardOriginMode === 'manual' ? (
              <>
                <span>保留手写卡片，也可以从当前证据句生成挖空草稿。</span>
                <button
                  type="button"
                  className="btn btn-sm btn-subtle"
                  onClick={convertSelectionToCloze}
                  disabled={cardBusy}
                >
                  一键转为挖空卡
                </button>
              </>
            ) : (
              <span>
                已将完整证据句转为 {'{{c1::...}}'} 挖空草稿；保存前可继续微调。
              </span>
            )}
          </div>
          <Field label="概念名">
            <input
              className="input"
              value={cardConcept}
              onChange={(event) => setCardConcept(event.target.value)}
              placeholder="例如：登记顺序"
            />
          </Field>
          <Field label="题目" hint="问一个能独立回忆的问题，不在题干里泄露答案。">
            <textarea
              className="textarea"
              rows={3}
              value={cardQuestion}
              onChange={(event) => setCardQuestion(event.target.value)}
              placeholder="根据这段原文，自己写一个回忆题…"
              autoFocus
            />
          </Field>
          <Field label="参考答案">
            <textarea
              className="textarea"
              rows={3}
              value={cardAnswer}
              onChange={(event) => setCardAnswer(event.target.value)}
              placeholder="写出核对时的标准答案…"
            />
          </Field>
          <CardLintHints question={cardQuestion} answer={cardAnswer} />
        </div>
      </Modal>
    </div>
  );
}
