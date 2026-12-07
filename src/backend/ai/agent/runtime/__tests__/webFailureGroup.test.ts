import {
  formatDirectWebFailureGroup,
  isFailureGroupBlocked,
  isOverlappingFailureGroup,
} from '../webFailureGroup';

test('formats valid direct families and falls back to web for invalid inputs', () => {
  expect(formatDirectWebFailureGroup('exa')).toBe('web:exa');
  expect(formatDirectWebFailureGroup('  ExA-MCP  ')).toBe('web:exa-mcp');
  expect(formatDirectWebFailureGroup('exa/mcp')).toBe('web');
  expect(formatDirectWebFailureGroup(' ')).toBe('web');
});

test('isolates distinct direct/local web groups while blocking shared, unknown, and exact non-web groups', () => {
  for (const [target, failed, overlaps] of [
    ['web:exa', 'web:jina', false],
    ['web:exa', 'web:local', false],
    ['web:exa', 'web:exa', true],
    ['web:exa', 'web', true],
    ['web', 'web:jina', true],
    ['ssh:p1', 'ssh:p1', true],
    ['ssh:p1', 'ssh:p2', false],
    ['files', 'files', true],
    ['files', 'web', false],
    ['web', 'ssh:p1', false],
  ] as const) {
    expect(isOverlappingFailureGroup(target, failed)).toBe(overlaps);
    expect(isFailureGroupBlocked(target, new Set([failed]))).toBe(overlaps);
  }
  expect(isFailureGroupBlocked(undefined, ['web'])).toBe(false);
});
