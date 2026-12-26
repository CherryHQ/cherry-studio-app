import type { DbService } from '@/backend/data/db/DbService';
import { installDiagnosticContextReader } from '@/backend/utils/diagnosticContext';
import { installLogWriter } from '@/shared/core/logger/LoggerService';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import {
  DiagnosticBundleService,
  uploadRecoveryDiagnosticBundle,
} from '../DiagnosticBundleService';
import * as diagnosticRecording from '../diagnosticRecording';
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
let mockScreenshotEntries: { name: string; modificationTime: number }[] = [];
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
  collectDiagnosticStorageSummary: () => ({
    availableDiskSpaceBucket: '2GB-10GB',
    databases: {
      'cherry.db': '1MB-10MB',
      'cherry.db-wal': '<1MB',
      'pi-agent.db': '<1MB',
      'pi-agent.db-wal': 'missing',
    },
    storageFrozen: false,
  }),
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
    modificationTime?: number;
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
      if (this.uri.endsWith('/FeedbackScreenshots')) {
        return mockScreenshotEntries.map((item) => {
          const entry = new Entry(this, item.name);
          entry.modificationTime = item.modificationTime;
          return entry;
        });
      }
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
  mockScreenshotEntries = [];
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

test('flushes buffered logs synchronously before locking range.to and copying screenshots', async () => {
  const order: string[] = [];
  const dispose = installLogWriter(
    Object.assign(() => {}, {
      flush: () => {
        order.push('flush');
      },
    }),
  );
  mockCopy.mockImplementationOnce(async () => {
    order.push('copy');
  });
  try {
    await service().uploadBundle({
      ...input,
      screenshotId: '550e8400-e29b-41d4-a716-446655440000',
    });
    expect(order).toEqual(['flush', 'copy']);
  } finally {
    dispose();
  }
});

test('includes storage, logStorage, networkRouting, and cloud summaries and warns on log loss', async () => {
  const statsSpy = jest
    .spyOn(diagnosticRecording, 'getDiagnosticLogStorageStats')
    .mockReturnValue({ scope: 'runtime', writeFailures: 1, droppedRecords: 2 });
  try {
    const diagnostics = service();
    diagnostics.configureRuntimeSummary(() => ({
      networkRouting: { egressRegion: 'CN', catalogEdition: 'cn' },
      cloud: {
        phase: 'ready',
        accountIssue: null,
        gatewayCooldownActive: false,
        autoPolicyLoaded: true,
      },
    }));
    await diagnostics.uploadBundle(input);
    expect(manifest()).toMatchObject({
      storage: {
        availableDiskSpaceBucket: '2GB-10GB',
        storageFrozen: false,
      },
      logStorage: { scope: 'runtime', writeFailures: 1, droppedRecords: 2 },
      networkRouting: { egressRegion: 'CN', catalogEdition: 'cn' },
      cloud: {
        phase: 'ready',
        accountIssue: null,
        gatewayCooldownActive: false,
        autoPolicyLoaded: true,
      },
      warnings: expect.arrayContaining(['log_records_lost']),
    });
  } finally {
    statsSpy.mockRestore();
  }
});

test('cleans up expired UUID feedback screenshots during initialization while preserving recent and unknown files', async () => {
  const now = Date.now();
  const expiredUuid = '550e8400-e29b-41d4-a716-446655440001.png';
  const freshUuid = '550e8400-e29b-41d4-a716-446655440002.png';
  const unknownFile = 'custom-note.png';
  mockScreenshotEntries = [
    { name: expiredUuid, modificationTime: now - 25 * 60 * 60 * 1000 },
    { name: freshUuid, modificationTime: now - 10 * 60 * 1000 },
    { name: unknownFile, modificationTime: now - 48 * 60 * 60 * 1000 },
  ];
  await service()._doInit();
  expect(mockDeletedPaths).toEqual([`file:///cache/FeedbackScreenshots/${expiredUuid}`]);
});

test('uploadRecoveryDiagnosticBundle stays strictly unattributed-only before profile selection and extracts nested cause codes', async () => {
  mockLogBytes = new TextEncoder().encode(
    [logLine(undefined), logLine('other-profile'), logLine('local')].join(''),
  );
  mockUpload.mockResolvedValueOnce({ status: 'uploaded', reportId: 'recovery-report-1' });
  const wrappedError = Object.assign(
    new Error('ServiceInitError: DbService', {
      cause: Object.assign(new Error('SQLITE_FULL: private path'), { code: 'SQLITE_FULL' }),
    }),
    { name: 'ServiceInitError' },
  );
  const result = await uploadRecoveryDiagnosticBundle({
    reason: 'startup_failed',
    error: wrappedError,
  });
  expect(result).toEqual({ status: 'uploaded', reportId: 'recovery-report-1' });
  expect(mockSnapshot).not.toHaveBeenCalled();
  expect(manifest()).toMatchObject({
    privacy: { capture: 'metadata', containsUnredactedData: false },
    feedback: { file: 'feedback.txt', source: 'app' },
    selection: { includeLogs: true, includeTraces: false },
    incident: expect.objectContaining({
      error: { code: 'SQLITE_FULL', sourceCode: 'SQLITE_FULL' },
    }),
    warnings: ['recovery_mode'],
  });
  // Before profile selection, ONLY unattributed pre-profile boot logs are included (never 'local' or 'other-profile').
  expect(mockStagedLines.join('')).not.toContain('other-profile');
  expect(mockStagedLines.join('')).not.toContain('"profileId":"local"');
  expect(mockStagedLines.join('').trim().split('\n')).toHaveLength(1);
  expect(mockDeletedPaths).toHaveLength(1);
});

