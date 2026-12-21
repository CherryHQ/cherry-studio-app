import type { DbService } from '@/backend/data/db/DbService';
import { installDiagnosticContextReader } from '@/backend/utils/diagnosticContext';
import { installLogWriter } from '@/shared/core/logger/LoggerService';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import { DiagnosticBundleService } from '../DiagnosticBundleService';
import { profileSwitches } from './_profileSwitches';

const mockWriteZip = jest.fn(
  async (
    _destination: unknown,
    _entries: { name: string; content: string }[],
    _sources: { archiveName: string; path: string }[],
  ) => {},
);
const mockUpload = jest.fn();
const mockCleanup = jest.fn(async () => {});
let mockUploadAvailable = true;
const mockDeletedPaths: string[] = [];
const mockCopy = jest.fn();
let mockScreenshotSize = 123;
let mockLogBytes = new Uint8Array();
const mockStagedLines: string[] = [];
const mockNative = {
  cancelOperations: jest.fn(),
  identifyFile: (uri: string) => ({ fileKey: uri, size: mockLogBytes.length, modifiedAt: 1 }),
};

jest.mock('../../../../../modules/diagnostics', () => ({ getNativeDiagnostics: () => mockNative }));
jest.mock('../writeBundleZip', () => ({
  writeBundleZip: (...args: Parameters<typeof mockWriteZip>) => mockWriteZip(...args),
}));
jest.mock('../CherryDiagnosticUploadClient', () => ({
  CherryDiagnosticUploadClient: class {
    get isAvailable() {
      return mockUploadAvailable;
    }
    upload = mockUpload;
  },
}));
jest.mock('@/backend/data/services/diagnosticPluginState', () => ({
  readDiagnosticPluginState: () => ({
    truncated: false,
    connections: [
      {
        serverId: 'server-1',
        origin: 'builtin',
        pluginId: 'github',
        enabled: true,
        authMethod: 'personal_token',
        disabledToolCount: 2,
        accountLabel: 'private account',
        token: 'private token',
      },
    ],
  }),
}));
jest.mock('../systemInfo', () => ({
  collectDiagnosticSystemInfo: () => ({ operatingSystem: { platform: 'ios' } }),
}));
jest.mock('@/backend/utils/diagnosticTemporaryFiles', () => ({
  ...jest.requireActual<typeof import('@/backend/utils/diagnosticTemporaryFiles')>(
    '@/backend/utils/diagnosticTemporaryFiles',
  ),
  cleanupDiagnosticTemporaryDirectories: () => mockCleanup(),
}));
jest.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | Entry)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get name() {
      return this.uri.split('/').at(-1)!;
    }
    exists = true;
    get size() {
      return this.uri.endsWith('.png') ? mockScreenshotSize : 99;
    }
    copy = mockCopy;
    create() {}
    list() {
      if (this.uri.endsWith('/logs-v1') && mockLogBytes.length)
        return [new Entry(this, 'app-error.2026-12-02.log')];
      return [];
    }
    open() {
      let offset = 0;
      return {
        readBytesSync(size: number) {
          const bytes = mockLogBytes.subarray(offset, offset + size);
          offset += bytes.length;
          return bytes;
        },
        writeBytesSync(bytes: Uint8Array) {
          mockStagedLines.push(new TextDecoder().decode(bytes));
        },
        close() {},
      };
    }
    delete() {
      mockDeletedPaths.push(this.uri);
      this.exists = false;
    }
  }
  return {
    Directory: Entry,
    File: Entry,
    FileMode: { ReadOnly: 'r' },
    Paths: { cache: 'file:///cache', document: 'file:///documents' },
  };
});

const snapshot = {
  directoryUri: 'file:///snapshot',
  files: [],
  dispose: jest.fn(),
  metadata: {
    capture: 'metadata' as const,
    retention: { maxAgeMs: 604800000, maxBytes: 20971520, maxFiles: 512 },
    diagnostics: { droppedRecords: 0, writeFailures: 0 },
  },
};
const mockSnapshot = jest.fn(async () => snapshot);

const input = { description: 'The app stopped responding.' };
beforeEach(() => {
  installDiagnosticContextReader(() => ({}));
  jest.clearAllMocks();
  mockUploadAvailable = true;
  mockCleanup.mockReset().mockResolvedValue(undefined);
  mockCopy.mockReset();
  mockScreenshotSize = 123;
  mockWriteZip.mockReset();
  mockSnapshot.mockResolvedValue(snapshot);
  snapshot.dispose.mockImplementation(() => {});
  snapshot.metadata.diagnostics = { droppedRecords: 0, writeFailures: 0 };
  mockDeletedPaths.length = 0;
  mockLogBytes = new Uint8Array();
  mockStagedLines.length = 0;
  mockUpload.mockResolvedValue({ status: 'submission_unknown' });
});

