import {
  extractClozeAnswers,
  hasCloze,
  renderClozeMaskText,
  stripClozeToPlainAnswer,
} from '../domain/cloze';

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function detectSpeechLang(text: string): 'zh-CN' | 'en-US' {
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  const latin = text.match(/[a-z]/gi)?.length ?? 0;
  return cjk > 0 && (latin === 0 || cjk / (cjk + latin) >= 0.2) ? 'zh-CN' : 'en-US';
}

function cleanSpeechMarkup(text: string): string {
  return text
    .replace(/\*\*|__/g, '')
    .replace(/(^|\n)\s{0,3}#{1,6}\s+/g, '$1')
    .replace(/`+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function prepareSpeechText(text: string, options?: { clozeMasked?: boolean }): string {
  let prepared = text;
  if (hasCloze(text)) {
    if (options?.clozeMasked) {
      prepared = renderClozeMaskText(text);
      const answers = extractClozeAnswers(text).map((answer) => cleanSpeechMarkup(answer).toLocaleLowerCase());
      prepared = prepared.replace(/\[\s*____(?:（([\s\S]*?)）)?\s*\]/g, (_match, hint: string | undefined) => {
        // A hint can also contain the answer to a different blank in this card.
        // Compare the spoken forms so removing markdown cannot reveal an answer.
        const spokenHint = hint ? cleanSpeechMarkup(hint).toLocaleLowerCase() : '';
        const safeHint = hint && !answers.some((answer) => spokenHint.includes(answer));
        return safeHint ? `空格（${hint}）` : '空格';
      });
    } else {
      prepared = stripClozeToPlainAnswer(text);
    }
  }
  return cleanSpeechMarkup(prepared);
}

export function speakText(text: string, options?: {
  rate?: number;
  clozeMasked?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}): boolean {
  if (!isSpeechSupported()) return false;
  const prepared = prepareSpeechText(text, options);
  if (!prepared) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(prepared);
    utterance.lang = detectSpeechLang(prepared);
    const rate = options?.rate ?? 1;
    utterance.rate = Number.isFinite(rate) ? Math.max(0.6, Math.min(1.8, rate)) : 1;
    utterance.onstart = () => options?.onStart?.();
    utterance.onend = () => options?.onEnd?.();
    utterance.onerror = () => options?.onError?.();
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    options?.onError?.();
    return false;
  }
}

export function stopSpeaking(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Speech cancellation may be unavailable during browser teardown.
  }
}
