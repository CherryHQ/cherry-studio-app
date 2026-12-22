import { splitPreviewChunks } from '../split-preview-chunks';

test('keeps short completed content in one naturally sized block', () => {
  expect(splitPreviewChunks('first\nsecond')).toEqual([{ offset: 0, text: 'first\nsecond' }]);
});

test.each([
  ['multiline', '  line\n'.repeat(10_000)],
  ['minified', 'const value = 1;'.repeat(10_000)],
  ['blank lines', '\n'.repeat(100)],
  ['Windows line endings', `${'x'.repeat(1_023)}\r\n`.repeat(10)],
  ['surrogate pairs', `${'x'.repeat(1_023)}🚀`.repeat(10)],
])('chunks %s without dropping or reordering content', (_name, text) => {
  const chunks = splitPreviewChunks(text);
  expect(chunks.map((chunk) => chunk.text).join('')).toBe(text);
  let offset = 0;
  for (const chunk of chunks) {
    expect(chunk.offset).toBe(offset);
    expect(chunk.text.length).toBeGreaterThan(0);
    expect(chunk.text.length).toBeLessThanOrEqual(1_024);
    expect(chunk.text.match(/\n/g)?.length ?? 0).toBeLessThanOrEqual(16);
    expect(chunk.text).not.toMatch(/^[\uDC00-\uDFFF]/);
    expect(chunk.text).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(chunk.text).not.toMatch(/\r$/);
    offset += chunk.text.length;
  }
});
