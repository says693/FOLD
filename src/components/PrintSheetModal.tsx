import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';

import { Modal } from '@/components/Modal';
import { EmptyState, Loading } from '@/components/ui';
import { buildPrintableStudySheetHtml, type PrintSheetCard, type PrintSheetMode } from '@/domain/print-sheet';
import { downloadText } from '@/services/files';
import { useApp } from '@/store';

function safeFileBase(title: string): string {
  return title.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/\s+/g, '-') || '学习打印单';
}

export function PrintSheetModal({
  open,
  title,
  cards,
  loading = false,
  onClose,
}: {
  open: boolean;
  title: string;
  cards: PrintSheetCard[];
  loading?: boolean;
  onClose: () => void;
}) {
  const toast = useApp((state) => state.toast);
  const [mode, setMode] = useState<PrintSheetMode>('study');
  const [includeTags, setIncludeTags] = useState(true);
  const [includeSource, setIncludeSource] = useState(true);
  const activeUrlsRef = useRef<Map<string, number>>(new Map());
  const disabled = loading || cards.length === 0;
  const safeBase = safeFileBase(title);

  useEffect(() => {
    const activeUrls = activeUrlsRef.current;
    return () => {
      for (const [url, timer] of activeUrls) {
        window.clearTimeout(timer);
        URL.revokeObjectURL(url);
      }
      activeUrls.clear();
    };
  }, []);

  function buildHtml(): string {
    return buildPrintableStudySheetHtml(cards, {
      title,
      mode,
      includeTags,
      includeSource,
      maxCards: 200,
    });
  }

  function downloadSheet() {
    const downloaded = downloadText(`${safeBase}.html`, buildHtml(), 'text/html;charset=utf-8');
    if (downloaded) toast('success', '打印页已下载', 'HTML 文件保存在本地，可离线打印或保存为 PDF。');
    else toast('error', '下载失败', '当前环境无法下载文件。');
  }

  function openPreview() {
    const html = buildHtml();
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    const timer = window.setTimeout(() => {
      activeUrlsRef.current.delete(url);
      URL.revokeObjectURL(url);
    }, 60_000);
    activeUrlsRef.current.set(url, timer);
    if (!win) {
      downloadText(`${safeBase}.html`, html, 'text/html;charset=utf-8');
      toast('info', '浏览器拦截了弹窗，已自动下载离线打印页');
      return;
    }
    toast('success', '打印预览已打开', '可在新标签按 Ctrl/⌘+P 打印或保存为 PDF。');
  }

  return (
    <Modal
      open={open}
      title="打印复习单"
      subtitle="生成独立的离线 HTML，不会写入应用数据。"
      onClose={onClose}
      wide
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="button" className="btn btn-ghost" disabled={disabled} onClick={downloadSheet}>
            下载打印页 (.html)
          </button>
          <button type="button" className="btn btn-primary" disabled={disabled} onClick={openPreview}>
            打开打印预览
          </button>
        </>
      )}
    >
      {loading ? <Loading label="正在准备打印卡片…" /> : cards.length === 0 ? (
        <EmptyState icon={FileText} title="没有可打印的卡片" copy="返回卡片列表后选择需要打印的卡片。" />
      ) : (
        <div className="print-sheet-form">
          <div className="print-mode-grid" role="group" aria-label="打印内容模式">
            <button
              type="button"
              className={`print-mode-option${mode === 'study' ? ' active' : ''}`}
              aria-pressed={mode === 'study'}
              onClick={() => setMode('study')}
            >
              <strong>复习速查单</strong>
              <span>含题干、挖空答案与完整参考答案，适合考前通读</span>
            </button>
            <button
              type="button"
              className={`print-mode-option${mode === 'quiz_blank' ? ' active' : ''}`}
              aria-pressed={mode === 'quiz_blank'}
              onClick={() => setMode('quiz_blank')}
            >
              <strong>考前默写卷</strong>
              <span>题目页隐藏挖空与答案，参考答案独立分页附于末尾</span>
            </button>
          </div>

          <div className="print-options-row">
            <label><input type="checkbox" checked={includeTags} onChange={(event) => setIncludeTags(event.target.checked)} />包含标签</label>
            <label><input type="checkbox" checked={includeSource} onChange={(event) => setIncludeSource(event.target.checked)} />包含来源</label>
          </div>

          <div className="print-sheet-meta">
            <span>共 {cards.length} 张卡片{cards.length > 200 ? '，最多打印 200 张' : ''}</span>
            <span>纯离线 HTML：可在新标签按 Ctrl/⌘+P 打印或保存为 PDF，敏感词会自动脱敏。</span>
          </div>
        </div>
      )}
    </Modal>
  );
}