test('uploadRecoveryDiagnosticBundle includes confirmed active profile plus unattributed boot logs and omits empty error object', async () => {
  installDiagnosticContextReader(() => ({ profileId: 'enterprise-1' }));
  mockLogBytes = new TextEncoder().encode(
    [logLine(undefined), logLine('enterprise-1'), logLine('local'), logLine('other-profile')].join(
      '',
    ),
  );
  mockUpload.mockResolvedValueOnce({ status: 'uploaded', reportId: 'recovery-report-2' });
  const result = await uploadRecoveryDiagnosticBundle({
    reason: 'render_failed',
  });
  expect(result).toEqual({ status: 'uploaded', reportId: 'recovery-report-2' });
  expect(manifest().incident.error).toBeUndefined();
  const stagedText = mockStagedLines.join('');
  expect(stagedText).toContain('"profileId":"enterprise-1"');
  expect(stagedText).not.toContain('"profileId":"local"');
  expect(stagedText).not.toContain('other-profile');
  expect(stagedText.trim().split('\n')).toHaveLength(2);
});

test('uploadRecoveryDiagnosticBundle excludes malformed or account-bearing cross-profile records', async () => {
  installDiagnosticContextReader(() => ({ profileId: 'enterprise-1' }));
  const malformedOtherProfile = `${JSON.stringify({
    schemaVersion: 1,
    capture: 'metadata',
    timestamp: new Date(Date.now() - 1000).toISOString(),
    level: 'error',
    module: 'HTTP',
    message: 'HTTP request failed.',
    facts: { statusCode: 500 },
    environment: { profileId: 'other-profile', profileKind: 'invalid' },
  })}\n`;
  const accountOnlyOtherUser = `${JSON.stringify({
    schemaVersion: 1,
    capture: 'metadata',
    timestamp: new Date(Date.now() - 1000).toISOString(),
    level: 'error',
    module: 'HTTP',
    message: 'HTTP request failed.',
    facts: { statusCode: 502 },
    environment: { accountSubjectId: 'other-user' },
  })}\n`;
  mockLogBytes = new TextEncoder().encode(
    [logLine(undefined), logLine('enterprise-1'), malformedOtherProfile, accountOnlyOtherUser].join(
      '',
    ),
  );
  mockUpload.mockResolvedValueOnce({ status: 'uploaded', reportId: 'recovery-report-3' });
  const result = await uploadRecoveryDiagnosticBundle({ reason: 'render_failed' });
  expect(result).toEqual({ status: 'uploaded', reportId: 'recovery-report-3' });
  const stagedText = mockStagedLines.join('');
  expect(stagedText).not.toContain('other-profile');
  expect(stagedText).not.toContain('other-user');
  expect(stagedText).not.toContain('500');
  expect(stagedText).not.toContain('502');
  expect(stagedText.trim().split('\n')).toHaveLength(2);
});

test('standard and recovery diagnostic uploads share one process lock and isolate cancellation', async () => {
  let finishStandard!: () => void;
  let standardStarted!: () => void;
  const standardReady = new Promise<void>((resolve) => {
    standardStarted = resolve;
  });
  mockUpload.mockImplementationOnce(() => {
    standardStarted();
    return new Promise((resolve) => {
      finishStandard = () => resolve({ status: 'uploaded', reportId: 'standard-1' });
    });
  });

  const diagnostics = service();
  const standardRun = diagnostics.uploadBundle(input);
  await standardReady;

  const recoveryAbort = new AbortController();
  await expect(
    uploadRecoveryDiagnosticBundle({ reason: 'render_failed', signal: recoveryAbort.signal }),
  ).resolves.toEqual({ status: 'busy' });
  recoveryAbort.abort();
  expect(mockNative.cancelOperations).not.toHaveBeenCalled();

  finishStandard();
  await expect(standardRun).resolves.toEqual({ status: 'uploaded', reportId: 'standard-1' });

  // Conversely, while a recovery upload owns the lock, standard upload returns busy and stopping
  // a DiagnosticBundleService does not cancel the recovery upload's native transfer.
  let finishRecovery!: () => void;
  let recoveryStarted!: () => void;
  const recoveryReady = new Promise<void>((resolve) => {
    recoveryStarted = resolve;
  });
  mockUpload.mockImplementationOnce(() => {
    recoveryStarted();
    return new Promise((resolve) => {
      finishRecovery = () => resolve({ status: 'uploaded', reportId: 'recovery-1' });
    });
  });

  const recoveryRun = uploadRecoveryDiagnosticBundle({ reason: 'startup_failed' });
  await recoveryReady;

  const otherService = service();
  await expect(otherService.uploadBundle(input)).resolves.toEqual({ status: 'busy' });
  await otherService._doStop();
  expect(mockNative.cancelOperations).not.toHaveBeenCalled();

  finishRecovery();
  await expect(recoveryRun).resolves.toEqual({ status: 'uploaded', reportId: 'recovery-1' });
});