afterEach(() => {
  setActiveProfile(LOCAL_PROFILE);
});

function service() {
  return new DiagnosticBundleService({} as DbService, { createDiagnosticSnapshot: mockSnapshot });
}

function manifest(call = 0) {
  return JSON.parse(mockWriteZip.mock.calls[call][1][0].content);
}

function logLine(profileId?: string) {
  return (
    JSON.stringify({
      schemaVersion: 1,
      capture: 'metadata',
      timestamp: new Date(Date.now() - 1000).toISOString(),
      level: 'error',
      module: 'HTTP',
      message: 'HTTP request failed.',
      facts: { statusCode: 401 },
      environment: profileId ? { profileId, accountSubjectId: 'captured-account' } : undefined,
    }) + '\n'
  );
}

test.each(profileSwitches)(
  'budgets and stages only the selected logs after switching from $previous.id to $active.id',
  async ({ previous, active }) => {
    setActiveProfile(active);
    installDiagnosticContextReader(() => ({ accountSubjectId: 'submitter' }));
    const kept = logLine(active.id);
    mockLogBytes = new TextEncoder().encode(logLine(previous.id) + kept + logLine());
    mockSnapshot.mockImplementationOnce(async () => {
      setActiveProfile(previous);
      return snapshot;
    });

    await service().uploadBundle(input);

    expect(mockStagedLines).toEqual([kept]);
    expect(mockWriteZip.mock.calls[0][2]).toMatchObject([
      { archiveName: 'logs/app-error.2026-12-02.log' },
    ]);
    expect(manifest().sources.logs).toEqual({
      included: {
        bytes: new TextEncoder().encode(kept).length,
        fileCount: 1,
        malformedLineCount: 0,
      },
      omitted: { bytes: 0, fileCount: 0, malformedLineCount: 0 },
    });
    expect(manifest().warnings).toEqual([]);
  },
);

test('excludes an unattributed log file from the budget without a malformed warning', async () => {
  installDiagnosticContextReader(() => ({ profileId: 'local' }));
  mockLogBytes = new TextEncoder().encode(logLine());
  await service().uploadBundle(input);
  const empty = { bytes: 0, fileCount: 0, malformedLineCount: 0 };
  expect(manifest().sources.logs).toEqual({ included: empty, omitted: empty });
  expect(manifest().warnings).toEqual([]);
  expect(mockWriteZip.mock.calls[0][2]).toEqual([]);
});

test('counts only damaged lines when a file also contains unattributed metadata', async () => {
  mockLogBytes = new TextEncoder().encode(logLine('local') + logLine() + '{invalid');
  await service().uploadBundle(input);
  expect(manifest().sources.logs.included.malformedLineCount).toBe(1);
  expect(manifest().warnings).toEqual(['malformed_lines']);
});

test('startup cleanup failure does not prevent feedback submission', async () => {
  mockCleanup.mockRejectedValueOnce(new Error('temporary files unavailable'));
  const diagnostics = service();
  await expect(diagnostics._doInit()).resolves.toBeUndefined();
  await expect(diagnostics.uploadBundle(input)).resolves.toEqual({ status: 'submission_unknown' });
  expect(mockCleanup).toHaveBeenCalledTimes(1);
  expect(mockUpload).toHaveBeenCalledTimes(1);
});

test('captures the submitting account before asynchronous collection can observe an account change', async () => {
  let subject = 'submitter';
  installDiagnosticContextReader(() => ({ accountSubjectId: subject }));
  mockSnapshot.mockImplementationOnce(async () => {
    subject = 'next-account';
    return snapshot;
  });
  await service().uploadBundle(input);
  expect(manifest().submissionContext).toEqual({
    capturedAt: manifest().range.to,
    accountSubjectId: 'submitter',
  });
});

test('flushes pending log summaries before taking a trace snapshot', async () => {
  const flush = jest.fn();
  const dispose = installLogWriter(Object.assign(jest.fn(), { flush }));
  mockSnapshot.mockImplementationOnce(async () => {
    expect(flush).toHaveBeenCalledTimes(1);
    return snapshot;
  });
  try {
    await service().uploadBundle(input);
  } finally {
    dispose();
  }
  expect(mockSnapshot).toHaveBeenCalledTimes(1);
});

