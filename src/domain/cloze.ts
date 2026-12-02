export type ClozeSegment =
  | { type: 'text'; value: string }
  | { type: 'cloze'; index: number; answer: string; hint: string | null | undefined; raw: string };

function parseInner(inner: string, raw: string, allowEmpty = false): Extract<ClozeSegment, { type: 'cloze' }> | null {
  if (!inner && !allowEmpty) return null;
  const firstSeparator = inner.indexOf('::');
  if (firstSeparator >= 0) {
    const marker = inner.slice(0, firstSeparator);
    if (marker.length > 1 && marker[0] === 'c') {
      const digits = marker.slice(1);
      let numeric = digits.length > 0;
      for (const char of digits) {
        if (char < '0' || char > '9') numeric = false;
      }
      const index = Number(digits);
      if (numeric && Number.isSafeInteger(index) && index > 0) {
        const rest = inner.slice(firstSeparator + 2);
        const hintSeparator = rest.indexOf('::');
        const answer = hintSeparator < 0 ? rest : rest.slice(0, hintSeparator);
        const hint = hintSeparator < 0 ? null : rest.slice(hintSeparator + 2);
        return answer || allowEmpty
          ? { type: 'cloze', index, answer, hint: hint || null, raw }
          : null;
      }
    }
  }
  return { type: 'cloze', index: 1, answer: inner, hint: null, raw };
}

export function parseClozeSegments(text: string): ClozeSegment[] {
  const segments: ClozeSegment[] = [];
  let cursor = 0;
  let textStart = 0;

  while (cursor < text.length) {
    const open = text.indexOf('{{', cursor);
    if (open < 0) break;
    const close = text.indexOf('}}', open + 2);
    const end = close < 0 ? text.length : close + 2;
    const raw = text.slice(open, end);
    const cloze = parseInner(text.slice(open + 2, close < 0 ? end : close), raw, close < 0);
    if (!cloze) {
      cursor = close + 2;
      continue;
    }
    if (close < 0) {
      // An unfinished edit must never expose its answer or its unfinished hint.
      cloze.answer = cloze.answer.split('::', 1)[0];
      cloze.hint = undefined;
    }
    if (open > textStart) segments.push({ type: 'text', value: text.slice(textStart, open) });
    segments.push(cloze);
    cursor = end;
    textStart = cursor;
  }

  if (textStart < text.length) segments.push({ type: 'text', value: text.slice(textStart) });
  if (segments.length === 0 && text.length > 0) segments.push({ type: 'text', value: text });
  return segments;
}

export function hasCloze(text: string): boolean {
  return parseClozeSegments(text).some((segment) => segment.type === 'cloze');
}

export function extractClozeAnswers(text: string): string[] {
  return parseClozeSegments(text)
    .filter((segment): segment is Extract<ClozeSegment, { type: 'cloze' }> => segment.type === 'cloze')
    .map((segment) => segment.answer);
}

export function stripClozeToPlainAnswer(text: string): string {
  return parseClozeSegments(text)
    .map((segment) => segment.type === 'text' ? segment.value : segment.answer)
    .join('');
}

export function isSafeClozeHint(hint: string | undefined, answerOrAnswers: string | readonly string[]): boolean {
  const normalize = (value: string) => value.replace(/\s+/g, '').toLocaleLowerCase();
  const normalizedHint = normalize(hint ?? '');
  const answers = typeof answerOrAnswers === 'string' ? [answerOrAnswers] : answerOrAnswers;
  return Boolean(normalizedHint && answers.length > 0 && answers.every((answer) => {
    const normalizedAnswer = normalize(answer);
    return normalizedAnswer && !normalizedHint.includes(normalizedAnswer);
  }));
}

export function renderClozeMaskText(text: string): string {
  const segments = parseClozeSegments(text);
  const allAnswers = segments.filter((segment) => segment.type === 'cloze').map((segment) => segment.answer);
  return segments
    .map((segment) => {
      if (segment.type === 'text') return segment.value;
      return isSafeClozeHint(segment.hint ?? undefined, allAnswers)
        ? `[ ____（${segment.hint}）]`
        : '[ ____ ]';
    })
    .join('');
}
