import { File } from 'expo-file-system';
import { ZodError } from 'zod';

import type { DiagnosticFeedbackContext } from '@/shared/contracts/diagnostics';
import {
  DiagnosticLogsSchema,
  DiagnosticToolResultSchema,
  type DiagnosticLogs,
} from '@/shared/contracts/diagnosticSession';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import { readDiagnosticLogSummary } from '../diagnosticLogSummary';
import * as diagnosticMetadata from '../diagnosticMetadata';
import { profileSwitches } from './_profileSwitches';

jest.mock('expo-file-system', () => ({
  File: class {
    readonly name: string;

    constructor(fileName: string) {
      this.name = fileName;
    }
  },
}));

jest.mock('../diagnosticFiles', () => ({
  ...jest.requireActual<typeof import('../diagnosticFiles')>('../diagnosticFiles'),
  diagnosticDirectory: () => mockDirectory,
}));

jest.mock('@/shared/core/logger/LoggerService', () => ({ flushLogWriter: jest.fn() }));

const now = '2026-12-02T12:00:00.000Z';
const timestamp = '2026-12-02T11:00:00.000Z';
const mockDirectory = { exists: true, list: jest.fn((): File[] => []) };

function logRecord(overrides: Partial<DiagnosticLogs[number]> = {}): DiagnosticLogs[number] {
  return {
    schemaVersion: 1,
    capture: 'metadata',
    timestamp,
    level: 'warn',
    module: 'HttpTransport',
    message: 'HTTP request failed.',
    facts: {},
    ...overrides,
  };
}

function projectLog(record: Record<string, unknown>) {
  const projected = diagnosticMetadata.projectDiagnosticLog(record);
  if (!projected) throw new Error('Expected a diagnostic log projection');
  return projected;
}

function localLine(record: object) {
  return JSON.stringify({ ...record, environment: { profileId: 'local' } });
}

function logFile(lines: string[], modificationTime = 1, name = 'app-error.2026-12-02.log') {
  const bytes = new TextEncoder().encode(lines.join('\n'));
  const handle = {
    size: bytes.length,
    offset: 0,
    close: jest.fn(),
    readBytesSync: jest.fn((size: number) => {
      const result = bytes.subarray(handle.offset, handle.offset + size);
      handle.offset += result.length;
      return result;
    }),
  };
  const open = jest.fn(() => handle);
  const file = Object.assign(new File(name), { modificationTime, open });
  return { file, handle, open };
}

function readSummary(context?: DiagnosticFeedbackContext) {
  return readDiagnosticLogSummary(context, new AbortController().signal);
}

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  mockDirectory.exists = true;
  mockDirectory.list.mockReset();
  mockDirectory.list.mockReturnValue([]);
});

afterEach(() => {
  setActiveProfile(LOCAL_PROFILE);
  jest.restoreAllMocks();
});

test.each(profileSwitches)(
  'checks ownership before removing environment after switching from $previous.id to $active.id',
  async ({ previous, active }) => {
    setActiveProfile(active);
    const kept = logRecord({ facts: { statusCode: 429 } });
    const foreign = logRecord({ facts: { statusCode: 403 } });
    const { file } = logFile([
      JSON.stringify({ ...kept, environment: { profileId: active.id } }),
      JSON.stringify(foreign),
      JSON.stringify({ ...foreign, environment: { accountSubjectId: active.id } }),
      JSON.stringify({ ...foreign, environment: { profileId: active.id, platform: 'invalid' } }),
      JSON.stringify({ ...foreign, environment: { profileId: previous.id } }),
    ]);
    mockDirectory.list.mockImplementationOnce(() => {
      setActiveProfile(previous);
      return [file];
    });

    await expect(readSummary()).resolves.toEqual([kept]);
  },
);

