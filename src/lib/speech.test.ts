import { afterEach, describe, expect, it, vi } from 'vitest';

import { detectSpeechLang, isSpeechSupported, prepareSpeechText, speakText, stopSpeaking } from './speech';

afterEach(() => vi.unstubAllGlobals());

function mockSpeech() {
  const cancel = vi.fn();
  const speak = vi.fn<(utterance: SpeechSynthesisUtterance) => void>();
  class Utterance {
    text: string;
    lang = '';
    rate = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(text: string) { this.text = text; }
  }
  vi.stubGlobal('window', { speechSynthesis: { cancel, speak } });
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  return { cancel, speak };
}

describe('speech text preparation', () => {
  it('masks generic and Anki clozes before stripping markup without leaking hidden answers (A13)', () => {
    const text = '# 练习\n**地点** {{c1::SecretCity::地名}}，__年份__ {{c2::2037}}，原因 {{隐藏条件}}。';
    const prepared = prepareSpeechText(text, { clozeMasked: true });
    expect(prepared).toBe('练习 地点 空格（地名），年份 空格，原因 空格。');
    for (const answer of ['SecretCity', '2037', '隐藏条件']) expect(prepared).not.toContain(answer);
    expect(prepared).not.toContain('____');
  });

  it('omits hints which echo their own answer or an answer from another blank (A13)', () => {
    const prepared = prepareSpeechText(
      '{{c1::HiddenAnswer::Hint: hiddenanswer}} {{c2::Paris::Rome}} {{c3::Rome}}',
      { clozeMasked: true },
    );
    expect(prepared).toBe('空格 空格 空格');
    expect(prepared.toLowerCase()).not.toContain('hiddenanswer');
    expect(prepared).not.toContain('Paris');
    expect(prepared).not.toContain('Rome');
    expect(prepareSpeechText('{{c1::HiddenAnswer::**Hidden**Answer}}', { clozeMasked: true })).toBe('空格');
    expect(prepareSpeechText('{{c1::two words::two\n words}}', { clozeMasked: true })).toBe('空格');
  });

  it('reveals clean answers only when unmasked and strips light markdown and excess spaces', () => {
    expect(prepareSpeechText('## **The** `{{c1::answer::hint}}`\n__is__   {{here}}.'))
      .toBe('The answer is here.');
    expect(prepareSpeechText('  Plain\n  text  ', { clozeMasked: true })).toBe('Plain text');
    expect(prepareSpeechText('')).toBe('');
  });

  it('detects Chinese, English and predominantly Chinese mixed text', () => {
    expect(detectSpeechLang('学习方法')).toBe('zh-CN');
    expect(detectSpeechLang('Review the English answer.')).toBe('en-US');
    expect(detectSpeechLang('TCP 协议如何保证可靠传输？')).toBe('zh-CN');
    expect(detectSpeechLang('This is a long English explanation of the word 中.')).toBe('en-US');
    expect(detectSpeechLang('123')).toBe('en-US');
  });
});

describe('browser speech controls', () => {
  it('returns false without a browser or complete speech support', () => {
    vi.stubGlobal('window', undefined);
    expect(isSpeechSupported()).toBe(false);
    expect(speakText('test')).toBe(false);
    expect(() => stopSpeaking()).not.toThrow();
    vi.stubGlobal('window', { speechSynthesis: {} });
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);
    expect(isSpeechSupported()).toBe(false);
  });

  it('cancels previous speech, uses masked text and forwards lifecycle events', () => {
    const { cancel, speak } = mockSpeech();
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();
    expect(isSpeechSupported()).toBe(true);
    expect(speakText('隐藏 {{c1::不能泄露::提示}}', {
      clozeMasked: true, rate: 1.2, onStart, onEnd, onError,
    })).toBe(true);
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(speak.mock.invocationCallOrder[0]);
    const utterance = speak.mock.calls[0][0];
    expect(utterance.text).toBe('隐藏 空格（提示）');
    expect(utterance.text).not.toContain('不能泄露');
    expect(utterance.lang).toBe('zh-CN');
    expect(utterance.rate).toBe(1.2);
    utterance.onstart?.({} as SpeechSynthesisEvent);
    utterance.onend?.({} as SpeechSynthesisEvent);
    utterance.onerror?.({} as SpeechSynthesisErrorEvent);
    expect(onStart).toHaveBeenCalledOnce();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
    stopSpeaking();
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it.each([[0.1, 0.6], [4, 1.8], [NaN, 1]])('clamps rate %s to %s', (rate, expected) => {
    const { speak } = mockSpeech();
    expect(speakText('English text', { rate })).toBe(true);
    expect(speak.mock.calls[0][0].rate).toBe(expected);
    expect(speak.mock.calls[0][0].lang).toBe('en-US');
  });

  it('skips empty text and reports browser speech failures', () => {
    const { cancel, speak } = mockSpeech();
    expect(speakText('  ')).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    speak.mockImplementation(() => { throw new Error('speech unavailable'); });
    const onError = vi.fn();
    expect(speakText('test', { onError })).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
  });
});
