import { useMemo, useRef, useState } from 'react';

import { Modal } from '@/components/Modal';
import { hasCloze, renderClozeMaskText } from '@/domain/cloze';
import { parseStudyPack } from '@/domain/study-pack';
import type { StudyPackImportResult, StudyPackV1 } from '@/domain/types';
import { normalizeError } from '@/lib/errors';
import { appService } from '@/services/app-service';
import { MAX_TEXT_FILE_BYTES, readTextFile } from '@/services/files';
import { STARTER_STUDY_PACKS } from '@/data/starter-packs';
import { useApp } from '@/store';

import '@/styles/guided-study.css';

interface StudyPackModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: StudyPackImportResult, nextAction: 'practice' | 'cards') => void | Promise<void>;
}

export function StudyPackModal({ open, onClose, onImported }: StudyPackModalProps) {
  const toast = useApp((state) => state.toast);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<'starter' | 'file'>('starter');
  const [category, setCategory] = useState('全部');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState('');
  const [directEnable, setDirectEnable] = useState(true);
  const [busy, setBusy] = useState(false);

  const categories = useMemo(
    () => ['全部', ...Array.from(new Set(STARTER_STUDY_PACKS.map((pack) => pack.category).filter((item): item is string => Boolean(item))))],
    [],
  );
  const visiblePacks = useMemo(
    () => category === '全部' ? STARTER_STUDY_PACKS : STARTER_STUDY_PACKS.filter((pack) => pack.category === category),
    [category],
  );
  const parsedFile = useMemo(() => {
    if (!rawJson.trim()) return { pack: null, error: '' };
    try {
      return { pack: parseStudyPack(rawJson), error: '' };
    } catch (error) {
      return { pack: null, error: normalizeError(error).message };
    }
  }, [rawJson]);

  async function importPack(pack: StudyPackV1, nextAction: 'practice' | 'cards', autoAccept = true) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await appService.importStudyPack(pack, { autoAccept });
      await onImported(result, nextAction);
      setRawJson('');
    } catch (error) {
      toast('error', '导入学习包失败', normalizeError(error).message);
    } finally {
      setBusy(false);
    }
  }

  async function loadFile(file?: File) {
    if (!file) return;
    try {
      setRawJson(await readTextFile(file, MAX_TEXT_FILE_BYTES));
      setTab('file');
    } catch (error) {
      toast('error', '读取学习包失败', normalizeError(error).message);
    }
  }

  return (
    <Modal open={open} title="精选学习包与 .foldpack 导入" onClose={onClose} wide>
      <div className="pack-tabs" role="tablist" aria-label="学习包来源">
        <button type="button" className={`btn btn-sm ${tab === 'starter' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('starter')}>精选学习包</button>
        <button type="button" className={`btn btn-sm ${tab === 'file' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setTab('file')}>导入 .foldpack.json</button>
      </div>

      {tab === 'starter' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} aria-label="学习包分类">
            {categories.map((item) => (
              <button key={item} type="button" className={`tag-chip${category === item ? ' active' : ''}`} onClick={() => setCategory(item)}>{item}</button>
            ))}
          </div>
          <div className="pack-grid">
            {visiblePacks.map((pack) => {
              const isExpanded = expanded === pack.id;
              return (
                <article className="pack-card" key={pack.id}>
                  <h3>{pack.title}</h3>
                  <p>{pack.description}</p>
                  <div className="pack-meta">{pack.difficulty} · {pack.cards.length} 张卡 · 约 {pack.estimatedMinutes} 分钟</div>
                  <div className="pack-tags">
                    {pack.tags.map((tag) => <span className="tag-chip" key={tag}>{tag}</span>)}
                  </div>
                  <button type="button" className="link" onClick={() => setExpanded(isExpanded ? null : pack.id)}>
                    {isExpanded ? '收起问题预览' : '预览 3 张卡片'}
                  </button>
                  {isExpanded ? (
                    <div className="pack-preview">
                      {pack.cards.slice(0, 3).map((card) => (
                        <div key={`${pack.id}-${card.conceptName}-${card.question}`}>
                          <strong>{card.conceptName}</strong>
                          <div>{hasCloze(card.question) ? renderClozeMaskText(card.question) : card.question}</div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="modal-actions" style={{ padding: 0, border: 0, marginTop: 10 }}>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void importPack(pack, 'practice')}>导入并开刷</button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void importPack(pack, 'cards')}>加入卡片库</button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept=".json,.foldpack,.foldpack.json,application/json"
            onChange={(event) => {
              void loadFile(event.target.files?.[0]);
              event.currentTarget.value = '';
            }}
          />
          <button
            type="button"
            className="pack-dropzone"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void loadFile(event.dataTransfer.files?.[0]);
            }}
          >
            <strong>拖入 .foldpack.json，或点击选择文件</strong>
            <span className="faint">支持 JSON 学习包，最大 {Math.round(MAX_TEXT_FILE_BYTES / 1024 / 1024)} MB</span>
          </button>
          <label className="field">
            <span className="field-label">粘贴 .foldpack JSON</span>
            <textarea className="textarea" rows={8} aria-label="粘贴 .foldpack JSON" value={rawJson} onChange={(event) => setRawJson(event.target.value)} placeholder="粘贴由折页导出的 fold-pack/1 JSON…" />
          </label>
          {parsedFile.error ? <div className="form-error" role="alert">{parsedFile.error}</div> : null}
          {parsedFile.pack ? (
            <div className="pack-preview">
              <strong>{parsedFile.pack.title}</strong>
              <div>{parsedFile.pack.description || '没有描述'}</div>
              <div className="pack-meta">{parsedFile.pack.cards.length} 张卡片</div>
              <div className="pack-tags">{parsedFile.pack.tags.map((tag) => <span className="tag-chip" key={tag}>{tag}</span>)}</div>
              {parsedFile.pack.source ? <span className="chip chip-plain">含来源原文：{parsedFile.pack.source.title}</span> : null}
            </div>
          ) : null}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={directEnable} onChange={(event) => setDirectEnable(event.target.checked)} />
            直接启用导入的卡片
          </label>
          <div className="modal-actions" style={{ padding: 0, border: 0 }}>
            <button type="button" className="btn btn-primary" disabled={busy || !parsedFile.pack} onClick={() => parsedFile.pack && void importPack(parsedFile.pack, 'cards', directEnable)}>
              {busy ? '正在导入…' : '确认导入学习包'}
            </button>
          </div>
          <span className="faint tiny">{directEnable ? '导入后卡片会直接进入复习队列。' : '导入后卡片会保存为草稿。'}</span>
        </div>
      )}
    </Modal>
  );
}
