import { validateDiagnosticLoggingFiles } from '../checks/registries/diagnosticLogging';

describe('diagnostic logging and reporting registry checks', () => {
  const singleMessage = new Set(['Startup stage']);

  it('rejects dead ACTIVE_LOG_MESSAGES entries not emitted in production code', () => {
    expect(() =>
      validateDiagnosticLoggingFiles(
        [{ relPath: 'src/app.ts', code: "logger.warn('Other message');" }],
        singleMessage,
      ),
    ).toThrow(/ACTIVE_LOG_MESSAGES/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [{ relPath: 'src/app.ts', code: "// Startup stage\nlogger.warn('Other message');" }],
        singleMessage,
      ),
    ).toThrow(/ACTIVE_LOG_MESSAGES/);
  });

  it('rejects syntax errors when parsing inspected files', () => {
    expect(() =>
      validateDiagnosticLoggingFiles(
        [{ relPath: 'src/broken.ts', code: "logger.warn('Startup stage', {" }],
        singleMessage,
      ),
    ).toThrow(/Failed to parse src\/broken\.ts/);
  });

  it('rejects string error masking in logger.warn and logger.error', () => {
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { error: err.message });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/Pass an Error object/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.error('Failed', { error: String(err) });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/Pass an Error object/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { error: (err?.message as string) });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/Pass an Error object/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { error: err?.message ?? 'unknown' });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/Pass an Error object/);
  });

  it('rejects literal field type collisions against the diagnostic log schema', () => {
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { slot: 'a' });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/number field "slot" got string literal/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { operation: 42 });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/string field "operation" got number literal/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { slot: `a` });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/number field "slot" got template string/);
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/app.ts',
            code: "logger.info('Startup stage'); logger.warn('Failed', { status: true });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/number field "status" got boolean literal/);
  });

  it('restricts reportAppFailure call sites to calibrated Sentry safety-net owners', () => {
    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/frontend/features/chat/someFeature.ts',
            code: "logger.info('Startup stage'); reportAppFailure(err, { module: 'Chat', operation: 'chat.send' });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/calibrated Sentry safety-net owners/);

    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/frontend/features/chat/someFeature.ts',
            code: "import { reportAppFailure as report } from '@/shared/core/logger/appFailureReporting'; logger.info('Startup stage'); report(err, { module: 'Chat', operation: 'chat.send' });",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/calibrated Sentry safety-net owners/);

    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/frontend/features/chat/someFeature.ts',
            code: "export { reportAppFailure } from '@/shared/core/logger/appFailureReporting'; logger.info('Startup stage');",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/calibrated Sentry safety-net owners/);

    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/frontend/features/chat/someFeature.ts',
            code: "export * from '@/shared/core/logger/appFailureReporting'; logger.info('Startup stage');",
          },
        ],
        singleMessage,
      ),
    ).toThrow(/calibrated Sentry safety-net owners/);

    expect(() =>
      validateDiagnosticLoggingFiles(
        [
          {
            relPath: 'src/backend/data/db/DbService.ts',
            code: "logger.info('Startup stage'); reportAppFailure(err, { module: 'DbService', operation: 'db.connection.poisoned' });",
          },
        ],
        singleMessage,
      ),
    ).not.toThrow();
  });
});
