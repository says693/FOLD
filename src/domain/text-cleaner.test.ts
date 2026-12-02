import { describe, expect, it } from 'vitest';

import { cleanStudyText, htmlToCleanMarkdown, MAX_CLEAN_INPUT_CHARS } from './text-cleaner';

describe('htmlToCleanMarkdown', () => {
  it('removes executable or hidden blocks and converts common structure to Markdown', () => {
    const result = htmlToCleanMarkdown(
      '<h1>Title</h1><p>A &amp; B<br>next</p><ul><li>one</li><li><b>two</b></li></ul><blockquote>quoted</blockquote>'
        + '<script>alert(1)</script><style>bad</style><iframe>bad</iframe><noscript>bad</noscript><svg>bad</svg><!-- hidden -->',
    );
    expect(result).toContain('# Title');
    expect(result).toContain('A & B\nnext');
    expect(result).toContain('- one\n- two');
    expect(result).toContain('> quoted');
    expect(result).not.toMatch(/alert|hidden|bad/);
  });

  it('wraps preformatted and inline code and decodes supported entities', () => {
    expect(htmlToCleanMarkdown('<pre><code>  x &lt; 2\n  return &#x1F600;</code></pre><p><code>a &quot;b&quot;</code> &#39;x&#39; &#65;</p>'))
      .toBe('```\n  x < 2\n  return 😀\n```\n\n`a "b"` \'x\' A');
  });

  it('keeps code conversion semantics for hidden blocks, comments and decoded tags', () => {
    expect(htmlToCleanMarkdown('<pre><script>hidden</script>safe</pre>')).toBe('```\nsafe\n```');
    expect(htmlToCleanMarkdown('<code><!-- hidden -->safe</code>')).toBe('`safe`');
    expect(htmlToCleanMarkdown('<pre>&lt;tag&gt;value&lt;/tag&gt;</pre>')).toBe('```\nvalue\n```');
    expect(htmlToCleanMarkdown('<code>&lt;tag&gt;value&lt;/tag&gt;</code>')).toBe('`value`');
  });

  it.each(['<'.repeat(80_000), '<script>'.repeat(10_000), '<pre>'.repeat(10_000), '<!-->'.repeat(10_000)])(
    'processes repeated unmatched HTML delimiters in linear time (%#. input)', (input) => {
      const started = performance.now();
      const result = htmlToCleanMarkdown(input);
      expect(performance.now() - started).toBeLessThan(200);
      expect(typeof result).toBe('string');
      if (input[1] === '<') expect(result).toBe(input);
    },
  );

  it('caps HTML input before scanning and preserves complete Unicode characters at the boundary', () => {
    const prefix = 'x'.repeat(MAX_CLEAN_INPUT_CHARS);
    expect(htmlToCleanMarkdown(`${prefix}<p>discarded</p>`)).toBe(prefix);
    expect(htmlToCleanMarkdown(`${'x'.repeat(MAX_CLEAN_INPUT_CHARS - 1)}😀discarded`))
      .toBe('x'.repeat(MAX_CLEAN_INPUT_CHARS - 1));
  });
});

describe('cleanStudyText', () => {
  it('normalizes line endings and spaces, removes short boilerplate, and counts citations and merges', () => {
    const result = cleanStudyText('First [1] line\r\nwrapped [12, 13] [1-3].\r\n阅读原文');
    expect(result.cleaned).toBe('First line wrapped .');
    expect(result.stats).toEqual({ removedLines: 1, mergedParagraphs: 1, removedCitations: 3 });
  });

  it('preserves links, fenced code, headings, quotes, lists, Q/A, and delimiters while merging prose', () => {
    const input = [
      'A paragraph', 'continues here [1] and [source](https://example.test/1).',
      '', '# Heading [2]', '> quote [3]', '- list [4]', '1. numbered [5]', 'Q: question [6]',
      '::', '->', '=>', '```ts', 'const value = "[7]";', '```',
    ].join('\n');
    const result = cleanStudyText(input);
    expect(result.cleaned).toBe([
      'A paragraph continues here and [source](https://example.test/1).',
      '', '# Heading', '> quote', '- list', '1. numbered', 'Q: question', '::', '->', '=>',
      '```ts', 'const value = "[7]";', '```',
    ].join('\n'));
    expect(result.stats).toEqual({ removedLines: 0, mergedParagraphs: 1, removedCitations: 6 });
  });

  it('honors disabled options and collapses excessive blank lines by default', () => {
    const result = cleanStudyText('A\r\n[1]\n\n\nB\u00a0C', {
      mergeBrokenLines: false,
      stripCitations: false,
      stripNoiseLines: false,
    });
    expect(result.cleaned).toBe('A\n[1]\n\nB C');
    expect(result.stats).toEqual({ removedLines: 0, mergedParagraphs: 0, removedCitations: 0 });
    expect(cleanStudyText('a\n\n\n\nb').cleaned).toBe('a\n\nb');
  });

  it('keeps blank lines inside fenced code while normalizing the surrounding prose', () => {
    const result = cleanStudyText('```text\none\n\n\nfour\n```\n\n\nEnd');
    expect(result.cleaned).toBe('```text\none\n\n\nfour\n```\n\nEnd');
  });

  it.each(['['.repeat(80_000), `${'['.repeat(80_000)}]`, `[${'1'.repeat(80_000)} `])(
    'processes unmatched citations and links in linear time (%#. input)', (input) => {
      const started = performance.now();
      expect(cleanStudyText(input).cleaned).toBe(input.trim());
      expect(performance.now() - started).toBeLessThan(200);
    },
  );

  it('preserves escaped link delimiters and images while removing only citations outside links', () => {
    const result = cleanStudyText(String.raw`[1](https://example.test/a\)) ![2](image) [a\] [3](url) [4–6] [[7]]`);
    expect(result.cleaned).toBe(String.raw`[1](https://example.test/a\)) ![2](image) [a\] [3](url) []`);
    expect(result.stats.removedCitations).toBe(2);
  });

  it('caps study text before normalization and citation removal', () => {
    const prefix = 'x'.repeat(MAX_CLEAN_INPUT_CHARS);
    expect(cleanStudyText(`${prefix}[1]discarded`).cleaned).toBe(prefix);
    expect(cleanStudyText(`${'x'.repeat(MAX_CLEAN_INPUT_CHARS - 1)}😀discarded`).cleaned)
      .toBe('x'.repeat(MAX_CLEAN_INPUT_CHARS - 1));
  });
});
