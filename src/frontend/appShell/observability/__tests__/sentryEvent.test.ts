import type { Event } from '@sentry/react-native';

import {
  isExpectedSentryError,
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
} from '../sentryEvent';

describe('Sentry event privacy', () => {
  test('retains symbolication fields while excluding content from every free-form field', () => {
    const privateContent = 'PRIVATE_CHAT_BODY_AND_PROVIDER_SECRET';
    const event: Event = {
      event_id: '0'.repeat(32),
      release: 'app@1.0.0',
      message: privateContent,
      user: { id: privateContent, email: `${privateContent}@example.com` },
      request: { url: `https://example.com/${privateContent}`, data: privateContent },
      contexts: { custom: { responseBody: privateContent } },
      extra: { cause: { prompt: privateContent }, componentStack: privateContent },
      breadcrumbs: [{ message: privateContent }],
      fingerprint: [privateContent],
      tags: { module: 'JobRuntime', operation: 'job.recover', sessionId: privateContent },
      exception: {
        values: [
          {
            type: 'TypeError',
            value: privateContent,
            mechanism: { type: 'onerror', handled: false, data: { response: privateContent } },
            stacktrace: {
              frames: [
                {
                  filename: `file:///private/${privateContent}/index.android.bundle?token=${privateContent}`,
                  abs_path: privateContent,
                  function: 'saveMessage',
                  lineno: 10,
                  colno: 20,
                  vars: { messages: privateContent },
                  context_line: privateContent,
                  pre_context: [privateContent],
                  post_context: [privateContent],
                },
              ],
            },
          },
        ],
      },
      debug_meta: {
        images: [
          {
            type: 'sourcemap',
            debug_id: 'debug-id',
            code_file: `file:///private/${privateContent}/index.android.bundle`,
          },
        ],
      },
    };

    const sanitized = sanitizeSentryEvent(event);
    expect(JSON.stringify(sanitized)).not.toContain(privateContent);
    expect(sanitized?.exception?.values?.[0]?.stacktrace?.frames?.[0]).toEqual(
      expect.objectContaining({
        filename: 'app:///index.android.bundle',
        function: 'saveMessage',
        lineno: 10,
        colno: 20,
      }),
    );
    expect(sanitized?.debug_meta?.images?.[0]?.debug_id).toBe('debug-id');
    expect(sanitized?.tags).toEqual({
      'event.origin': 'javascript',
      module: 'JobRuntime',
      operation: 'job.recover',
    });
    expect(event.exception?.values?.[0]?.value).toBe(privateContent);
  });

  test('does not turn plain messages, cancellations, or dynamic operation text into reports', () => {
    expect(sanitizeSentryEvent({ message: 'a response body' })).toBeNull();
    expect(
      sanitizeSentryEvent({ exception: { values: [{ type: 'AbortError', value: 'canceled' }] } }),
    ).toBeNull();
    const event = sanitizeSentryEvent({
      exception: { values: [{ type: 'Error: secret', value: 'response body' }] },
      tags: { operation: 'request https://private.example.com', module: 'user@example.com' },
    });
    expect(event?.tags).toEqual({ 'event.origin': 'javascript' });
    expect(event?.exception?.values?.[0]?.type).toBe('Error');
    expect(
      isExpectedSentryError(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })),
    ).toBe(true);
    expect(isExpectedSentryError(new Error('database unavailable'))).toBe(false);
  });

  test('keeps only bounded, predefined breadcrumbs, rebuilding their contents', () => {
    const event = sanitizeSentryEvent({
      exception: { values: [{ type: 'Error' }] },
      breadcrumbs: [
        ...Array.from({ length: 25 }, (_, timestamp) => ({
          category: 'app.diagnostic',
          message: 'startup.router',
          timestamp,
          data: { token: 'private' },
          unknown: 'private',
        })),
        { category: 'navigation', message: '/chat/private' },
        { category: 'app.diagnostic', message: 'route.private' },
      ],
    });
    expect(event?.breadcrumbs).toHaveLength(20);
    expect(
      sanitizeSentryBreadcrumb({ category: 'app.diagnostic', message: 'route.settings' }),
    ).toBeNull();
    expect(
      sanitizeSentryBreadcrumb({ category: 'app.diagnostic', message: 'lifecycle.background' }),
    ).toBeNull();
    expect(event?.breadcrumbs?.[0]?.timestamp).toBe(5);
    expect(JSON.stringify(event)).not.toContain('private');
    expect(
      sanitizeSentryBreadcrumb({
        category: 'app.diagnostic',
        message: 'startup.ready',
        data: { url: 'private' },
      }),
    ).toEqual({
      category: 'app.diagnostic',
      message: 'startup.ready',
      level: 'info',
      timestamp: undefined,
    });
  });

  test('classifies framework failures and closed error codes without uploading free-form messages', () => {
    const event = {
      exception: {
        values: [{ type: 'Error', value: 'Element type is invalid: private component details' }],
      },
    };
    const sanitized = sanitizeSentryEvent(
      event,
      Object.assign(new Error('private'), { code: 'NOT_FOUND' }),
    );
    expect(sanitized?.tags).toMatchObject({
      'error.kind': 'invalid_element',
      'error.code': 'NOT_FOUND',
    });
    expect(JSON.stringify(sanitized)).not.toContain('private');
    expect(
      sanitizeSentryEvent(event, Object.assign(new Error(), { code: 'PRIVATE_SECRET' }))?.tags,
    ).not.toHaveProperty('error.code');
  });

  test('excludes ordinary network, HTTP, and handled business errors while keeping fatal bugs', () => {
    const expectedErrors = [
      Object.assign(new Error('timeout'), { name: 'HttpError', kind: 'timeout' }),
      Object.assign(new Error('offline'), { name: 'HttpError', kind: 'network' }),
      Object.assign(new Error('503'), { name: 'HttpError', kind: 'http', status: 503 }),
      Object.assign(new Error('axios'), { name: 'AxiosError', code: 'ERR_NETWORK' }),
      new TypeError('Network request failed'),
      Object.assign(new Error('bad credentials'), { name: 'AccountError' }),
      Object.assign(new Error('portal'), { name: 'AccountsPortalError' }),
      Object.assign(new Error('gateway'), { name: 'CloudGatewayRequestError' }),
      Object.assign(new Error('quota'), { name: 'PluginError' }),
      Object.assign(new Error('unreachable'), { name: 'DesktopUnreachableError' }),
      Object.assign(new Error('oauth'), { name: 'ProviderAccountError' }),
    ];
    for (const error of expectedErrors) {
      expect(isExpectedSentryError(error)).toBe(true);
    }

    // Internal HTTP bugs and real JS/SQLite runtime crashes stay reportable.
    expect(
      isExpectedSentryError(
        Object.assign(new Error('internal bug'), { name: 'HttpError', kind: 'internal' }),
      ),
    ).toBe(false);
    expect(isExpectedSentryError(new TypeError('Cannot read property x of undefined'))).toBe(false);
    expect(
      isExpectedSentryError(Object.assign(new Error('disk full'), { code: 'SQLITE_FULL' })),
    ).toBe(false);
  });

  test('retains Hermes anonymous and private-method stack symbols and unwraps cause SQLite codes', () => {
    const event: Event = {
      exception: {
        values: [
          {
            type: 'AggregateError',
            value: 'private',
            stacktrace: {
              frames: [
                { filename: 'app:///index.android.bundle', function: '?anon_0_#runTx', lineno: 1 },
              ],
            },
          },
        ],
      },
    };
    const sqliteErr = Object.assign(new Error('private SQLite error'), { code: 'SQLITE_IOERR' });
    const sanitized = sanitizeSentryEvent(event, new AggregateError([sqliteErr], 'poisoned'));
    expect(sanitized?.exception?.values?.[0]?.stacktrace?.frames?.[0]?.function).toBe(
      '?anon_0_#runTx',
    );
    expect(sanitized?.tags?.['error.code']).toBe('SQLITE_IOERR');
  });
});