test('uploads feedback with the last 24 hours of logs, traces and metadata', async () => {
  await service().uploadBundle(input);
  const entries = mockWriteZip.mock.calls[0][1];
  expect(entries.map((entry) => entry.name)).toEqual(['diagnostics.json', 'feedback.txt']);
  expect(entries[1].content).toBe(input.description);
  const { range, ...rest } = manifest();
  expect(Date.parse(range.to) - Date.parse(range.from)).toBe(86400000);
  expect(rest).toMatchObject({
    schemaVersion: 2,
    feedback: { file: 'feedback.txt', source: 'user' },
    privacy: {
      containsUnredactedData: true,
      publiclyShareable: false,
      uploadedAutomatically: true,
    },
    selection: {
      includeLogs: true,
      includeTraces: true,
      includeChatRecords: false,
      includeSystemInformation: true,
      persistedTracesOnly: true,
    },
    system: { operatingSystem: { platform: 'ios' } },
    plugins: {
      connections: [
        {
          serverId: 'server-1',
          pluginId: 'github',
          enabled: true,
          authMethod: 'personal_token',
          disabledToolCount: 2,
        },
      ],
    },
    crashDumps: { files: [], mode: 'inventory_only', totalBytes: 0 },
    scan: { status: 'skipped' },
  });
  expect(entries[0].content).not.toContain('private');
  expect(mockDeletedPaths).toHaveLength(1);
  expect(mockDeletedPaths[0]).toMatch(/^file:\/\/\/cache/);
});

test('keeps the selected incident in the archive and sends form choices through the existing upload API', async () => {
  const context = {
    feature: 'chat',
    entry: 'error',
    executionSource: 'desktop',
    capturedAt: '2026-10-27T12:00:00Z',
    sessionId: 'session-1',
    messageId: 'message-2',
    error: { code: 'EXECUTION_FAILED', reason: 'network' },
  } as const;
  await service().uploadBundle({
    description: 'Reply stopped',
    feedback: { feature: 'chat', problem: 'error' },
    context,
  });
  expect(manifest().incident).toEqual({ source: 'app', ...context });
  expect(manifest().feedback).toEqual({
    file: 'feedback.txt',
    source: 'user',
    feature: 'chat',
    problem: 'error',
  });
  expect(mockUpload.mock.calls[0][0].description).toBe(
    'Feature: chat\r\nProblem: error\r\n\r\nReply stopped',
  );
  expect(mockWriteZip.mock.calls[0][1][1].content).toBe(mockUpload.mock.calls[0][0].description);
});

test.each([
  [
    { status: 'uploaded', reportId: 'report-1' },
    { status: 'uploaded', reportId: 'report-1' },
  ],
  [
    { status: 'rejected', reason: 'service_unavailable' },
    { status: 'submission_failed', reason: 'service_unavailable' },
  ],
  [{ status: 'submission_unknown' }, { status: 'submission_unknown' }],
])('removes the temporary archive after upload result %j', async (response, expected) => {
  mockUpload.mockImplementationOnce(async () => {
    expect(mockDeletedPaths).toEqual([]);
    return response;
  });
  await expect(service().uploadBundle({ description: ' first\nsecond ' })).resolves.toEqual(
    expected,
  );
  const submitted = mockUpload.mock.calls[0][0];
  expect(submitted.description).toBe('first\r\nsecond');
  expect(mockWriteZip.mock.calls[0][1][1]).toEqual({
    name: 'feedback.txt',
    content: submitted.description,
  });
  expect(mockDeletedPaths).toEqual([
    submitted.filePath.slice(0, submitted.filePath.lastIndexOf('/')),
  ]);
});

test('removes the ZIP when upload throws, and a new submission creates a fresh archive', async () => {
  const diagnostics = service();
  mockUpload.mockRejectedValueOnce(new Error('connection lost'));
  await expect(diagnostics.uploadBundle(input)).rejects.toThrow('connection lost');
  expect(mockDeletedPaths).toHaveLength(1);
  mockUpload.mockResolvedValueOnce({ status: 'uploaded', reportId: 'report-2' });
  await expect(diagnostics.uploadBundle(input)).resolves.toMatchObject({ status: 'uploaded' });
  expect(mockWriteZip).toHaveBeenCalledTimes(2);
  expect(mockDeletedPaths).toHaveLength(2);
});

test('does not collect diagnostics or build a ZIP when the cloud adapter is unavailable', async () => {
  mockUploadAvailable = false;
  await expect(service().uploadBundle(input)).resolves.toEqual({
    status: 'submission_failed',
    reason: 'not_configured',
  });
  expect(mockSnapshot).not.toHaveBeenCalled();
  expect(mockWriteZip).not.toHaveBeenCalled();
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockDeletedPaths).toEqual([]);
});

