import { describe, expect, it } from 'vitest';

import { buildReversedCardDraft, isDuplicateReversedCard, normalizeFlipKey } from './card-flip';

describe('normalizeFlipKey', () => {
  it('trims, collapses whitespace, folds case, and ignores trailing punctuation', () => {
    expect(normalizeFlipKey('  What   IS this?!。:：  ')).toBe('what is this');
    expect(normalizeFlipKey('中文答案？？！！')).toBe('中文答案');
    expect(normalizeFlipKey('  ')).toBe('');
  });
});

describe('buildReversedCardDraft', () => {
  it('reverses a plain Q&A and normalizes tags', () => {
    expect(buildReversedCardDraft({
      conceptName: ' Paris ', question: ' What is the capital of France? ', answer: ' Paris ',
      tags: [' #geo ', 'geo', ' #study '],
    })).toEqual({
      ok: true,
      draft: {
        conceptName: 'Paris（反向）', question: 'Paris', answer: 'What is the capital of France?',
        tags: ['geo', 'study'], hasClozeWarning: false, warning: null,
      },
    });
  });

  it('expands a cloze prompt and a cloze answer with a warning', () => {
    expect(buildReversedCardDraft({
      conceptName: 'Geography', question: ' {{c1::Paris::capital}} is the capital of France? ',
      answer: ' {{c2::Europe}} ',
    })).toEqual({
      ok: true,
      draft: {
        conceptName: 'Geography（反向）', question: 'Europe', answer: 'Paris is the capital of France?',
        tags: [], hasClozeWarning: true,
        warning: '原卡包含挖空语法，生成反向卡时已自动展开为普通问答，创建后可按需微调。',
      },
    });
  });

  it('expands answer-only clozes independently and adds the cloze warning', () => {
    expect(buildReversedCardDraft({ conceptName: 'Paris', question: 'Capital of France?', answer: '{{c1::Paris}}' }))
      .toMatchObject({
        ok: true,
        draft: {
          question: 'Paris', answer: 'Capital of France?', hasClozeWarning: true,
          warning: '原卡包含挖空语法，生成反向卡时已自动展开为普通问答，创建后可按需微调。',
        },
      });
  });

  it('rejects blank inputs and fields emptied by cloze expansion', () => {
    expect(buildReversedCardDraft({ conceptName: 'x', question: ' ', answer: 'answer' }))
      .toEqual({ ok: false, error: '题目和答案都不能为空。' });
    expect(buildReversedCardDraft({ conceptName: 'x', question: 'question', answer: ' ' }))
      .toEqual({ ok: false, error: '题目和答案都不能为空。' });
    expect(buildReversedCardDraft({ conceptName: 'x', question: '{{c1:: }}', answer: 'answer' }))
      .toEqual({ ok: false, error: '题目或答案的挖空语法无效或内容为空，请检查配对的 {{…}} 和非空答案。' });
    expect(buildReversedCardDraft({ conceptName: 'x', question: '{{c1::answer}}', answer: '{{c1:: }}' }))
      .toEqual({ ok: false, error: '题目或答案的挖空语法无效或内容为空，请检查配对的 {{…}} 和非空答案。' });
  });

  it.each(['{{}}', '{{   }}', '{{c1::}}', '{{c1::   }}', '{{c1::::hint}}'])(
    'rejects an empty or hint-only cloze in either field: %s', (cloze) => {
      const expected = { ok: false, error: '题目或答案的挖空语法无效或内容为空，请检查配对的 {{…}} 和非空答案。' };
      expect(buildReversedCardDraft({ conceptName: 'x', question: cloze, answer: 'answer' })).toEqual(expected);
      expect(buildReversedCardDraft({ conceptName: 'x', question: 'question', answer: cloze })).toEqual(expected);
    },
  );

  it.each([
    '{{c1::{{c2::}}}}',
    '{{c1::{{c2::foo}}}}',
    '{{c1::foo',
    'foo}}',
    '{{::hint}}',
  ])('rejects malformed or nested cloze syntax: %s', (question) => {
    expect(buildReversedCardDraft({ conceptName: 'x', question, answer: 'answer' })).toMatchObject({ ok: false });
  });

  it('allows single braces in code and JSON text', () => {
    expect(buildReversedCardDraft({ conceptName: 'x', question: 'What is { foo: 1 }?', answer: 'A plain object.' }))
      .toMatchObject({ ok: true, draft: { question: 'A plain object.', answer: 'What is { foo: 1 }?' } });
  });

  it('uses a fallback name, adds the reverse suffix once, and strips it on a double flip', () => {
    const create = (conceptName: string) => buildReversedCardDraft({ conceptName, question: 'q', answer: 'a' });
    expect(create(' ')).toMatchObject({ ok: true, draft: { conceptName: '反向卡片' } });
    expect(create('记忆（反向）')).toMatchObject({ ok: true, draft: { conceptName: '记忆' } });
    expect(create('（反向）')).toMatchObject({ ok: true, draft: { conceptName: '（反向）' } });

    const flipped = create('记忆（反向）');
    if (!flipped.ok) throw new Error('Expected a reversed draft');
    expect(buildReversedCardDraft(flipped.draft)).toMatchObject({
      ok: true,
      draft: { conceptName: '记忆（反向）', question: 'q', answer: 'a' },
    });
  });
});

describe('isDuplicateReversedCard', () => {
  it('matches punctuation, casing, and whitespace while rejecting empty candidates', () => {
    expect(isDuplicateReversedCard(' Paris?!', ['paris', 'other'])).toBe(true);
    expect(isDuplicateReversedCard('what is it?', [' What   IS it! ', 'else'])).toBe(true);
    expect(isDuplicateReversedCard('   ', [''])).toBe(false);
    expect(isDuplicateReversedCard('unmatched', ['other'])).toBe(false);
  });
});
