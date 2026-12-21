import { extractAgentEmoji } from '../utils/extractAgentEmoji';

test.each(['🍒', '❤️', '☀️', '1️⃣', '🇨🇳', '🧑🏽‍💻', '👨‍👩‍👧‍👦', '🏃‍♀️'])(
  'extracts a single valid emoji: %s',
  (emoji) => {
    expect(extractAgentEmoji(emoji)).toBe(emoji);
  },
);

test('replaces the current emoji whether a new emoji is appended or prepended', () => {
  expect(extractAgentEmoji('🦊🚀', '🦊')).toBe('🚀');
  expect(extractAgentEmoji('🚀🦊', '🦊')).toBe('🚀');
});

test('ignores plain text composition typed around the current emoji', () => {
  expect(extractAgentEmoji('🦊yingtao', '🦊')).toBeUndefined();
});

test('collapses duplicate emojis and extracts an emoji from pasted mixed text', () => {
  expect(extractAgentEmoji('🦊🦊', '🦊')).toBe('🦊');
  expect(extractAgentEmoji('Hello 🚀 world')).toBe('🚀');
});

test.each(['', 'abc', '123', 'cherry-ip:mochi:cherry'])(
  'returns undefined for non-emoji input: %s',
  (text) => {
    expect(extractAgentEmoji(text)).toBeUndefined();
  },
);
