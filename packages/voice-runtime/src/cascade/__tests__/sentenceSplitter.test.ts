import { createSentenceSplitter } from '../index';

describe('createSentenceSplitter', () => {
  it('flushes an early short first clause and groups later sentences naturally', () => {
    const splitter = createSentenceSplitter({ firstMinChars: 10, minChars: 20, maxChars: 120 });

    expect(splitter.push('好的，')).toEqual([]);
    expect(splitter.push('我现在帮你查一下，')).toEqual(['好的，我现在帮你查一下，']);
    expect(splitter.push('稍等。')).toEqual([]);
    expect(splitter.push('这是后面的详细内容说明和完整解释。')).toEqual([
      '稍等。这是后面的详细内容说明和完整解释。',
    ]);
  });

  it('splits mixed Chinese/English while protecting decimals, abbreviations, and code blocks', () => {
    const splitter = createSentenceSplitter({ firstMinChars: 8, minChars: 18, maxChars: 140 });
    const emitted: string[] = [];

    emitted.push(...splitter.push('好的，我帮你看一下。'));
    emitted.push(...splitter.push('圆周率大约是 3.14 左右，请参考 Dr. Smith 的文档。'));
    emitted.push(...splitter.push('\n```ts\nconst x = 1;\n```\n'));
    emitted.push(...splitter.push('查看 [官网](https://example.com) 了解更多。'));
    emitted.push(...splitter.flush());

    expect(emitted[0]).toBe('好的，我帮你看一下。');
    expect(emitted.join(' ')).toContain('3.14');
    expect(emitted.join(' ')).toContain('Dr. Smith');
    expect(emitted.join(' ')).toContain('官网');
    expect(emitted.join(' ')).not.toContain('const x = 1');
    expect(emitted.join(' ')).not.toContain('https://example.com');
  });
});
