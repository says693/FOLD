import { useMemo, useRef, useState } from 'react';

import { Modal } from '@/components/Modal';
import type { BatchImportResult } from '@/domain/types';
import { parseBatchCards } from '@/domain/batch-cards';
import { normalizeError } from '@/lib/errors';
import { readTextFile } from '@/services/files';
import { appService } from '@/services/app-service';
import { useApp } from '@/store';

interface BatchCardImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: BatchImportResult) => void;
}

const FORMAT_LABELS: Record<string, string> = {
  qa: 'Q/A 问答',
  delimiter: '术语与定义',
  tsv: 'Anki / TSV',
  csv: '表格 CSV',
  markdown: 'Markdown 问答',
  cloze: '挖空填空卡',
  unknown: '未识别',
};

const QA_SAMPLE = 'Q: 什么是间隔重复？\nA: 在逐渐拉长的时间间隔后复习内容，帮助长期记忆。\n\nQ: 什么是主动回忆？\nA: 先尝试从记忆中提取答案，再查看参考内容。';
const TSV_SAMPLE = '问题\t答案\n什么是间隔重复？\t在逐渐拉长的时间间隔后复习内容。\n什么是主动回忆？\t先尝试从记忆中提取答案，再查看参考内容。';
const CSV_SAMPLE = '概念,问题,答案,标签\nHTTP,"GET, POST 是什么？","使用 HTTP 方法获取资源。\nGET 读取资源，POST 提交数据。",网络;协议\n主动回忆,如何开始回忆？,先尝试从记忆中提取答案。,';
const CLOZE_SAMPLE = '主动回忆\n回忆时应先{{尝试从记忆中提取答案}}，再查看参考内容。\n\n间隔重复\n复习安排应采用{{c1::逐渐拉长的时间间隔::核心策略}}，帮助内容进入长期记忆。\n\n费曼技巧\n用自己的话{{解释一个概念}}，更容易发现理解缺口。';

export function BatchCardImportModal({ open, onClose, onImported }: BatchCardImportModalProps) {
  const toast = useApp((state) => state.toast);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState('');
  const [rawTags, setRawTags] = useState('');
  const [autoAccept, setAutoAccept] = useState(true);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseBatchCards(rawText), [rawText]);
  const defaultTags = useMemo(
    () => rawTags.split(/[\s,，;；]+/).filter(Boolean),
    [rawTags],
  );

  async function loadFile(file?: File) {
    if (!file) return;
    try {
      setRawText(await readTextFile(file));
    } catch (error) {
      toast('error', '读取文件失败', normalizeError(error).message);
    }
  }

  async function submit() {
    if (busy || parsed.items.length === 0) return;
    setBusy(true);
    try {
      const result = await appService.batchCreateCards(parsed.items, { autoAccept, mode: 'self', defaultTags });
      toast('success', `已导入 ${result.createdCount} 张卡片`, autoAccept ? '卡片已启用并加入复习队列。' : '卡片已保存为草稿。');
      onImported(result);
      setRawText('');
      setRawTags('');
      setAutoAccept(true);
      onClose();
    } catch (error) {
      toast('error', '导入失败', normalizeError(error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="批量导入卡片" onClose={onClose} wide>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="batch-import-toolbar">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRawText(QA_SAMPLE)}>填入 Q/A 示例</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRawText(TSV_SAMPLE)}>填入 Anki/TSV 示例</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRawText(CSV_SAMPLE)}>填入 CSV 示例</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRawText(CLOZE_SAMPLE)}>填入挖空填空示例</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => fileInputRef.current?.click()}>上传文件</button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.tsv,.csv,text/plain,text/markdown,text/tab-separated-values,text/csv"
            hidden
            onChange={(event) => {
              void loadFile(event.target.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
        </div>
        <textarea
          className="textarea"
          rows={9}
          aria-label="批量卡片内容"
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
          placeholder={'粘贴 Q: 问题 / A: 答案、术语：定义、问题 | 答案、Anki TSV、CSV，或 Markdown 标题与问答。'}
        />
        <label className="field">
          <span className="field-label">统一标签（可选，逗号或空格分隔）</span>
          <input
            className="input"
            type="text"
            value={rawTags}
            onChange={(event) => setRawTags(event.target.value)}
            placeholder="例如：期末 高频"
          />
        </label>
        <div className="batch-import-summary">
          格式：{FORMAT_LABELS[parsed.detectedFormat] ?? parsed.detectedFormat} · 已识别 {parsed.items.length} 张
        </div>
        {parsed.items.length > 0 ? (
          <div className="batch-import-preview">
            {parsed.items.slice(0, 20).map((item, index) => (
              <div className="batch-import-item" key={`${index}-${item.question}`}>
                <strong>{item.conceptName}</strong>
                <div>{item.question}</div>
                <div className="faint">{item.answer}</div>
                {(item.tags?.length || defaultTags.length) ? (
                  <div className="pack-tags">
                    {Array.from(new Set([...(item.tags ?? []), ...defaultTags])).map((tag) => <span className="tag-chip" key={tag}>{tag}</span>)}
                  </div>
                ) : null}
              </div>
            ))}
            {parsed.items.length > 20 ? <div className="faint tiny">另有 {parsed.items.length - 20} 张未显示</div> : null}
          </div>
        ) : null}
        {parsed.skipped.length > 0 ? (
          <div className="batch-import-skipped">
            <strong>跳过 {parsed.skipped.length} 项</strong>
            {parsed.skipped.slice(0, 10).map((item, index) => (
              <div key={`${item.line}-${index}`}>第 {item.line} 行：{item.reason}</div>
            ))}
            {parsed.skipped.length > 10 ? <div>另有 {parsed.skipped.length - 10} 项未显示</div> : null}
          </div>
        ) : null}
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={autoAccept} onChange={(event) => setAutoAccept(event.target.checked)} />
          直接启用并加入复习队列
        </label>
        <div className="faint">批量导入默认使用「自评卡（离线可用）」；需要 AI 循证批改请从书架原文开分叉生成卡片。</div>
        <div className="modal-actions" style={{ padding: 0, border: 0 }}>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy || parsed.items.length === 0}>
            {busy ? '正在导入…' : `导入 ${parsed.items.length} 张卡片`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
