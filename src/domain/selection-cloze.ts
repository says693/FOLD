export interface SelectionClozeDraft {
  conceptName: string;
  question: string;
  answer: string;
  evidenceExcerpt: string;
  evidenceStartUtf16: number;
  evidenceEndUtf16: number;
}

export type BuildSelectionClozeResult =
  | { ok: true; draft: SelectionClozeDraft }
  | { ok: false; error: string };

const SENTENCE_ENDINGS = new Set(['\n', '\r', '。', '！', '？', '；', '.', '!', '?', ';']);
const CONTEXT_RADIUS = 180;

function splitsSurrogatePair(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function isSentenceBoundary(content: string, index: number): boolean {
  const char = content[index];
  if (!SENTENCE_ENDINGS.has(char)) return false;
  if (char !== '.') return true;
  if (/\d/.test(content[index - 1] ?? '') && /\d/.test(content[index + 1] ?? '')) return false;
  for (const start of [index - 1, index - 3]) {
    if (start >= 0 && /^(?:e\.g\.|i\.e\.)$/i.test(content.slice(start, start + 4))) return false;
  }
  const initialBefore = content[index - 2] === '.' && /[A-Z]/.test(content[index - 3] ?? '');
  const initialAfter = /[A-Z]/.test(content[index + 1] ?? '') && content[index + 2] === '.';
  return !(/[A-Z]/.test(content[index - 1] ?? '') && (initialBefore || initialAfter));
}

export function buildSelectionClozeDraft(input: {
  content: string;
  startUtf16: number;
  endUtf16: number;
  sourceTitle?: string | null;
}): BuildSelectionClozeResult {
  const { content, startUtf16, endUtf16 } = input;
  if (
    !Number.isInteger(startUtf16) || !Number.isInteger(endUtf16)
    || startUtf16 < 0 || startUtf16 >= endUtf16 || endUtf16 > content.length
  ) {
    return { ok: false, error: '选区位置无效，请重新框选原文。' };
  }

  let selStart = startUtf16;
  let selEnd = endUtf16;
  while (selStart < selEnd && /\s/u.test(content[selStart])) selStart += 1;
  while (selEnd > selStart && /\s/u.test(content[selEnd - 1])) selEnd -= 1;
  const selectedText = content.slice(selStart, selEnd);
  if (!selectedText) return { ok: false, error: '请框选非空的关键术语或短语。' };
  if (splitsSurrogatePair(content, selStart) || splitsSurrogatePair(content, selEnd)) {
    return { ok: false, error: '选区截断了字符，请重新框选完整文字。' };
  }
  if (/[\r\n]/u.test(selectedText)) return { ok: false, error: '请在同一行内框选关键术语或短语。' };
  if (selectedText.includes('{{') || selectedText.includes('}}')) {
    return { ok: false, error: '选区不能包含挖空标记。' };
  }
  const length = Array.from(selectedText).length;
  if (length > 160) return { ok: false, error: '选区不能超过 160 个字符。' };
  if (length < 2 && !/[\u4e00-\u9fff]/u.test(selectedText)) {
    return { ok: false, error: '请至少框选两个字符，或一个汉字。' };
  }

  let sentStart = Math.max(0, selStart - CONTEXT_RADIUS);
  let sentEnd = Math.min(content.length, selEnd + CONTEXT_RADIUS);
  if (splitsSurrogatePair(content, sentStart)) sentStart += 1;
  if (splitsSurrogatePair(content, sentEnd)) sentEnd -= 1;
  for (let index = selStart - 1; index >= sentStart; index -= 1) {
    if (isSentenceBoundary(content, index)) {
      sentStart = index + 1;
      break;
    }
  }
  if (isSentenceBoundary(content, selEnd - 1)) {
    sentEnd = selEnd;
  } else {
    for (let index = selEnd; index < sentEnd; index += 1) {
      if (isSentenceBoundary(content, index)) {
        sentEnd = index + (content[index] === '\n' || content[index] === '\r' ? 0 : 1);
        break;
      }
    }
  }
  while (sentStart < selStart && /\s/u.test(content[sentStart])) sentStart += 1;
  while (sentEnd > selEnd && /\s/u.test(content[sentEnd - 1])) sentEnd -= 1;
  const before = content.slice(sentStart, selStart);
  const after = content.slice(selEnd, sentEnd);
  if (!before.trim() && !after.trim()) {
    return { ok: false, error: '选区占满整句，建议只框选句子里的关键术语或短语以保留上下文。' };
  }

  const concept = selectedText.replace(/[?？。！!,，.;；:：]+$/u, '').replace(/\s+/gu, ' ').trim();
  return {
    ok: true,
    draft: {
      conceptName: Array.from(concept).slice(0, 36).join('') || '阅读挖空卡',
      question: `${before}{{c1::${selectedText}}}${after}`,
      answer: selectedText,
      evidenceExcerpt: content.slice(sentStart, sentEnd),
      evidenceStartUtf16: sentStart,
      evidenceEndUtf16: sentEnd,
    },
  };
}
