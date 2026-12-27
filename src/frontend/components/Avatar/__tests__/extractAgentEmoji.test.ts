import { extractAgentEmoji } from '../utils/extractAgentEmoji';

test.each(['🍒', '❤️', '☀️', '1️⃣', '🇨🇳', '🧑🏽‍💻', '👨‍👩‍👧‍👦', '🏃‍♀️', '🏴󠁧󠁢󠁳󠁣󠁴󠁿'])(
  'extracts a single valid emoji: %s',
  (emoji) => {
    expect(extractAgentEmoji(emoji)).toBe(emoji);
  },
);

test.each([
  '',
  ' ',
  'abc',
  '🦊🚀',
  '🚀🦊',
  '🦊🦊',
  '1\ufe0f',
  '🇨',
  '🧑‍',
  '你好',
  '123',
  'cherry-ip:mochi:cherry',
  'Hello 🚀 world',
  '🦊 ',
  ' 🦊',
  '🦊yingtao',
  '(´・ω・｀)',
  '¯\\_(ツ)_/¯',
  '(=^･ω･^=)',
  'o(╥﹏╥)o',
  '(♥_♥)',
  '(｡♥‿♥｡)',
  '✨(≧▽≦)✨',
  '(✿◡‿◡)❤️',
  '🦊(♥_♥)',
])('returns undefined for non-emoji, mixed, or kaomoji input: %s', (text) => {
  expect(extractAgentEmoji(text)).toBeUndefined();
});