test('stopping the service aborts an upload and removes its temporary ZIP', async () => {
  let started!: () => void;
  const uploading = new Promise<void>((resolve) => {
    started = resolve;
  });
  mockUpload.mockImplementationOnce(
    ({ signal }: { signal: AbortSignal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        started();
      }),
  );
  const diagnostics = service();
  const result = diagnostics.uploadBundle(input);
  const rejected = expect(result).rejects.toBeDefined();
  await uploading;
  expect(mockDeletedPaths).toEqual([]);
  await diagnostics._doStop();
  await rejected;
  expect(mockDeletedPaths).toHaveLength(1);
});

test('submissions are mutually exclusive while an upload is pending', async () => {
  let finish!: () => void;
  let opened!: () => void;
  const uploadStarted = new Promise<void>((resolve) => {
    opened = resolve;
  });
  mockUpload.mockImplementationOnce(() => {
    opened();
    return new Promise((resolve) => {
      finish = () => resolve({ status: 'submission_unknown' });
    });
  });
  const diagnostics = service();
  const uploading = diagnostics.uploadBundle(input);
  await uploadStarted;
  await expect(diagnostics.uploadBundle({ description: 'problem' })).resolves.toEqual({
    status: 'busy',
  });
  finish();
  await uploading;
  expect(mockUpload).toHaveBeenCalledTimes(1);
});

test('submission releases stable snapshots and reports collection loss', async () => {
  snapshot.metadata.diagnostics.droppedRecords = 3;
  await service().uploadBundle(input);
  expect(snapshot.dispose).toHaveBeenCalledTimes(1);
  expect(manifest()).toMatchObject({
    trace: { capture: 'metadata', diagnostics: { droppedRecords: 3 } },
    warnings: ['trace_records_lost'],
  });
});

test('snapshot creation failure still produces a system bundle with an explicit warning', async () => {
  mockSnapshot.mockRejectedValueOnce(new Error('unreadable private path'));
  await expect(service().uploadBundle(input)).resolves.toEqual({ status: 'submission_unknown' });
  expect(manifest().warnings).toEqual(['trace_snapshot_failed']);
  expect(mockWriteZip.mock.calls[0][1][0].content).not.toContain('private');
});

test('releases snapshots on archive failure and cleanup failures do not replace successful work', async () => {
  mockWriteZip.mockRejectedValueOnce(new Error('disk full'));
  await expect(service().uploadBundle(input)).rejects.toMatchObject({
    code: 'BUNDLE_BUILD_FAILED',
  });
  expect(snapshot.dispose).toHaveBeenCalledTimes(1);
  expect(mockDeletedPaths).toHaveLength(1);
  expect(mockUpload).not.toHaveBeenCalled();
  snapshot.dispose.mockImplementationOnce(() => {
    throw new Error('cleanup failed');
  });
  await expect(service().uploadBundle(input)).resolves.toEqual({ status: 'submission_unknown' });
});

test('stages only the selected screenshot and declares it in the archive', async () => {
  const screenshotId = '550e8400-e29b-41d4-a716-446655440000';
  await service().uploadBundle({ ...input, screenshotId });
  expect(mockCopy).toHaveBeenCalledTimes(1);
  const [, entries, sources] = mockWriteZip.mock.calls[0];
  expect(JSON.parse(entries[0].content).screenshot).toEqual({
    file: 'screenshot.png',
    source: 'user',
    bytes: 123,
  });
  expect(sources).toEqual([
    { archiveName: 'screenshot.png', path: expect.stringMatching(/\/screenshot\.png$/) },
  ]);
  expect(mockDeletedPaths.every((path) => !path.includes('FeedbackScreenshots'))).toBe(true);
});

test('waits for screenshot staging and rejects a failed copy before collection or upload', async () => {
  let rejectCopy!: (error: Error) => void;
  mockCopy.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      rejectCopy = reject;
    }),
  );
  const operation = service().uploadBundle({
    ...input,
    screenshotId: '550e8400-e29b-41d4-a716-446655440000',
  });
  const result = expect(operation).rejects.toMatchObject({ code: 'BUNDLE_BUILD_FAILED' });
  await Promise.resolve();
  expect(mockSnapshot).not.toHaveBeenCalled();
  expect(mockWriteZip).not.toHaveBeenCalled();
  expect(mockUpload).not.toHaveBeenCalled();
  rejectCopy(new Error('copy failed'));
  await result;
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockDeletedPaths).toHaveLength(1);
});

test.each([0, 8 * 1024 * 1024 + 1])(
  'rejects an empty or oversized screenshot (%i bytes) before upload',
  async (size) => {
    mockScreenshotSize = size;
    await expect(
      service().uploadBundle({ ...input, screenshotId: '550e8400-e29b-41d4-a716-446655440000' }),
    ).rejects.toMatchObject({ code: 'BUNDLE_BUILD_FAILED' });
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockWriteZip).not.toHaveBeenCalled();
    expect(mockDeletedPaths).toHaveLength(1);
  },
);