test('returns projected warnings and errors without environment or identity fields', async () => {
  const environment = {
    profileId: 'local',
    accountSubjectId: 'u1',
    platform: 'ios',
    appVersion: '0.6.4',
  };
  const repetition = { count: 3, firstSeenAt: '2026-12-02T10:59:00.000Z', lastSeenAt: timestamp };
  const warn = projectLog({
    ...logRecord({ facts: { statusCode: 429 }, repetition }),
    environment,
  });
  const error = logRecord({ level: 'error', facts: { statusCode: 503, retryable: true } });
  expect(warn.environment).toEqual(environment);
  const { file } = logFile([JSON.stringify(warn), localLine(error)]);
  mockDirectory.list.mockReturnValue([file]);

  const data = await readSummary();

  expect(data).toHaveLength(2);
  expect(data).toMatchObject([
    { level: 'error', facts: { statusCode: 503, retryable: true } },
    { level: 'warn', facts: { statusCode: 429 }, repetition },
  ]);
  expect(DiagnosticToolResultSchema.parse({ tool: 'logs', data })).toEqual({ tool: 'logs', data });
  for (const record of data) expect(record).not.toHaveProperty('environment');
  expect(JSON.stringify(data)).not.toMatch(/"(?:environment|profileId|accountSubjectId)"/);
});

test('skips blank lines, incomplete JSON, and non-object JSON values', async () => {
  const warn = logRecord();
  const error = logRecord({ level: 'error' });
  const { file } = logFile([
    '',
    localLine(warn),
    '{"schemaVersion":1,',
    'null',
    '42',
    '   ',
    localLine(error),
    '[]',
  ]);
  mockDirectory.list.mockReturnValue([file]);

  await expect(readSummary()).resolves.toEqual([error, warn]);
});

test('rejects unexpected projected keys and closes the file handle', async () => {
  const record = { ...logRecord(), environment: { profileId: 'local' } };
  const projected = projectLog(record);
  const { file, handle } = logFile([JSON.stringify(record)]);
  mockDirectory.list.mockReturnValue([file]);
  jest.spyOn(diagnosticMetadata, 'projectDiagnosticLog').mockImplementationOnce(() => ({
    ...projected,
    unexpectedKey: 'leak',
  }));

  const result = readSummary();

  await expect(result).rejects.toBeInstanceOf(ZodError);
  await expect(result).rejects.toMatchObject({
    issues: expect.arrayContaining([
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['unexpectedKey'] }),
    ]),
  });
  expect(handle.close).toHaveBeenCalledTimes(1);
});

test.each([undefined, { profileId: 'p1', accountSubjectId: 'u1' }])(
  'the log result contract rejects environment set to %j',
  (environment) => {
    const summary = DiagnosticLogsSchema.element.parse(logRecord());
    const result = DiagnosticLogsSchema.element.safeParse({ ...summary, environment });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['environment'] }),
    ]);
  },
);

test('filters lifecycle info, records outside 24 hours, and records for another provider', async () => {
  const matching = logRecord({
    timestamp: '2026-12-01T12:00:00.000Z',
    facts: { providerId: 'provider-a' },
  });
  const noProvider = logRecord();
  const { file } = logFile(
    [
      matching,
      { ...logRecord(), level: 'info', module: 'Startup', message: 'Startup stage' },
      logRecord({ timestamp: '2026-12-01T11:59:59.999Z' }),
      logRecord({ facts: { providerId: 'provider-b' } }),
      noProvider,
    ].map(localLine),
  );
  mockDirectory.list.mockReturnValue([file]);

  await expect(
    readSummary({ entry: 'error', feature: 'chat', capturedAt: now, providerId: 'provider-a' }),
  ).resolves.toEqual([noProvider, matching]);
});

test('reads the two most recently modified files in descending modification and reverse line order', async () => {
  const earlierLine = logRecord({ timestamp: '2026-12-02T11:30:00.000Z' });
  const laterLine = logRecord({ timestamp: '2026-12-02T10:00:00.000Z' });
  const olderFileRecord = logRecord({ timestamp: '2026-12-02T11:59:00.000Z' });
  const newest = logFile([localLine(earlierLine), localLine(laterLine)], 3);
  const next = logFile([localLine(olderFileRecord)], 2, 'app-error.2026-12-02.log.1');
  const oldest = logFile([localLine(logRecord())], 1, 'app-error.2026-12-01.log');
  mockDirectory.list.mockReturnValue([oldest.file, next.file, newest.file]);

  await expect(readSummary()).resolves.toEqual([laterLine, earlierLine, olderFileRecord]);
  expect(oldest.open).not.toHaveBeenCalled();
});

