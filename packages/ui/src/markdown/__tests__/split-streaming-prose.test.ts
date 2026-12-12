import type { MermaidMarkdownPart } from '../split-mermaid-blocks';
import { splitStreamingProse } from '../split-streaming-prose';

const long = '清晰的长段落。'.repeat(600);
const prose = (markdown: string, key = '0'): MermaidMarkdownPart => ({
  kind: 'markdown',
  key,
  markdown,
});

describe('splitStreamingProse', () => {
  test('leaves short, unbroken or unfinished paragraphs alone', () => {
    for (const text of [
      '短文\n\n下一段',
      long,
      long + '\n\n',
      long + '\n\n   ',
      '\n'.repeat(4200) + '只有空行',
    ]) {
      const parts = [prose(text)];
      expect(splitStreamingProse(parts)).toEqual(parts);
    }
  });

  test('retains source offsets, including CRLF and surrogate pairs, as the tail grows', () => {
    const first = '## 标题\r\n\r\n- a\r\n- b\r\n\r\n' + long + '🪴\r\n\r\n';
    const second = long + '\n\n';
    const next = splitStreamingProse([prose(first + second + '继续')]);
    expect(next).toEqual([
      prose(first),
      prose(second, '0:prose:' + first.length),
      prose('继续', '0:prose:' + (first.length + second.length)),
    ]);
    expect(splitStreamingProse([prose(first + second + '继续\n\n```ts\n')]).slice(0, 2)).toEqual(
      next.slice(0, 2),
    );
  });

  test.each([
    ['quote', '> ' + long],
    ['list', '- ' + long],
    ['numbered list', '2) ' + long],
    ['indentation', '    ' + long],
    ['heading', '## ' + long],
    ['setext heading', long + '\n==='],
    ['table', 'a | b\n--- | ---\n' + long + ' | x'],
    ['code', '```js\n\n' + long],
    ['math', '$$\n\n' + long],
    ['HTML', '<pre>\n\n' + long],
    ['reference', '[label][id]\n\n' + long],
    ['escaped math', '\\[\n\n' + long],
  ])('keeps a %s and its potential continuation together', (_, prefix) => {
    const parts = [prose(prefix + '\n\n下一段')];
    expect(splitStreamingProse(parts)).toEqual(parts);
  });

  test('keeps diagrams and neighboring page identities independent', () => {
    const diagram = {
      kind: 'mermaid',
      key: '5',
      markdown: long + '\n\nB',
      source: 'A-->B',
    } as const;
    const parts = [prose('开头'), diagram, prose(long + '\n\n结尾', '8')];
    const result = splitStreamingProse(parts);
    expect(result[1]).toBe(diagram);
    expect(result.map((part) => part.key)).toEqual(['0', '5', '8', '8:prose:' + (long.length + 2)]);
    expect(result.map((part) => part.markdown).join('')).toBe(
      parts.map((part) => part.markdown).join(''),
    );
  });
});
