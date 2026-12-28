import type { File } from 'expo-file-system';

import { projectDiagnosticLine, readRawLines, SourceChangedError } from '../sourceCollector';

function snapshot(bytes: Uint8Array, claimedSize = bytes.length) {
  const close = jest.fn();
  const file = {
    size: claimedSize,
    open: () => {
      let offset = 0;
      return {
        close,
        readBytesSync: (size: number) => {
          const result = bytes.subarray(offset, offset + size);
          offset += result.length;
          return result;
        },
      };
    },
  } as unknown as File;
  return { file, close };
}

test('preserves raw bytes across chunk boundaries and the last unterminated line', async () => {
  const first = `${'中'.repeat(23000)}\r\n`;
  const final = '{"raw":"secret"}';
  const { file, close } = snapshot(new TextEncoder().encode(first + final));
  const lines = [];
  for await (const line of readRawLines(file)) lines.push(new TextDecoder().decode(line.data));
  expect(lines).toEqual([first, final]);
  expect(close).toHaveBeenCalledTimes(1);
});

test('detects a truncated snapshot and closes the handle even on reader cancellation', async () => {
  const { file, close } = snapshot(new Uint8Array([10]), 100);
  await expect(
    (async () => {
      for await (const line of readRawLines(file)) {
        expect(line.tooLarge).toBe(false);
      }
    })(),
  ).rejects.toBeInstanceOf(SourceChangedError);
  expect(close).toHaveBeenCalledTimes(1);
  const aborted = snapshot(new Uint8Array([10]));
  const controller = new AbortController();
  controller.abort();
  await expect(readRawLines(aborted.file, 1, controller.signal).next()).rejects.toBeDefined();
  expect(aborted.close).toHaveBeenCalledTimes(1);
});

const line = (value: unknown) => ({
  tooLarge: false,
  data: new TextEncoder().encode(JSON.stringify(value)),
});
const scope = { fromMs: 1000, toMs: 2000, profileId: 'local' };
const record = {
  schemaVersion: 1,
  capture: 'metadata',
  timestamp: new Date(1500).toISOString(),
  level: 'error',
  module: 'HTTP',
  message: 'private request',
  facts: { statusCode: 401, responseBody: 'private body' },
  environment: { profileId: 'local' },
};

test('rejects legacy raw logs and reprojects metadata before range filtering', () => {
  expect(projectDiagnosticLine(line({ ...record, capture: 'raw' }), 'logs', scope)).toBe(
    'malformed',
  );
  const projected = projectDiagnosticLine(line(record), 'logs', scope);
  if (!projected || projected === 'malformed') throw new Error('Expected metadata');
  const text = new TextDecoder().decode(projected.data);
  expect(JSON.parse(text)).toMatchObject({ facts: { statusCode: 401 } });
  expect(text).not.toContain('private');
  expect(projectDiagnosticLine(line(record), 'logs', { ...scope, fromMs: 1600 })).toBeUndefined();
});

test.each([
  undefined,
  { accountSubjectId: 'local' },
  { profileId: '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60' },
  { profileId: 123 },
  { profileId: 'local', profileKind: 'invalid' },
])('skips logs with environment %j without reporting a malformed line', (environment) => {
  expect(projectDiagnosticLine(line({ ...record, environment }), 'logs', scope)).toBeUndefined();
});

test.each([undefined, {}, { appVersion: '0.7.0', accountStatus: 'unknown' }])(
  'admits truly unattributed environment %j in recovery mode',
  (environment) => {
    const recoveryScope = {
      fromMs: 1000,
      toMs: 2000,
      profileId: 'profile-b',
      includeUnattributed: true,
    };
    expect(
      projectDiagnosticLine(line({ ...record, environment }), 'logs', recoveryScope),
    ).toMatchObject({
      timestamp: 1500,
    });
  },
);

test.each([
  { profileId: 'profile-a', profileKind: 'invalid' },
  { profileId: 'profile-a', appVersion: 123 },
  { profileId: 123 },
  { accountSubjectId: 'user-a' },
  { accountSubjectId: 'user-a', appVersion: '0.7.0' },
  { profileSubjectId: 'subject-a' },
  { organizationId: 'org-a' },
  { deploymentId: 'deploy-a' },
  { profileKind: 'cloud' },
  { accountIssuerHash: 'a'.repeat(64) },
  { profileIssuerHash: 'b'.repeat(64) },
  'corrupt',
])(
  'excludes malformed or identity-bearing environment %j from unattributed recovery mode',
  (environment) => {
    const recoveryScope = {
      fromMs: 1000,
      toMs: 2000,
      profileId: 'profile-b',
      includeUnattributed: true,
    };
    expect(
      projectDiagnosticLine(line({ ...record, environment }), 'logs', recoveryScope),
    ).toBeUndefined();
  },
);

test('accepts a trace from the profile snapshot without an event identity', () => {
  const trace = {
    schemaVersion: 1,
    revision: 1,
    capture: 'metadata',
    processId: 'process-1',
    traceId: 'a'.repeat(32),
    spanId: 'b'.repeat(16),
    parentSpanId: null,
    name: 'mcp.call_tool',
    context: {},
    attributes: {},
    status: 'running',
    startedAt: 1500,
  };
  expect(projectDiagnosticLine(line(trace), 'traces', scope)).toMatchObject({ timestamp: 1500 });
});
