// Use identical appends for the native replay and the deterministic render budget.
const paragraph =
  '阅读时，已经出现的文字应该始终留在原位。新内容可以逐步补充，读者也可以随时回到前面继续阅读。\n\n';
const section = [
  '## 进度记录',
  '- 第一项\n- 第二项',
  '| 项目 | 结果 |\n| --- | --- |\n| 示例 | 42 |',
  '```ts\nconst values = [1, 2, 3];\n\nconst sum = values.reduce((a, b) => a + b, 0);\n```',
  paragraph.repeat(60),
].join('\n\n');

export const streamingSamples = {
  prose: paragraph.repeat(420),
  mixed: section.repeat(7),
};
export const streamingAppends = Array.from(
  { length: 40 },
  (_, index) => `第 ${index + 1} 次更新，继续补充正文。\n\n`,
);
