import { extractAgentEmoji } from '../utils/extractAgentEmoji';

test.each(['🍒', '❤️', '☀️', '1️⃣', '🇨🇳', '🧑🏽‍💻', '👨‍👩‍👧‍👦', '🏃‍♀️', '🏴󠁧󠁢󠁳󠁣󠁴󠁿'])(
  'extracts a single valid emoji: %s',
  (emoji) => {
    expect(extractAgentEmoji(emoji)).toBe(emoji);
  },
);

test('replaces the current emoji whether a new emoji is appended or prepended', () => {
  expect(extractAgentEmoji('🦊🚀', '🦊')).toBe('🚀');
  expect(extractAgentEmoji('🚀🦊', '🦊')).toBe('🚀');
});

test('returns the matching or last emoji for emoji-only sequences', () => {
  expect(extractAgentEmoji('🦊🦊', '🦊')).toBe('🦊');
  expect(extractAgentEmoji('🦊', '🦊')).toBe('🦊');
  expect(extractAgentEmoji('🦊🚀')).toBe('🚀');
});

test.each([
  '',
  ' ',
  'abc',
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
  expect(extractAgentEmoji(text, '🦊')).toBeUndefined();
});
