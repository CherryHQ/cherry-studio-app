import { safeParseJson } from '../safeParseJson';

test.each([
  ['{"name":"Cherry"}', { name: 'Cherry' }],
  ['[1,2]', [1, 2]],
  ['null', null],
  ['42', 42],
] as const)('returns the decoded JSON value for %s', (raw, value) => {
  expect(safeParseJson(raw)).toEqual({ ok: true, value });
});

test.each(['{', ''])('returns the parse error for malformed JSON (%j)', (raw) => {
  expect(safeParseJson(raw)).toEqual({ ok: false, error: expect.any(SyntaxError) });
});