describe('Sentry OTA attribution', () => {
  const updateId = 'ab671690-420a-4f74-b664-a9619263183b';

  function bundleError(filename: string): Event {
    return {
      release: 'com.cherryai.app@0.2.0+42',
      dist: '42',
      exception: {
        values: [
          {
            type: 'Error',
            value: 'PRIVATE_CHAT_CONTENT',
            stacktrace: { frames: [{ filename, lineno: 1, colno: 12345 }] },
          },
        ],
      },
    };
  }

  test('keeps the OTA group fields and tags while preserving the native release', () => {
    const event = bundleError('app:///index.android.bundle');
    event.contexts = {
      ota_updates: {
        is_enabled: true,
        is_embedded_launch: false,
        is_emergency_launch: false,
        update_id: updateId,
        channel: 'production-apk',
        runtime_version: 'b0d6a7c1e2',
        emergency_launch_reason: 'PRIVATE_/data/user/0/path',
        created_at: '2026-10-14T00:00:00.000Z',
      },
    };
    const sanitized = sanitizeSentryEvent(event);
    expect(sanitized?.contexts?.ota_updates).toEqual({
      is_enabled: true,
      is_embedded_launch: false,
      is_emergency_launch: false,
      update_id: updateId,
      channel: 'production-apk',
      runtime_version: 'b0d6a7c1e2',
    });
    expect(sanitized?.tags).toMatchObject({
      'ota.update_id': updateId,
      'ota.channel': 'production-apk',
      'ota.embedded': 'false',
    });
    expect(sanitized).toMatchObject({ release: event.release, dist: event.dist });
    expect(JSON.stringify(sanitized)).not.toContain('PRIVATE_');
  });

  test('omits OTA tags with unexpected values', () => {
    const event = bundleError('app:///main.jsbundle');
    event.contexts = { ota_updates: { update_id: 'PRIVATE id', channel: 'PRIVATE channel' } };
    expect(sanitizeSentryEvent(event)?.tags).not.toHaveProperty('ota.update_id');
    expect(sanitizeSentryEvent(event)?.tags).not.toHaveProperty('ota.channel');
  });

  test.each(['app:///index.android.bundle', 'app:///main.jsbundle'])(
    'keeps source-map images and the matching frame filename: %s',
    (filename) => {
      const event = bundleError(filename);
      const nativeImage = {
        type: 'macho' as const,
        debug_id: '1a4cb2bb-ae99-4af1-ac49-4af95c4b62ae',
        image_addr: '0x100000000',
        image_size: 4096,
      };
      const sourceMap = { type: 'sourcemap' as const, debug_id: updateId, code_file: filename };
      event.debug_meta = { images: [nativeImage, sourceMap] };
      const sanitized = sanitizeSentryEvent(event);
      expect(sanitized?.debug_meta?.images).toEqual([nativeImage, sourceMap]);
      expect(sanitized?.exception?.values?.[0]?.stacktrace?.frames?.[0]).toMatchObject({
        filename,
        lineno: 1,
        colno: 12345,
      });
    },
  );
});
