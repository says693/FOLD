import { useEffect, useMemo, useState } from 'react';

import { filterCommandItems } from '@/domain/command-search';
import { hasCloze, renderClozeMaskText } from '@/domain/cloze';
import type { CardSummary, SourceSummary, View } from '@/domain/types';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

type CommandItem = {
  id: string;
  group: '快捷操作' | '书架资料' | '卡片';
  title: string;
  subtitle?: string;
  keywords?: string[];
  run: () => void;
};

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenShortcuts: () => void;
}

function searchableQuestion(question: string): string {
  return hasCloze(question) ? renderClozeMaskText(question) : question;
}

function commandItems(
  sources: SourceSummary[],
  cards: CardSummary[],
  view: View,
  navigate: (view: View) => void,
  theme: 'ink' | 'paper',
  setTheme: (theme: 'ink' | 'paper') => void,
  onClose: () => void,
  onOpenShortcuts: () => void,
): CommandItem[] {
  const shortcuts: CommandItem[] = [
    { id: 'review', group: '快捷操作', title: '开始复习', subtitle: '打开到期复习队列', keywords: ['复习', 'review'], run: () => navigate({ name: 'review' }) },
    { id: 'practice-all', group: '快捷操作', title: '自由刷题', subtitle: '练习全部卡片', keywords: ['练习', 'practice', '全部'], run: () => navigate({ name: 'practice', scope: { kind: 'all' } }) },
    { id: 'practice-weak', group: '快捷操作', title: '薄弱题专项', subtitle: '练习薄弱卡片', keywords: ['练习', 'practice', '薄弱'], run: () => navigate({ name: 'practice', scope: { kind: 'weak' } }) },
    { id: 'mistakes', group: '快捷操作', title: '错题本', subtitle: '查看错题和薄弱点', keywords: ['mistakes'], run: () => navigate({ name: 'mistakes' }) },
    { id: 'cards', group: '快捷操作', title: '批量导入卡片', subtitle: '打开卡片管理', keywords: ['卡片', '导入'], run: () => navigate({ name: 'cards' }) },
    { id: 'library-import', group: '快捷操作', title: '书架导入原文', subtitle: '导入 Markdown 或纯文本', keywords: ['书架', '原文', '材料'], run: () => navigate({ name: 'library', openImport: true }) },
    { id: 'theme', group: '快捷操作', title: '切换深浅主题', subtitle: theme === 'ink' ? '切换为浅色主题' : '切换为深色主题', keywords: ['主题', '深色', '浅色'], run: () => void setTheme(theme === 'ink' ? 'paper' : 'ink') },
    { id: 'shortcuts', group: '快捷操作', title: '快捷键帮助', subtitle: '查看全局快捷键', keywords: ['键盘', '帮助'], run: () => { onClose(); onOpenShortcuts(); } },
  ];

  const sourceItems: CommandItem[] = sources
    .filter((source) => !source.archived)
    .map((source) => ({
      id: `source:${source.id}`,
      group: '书架资料',
      title: source.title,
      subtitle: `${source.kind} · 打开书架资料`,
      keywords: ['书架', '资料', '原文'],
      run: () => navigate({ name: 'reader', sourceId: source.id }),
    }));

  const hideCards = view.name === 'review' || view.name === 'practice' || view.name === 'study';
  const cardItems: CommandItem[] = hideCards ? [] : cards.map((card) => {
    const question = searchableQuestion(card.question);
    return {
      id: `card:${card.id}`,
      group: '卡片',
      title: card.conceptName || question,
      subtitle: question,
      keywords: [card.sourceTitle ?? '', ...(card.tags ?? [])],
      run: () => navigate({ name: 'card', cardId: card.id }),
    };
  });

  return [...shortcuts, ...sourceItems, ...cardItems];
}

export function CommandPalette({ open, onClose, onOpenShortcuts }: CommandPaletteProps) {
  const sources = useApp((state) => state.sources);
  const view = useApp((state) => state.view);
  const navigate = useApp((state) => state.navigate);
  const theme = useApp((state) => state.theme);
  const setTheme = useApp((state) => state.setTheme);
  const [query, setQuery] = useState('');
  const [cards, setCards] = useState<CardSummary[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setQuery('');
    setActiveIndex(0);
    setCards([]);
    void appService.listCards().then(
      (result) => { if (current) setCards(result); },
      () => { if (current) setCards([]); },
    );
    return () => { current = false; };
  }, [open]);

  const results = useMemo(() => {
    const items = commandItems(sources, cards, view, navigate, theme, setTheme, onClose, onOpenShortcuts);
    return filterCommandItems(items, query, 24);
  }, [cards, navigate, onClose, onOpenShortcuts, query, setTheme, sources, theme, view]);

  useEffect(() => {
    setActiveIndex((index) => Math.min(index, Math.max(0, results.length - 1)));
  }, [results.length]);

  if (!open) return null;

  const groups = (['快捷操作', '书架资料', '卡片'] as const)
    .map((group) => ({ group, items: results.filter((item) => item.group === group) }))
    .filter(({ items }) => items.length > 0);

  function execute(item: CommandItem | undefined) {
    if (!item) return;
    item.run();
    onClose();
  }

  return (
    <div
      className="cmd-overlay"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        className="cmd-palette"
        role="dialog"
        aria-modal="true"
        aria-label="全局命令与搜索"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((index) => results.length ? (index + 1) % results.length : 0);
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((index) => results.length ? (index - 1 + results.length) % results.length : 0);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            execute(results[activeIndex]);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <div className="cmd-input-row">
          <input
            autoFocus
            type="search"
            value={query}
            aria-label="搜索命令、书架资料和卡片"
            placeholder="搜索命令、资料或卡片…"
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) event.stopPropagation();
            }}
          />
          <kbd className="cmd-kbd">Esc</kbd>
        </div>
        <div className="cmd-list" role="listbox" aria-label="搜索结果">
          {groups.map(({ group, items }) => (
            <div key={group}>
              <div className="cmd-group-label">{group}</div>
              {items.map((item) => {
                const index = results.indexOf(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    className={`cmd-item${index === activeIndex ? ' active' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => execute(item)}
                  >
                    <span>{item.title}</span>
                    {item.subtitle ? <span>{item.subtitle}</span> : null}
                    <kbd className="cmd-kbd">↵</kbd>
                  </button>
                );
              })}
            </div>
          ))}
          {results.length === 0 ? <div className="cmd-group-label">没有匹配结果</div> : null}
        </div>
      </div>
    </div>
  );
}