test('reads at most the final 32 KiB of each file and discards the first line of a truncated tail', async () => {
  const discarded = localLine(logRecord({ facts: { statusCode: 400 } }));
  const warn = logRecord();
  const error = logRecord({ level: 'error' });
  const fileWithLongTail = (
    record: DiagnosticLogs[number],
    modificationTime: number,
    name: string,
  ) => {
    const kept = localLine(record);
    const padding = ' '.repeat(32768 - discarded.length - kept.length - 2);
    // The tail starts at valid JSON, so dropping its first line is observable.
    return logFile([` ${discarded}`, kept, padding], modificationTime, name);
  };
  const newest = fileWithLongTail(warn, 2, 'app-error.2026-12-02.log');
  const older = fileWithLongTail(error, 1, 'app-error.2026-12-02.log.1');
  mockDirectory.list.mockReturnValue([newest.file, older.file]);

  await expect(readSummary()).resolves.toEqual([warn, error]);
  for (const { handle } of [newest, older]) {
    expect(handle.readBytesSync.mock.calls).toEqual([[32768]]);
  }
});

test('returns at most 12 records and closes the handle on early return', async () => {
  const records = Array.from({ length: 13 }, (_, durationMs) =>
    logRecord({ facts: { durationMs } }),
  );
  const { file, handle } = logFile(records.map(localLine));
  mockDirectory.list.mockReturnValue([file]);

  await expect(readSummary()).resolves.toEqual(records.slice(1).toReversed());
  expect(handle.close).toHaveBeenCalledTimes(1);
});

test('returns an empty summary when the diagnostic directory does not exist', async () => {
  mockDirectory.exists = false;

  await expect(readSummary()).resolves.toEqual([]);
  expect(mockDirectory.list).not.toHaveBeenCalled();
});

test('rejects an already aborted read', async () => {
  const controller = new AbortController();
  const reason = new Error('Diagnostic read aborted');
  controller.abort(reason);

  await expect(readDiagnosticLogSummary(undefined, controller.signal)).rejects.toBe(reason);
  expect(mockDirectory.list).not.toHaveBeenCalled();
});

test('accepts underscore-prefixed error.schema.issue facts and skips non-metadata lines', async () => {
  const valid = logRecord({
    level: 'error',
    facts: {
      'error.type': 'RuntimeCorruptLaneError',
      'error.schema.issue': '_:invalid_type',
    },
  });
  const nonMetadata = { ...valid, capture: 'raw' };
  const { file } = logFile([localLine(nonMetadata), localLine(valid)]);
  mockDirectory.list.mockReturnValue([file]);

  await expect(readSummary()).resolves.toEqual([valid]);
});

test('keeps the newest records within the 8 KiB tool result byte budget instead of overflowing', async () => {
  const largeFacts = Object.fromEntries(
    [
      'providerId',
      'requestId',
      'sessionId',
      'turnId',
      'assistantMessageId',
      'serverId',
      'toolCallId',
      'taskKind',
      'operation',
    ].map((key) => [key, 'x'.repeat(160)]),
  );
  const records = Array.from({ length: 12 }, (_, durationMs) =>
    logRecord({ level: 'error', facts: { ...largeFacts, durationMs } }),
  );
  const { file } = logFile(records.map(localLine));
  mockDirectory.list.mockReturnValue([file]);

  const result = await readSummary();
  expect(result.length).toBeGreaterThan(0);
  expect(result.length).toBeLessThan(12);
  expect(result[0]?.facts.durationMs).toBe(11);
  expect(new TextEncoder().encode(JSON.stringify(result)).byteLength).toBeLessThanOrEqual(8192);
});
