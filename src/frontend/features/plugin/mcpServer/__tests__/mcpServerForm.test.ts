import {
  McpAuthorizationError,
  McpLegacyFallbackError,
  McpRedirectError,
} from '@/shared/contracts/mcp';
import { DataApiError, DataApiErrorFactory, ErrorCode } from '@/shared/data/api/errors';

import {
  describeMcpError,
  extractMcpErrorDetail,
  getMcpServerSaveErrorKey,
  hasMcpUnsavedChanges,
  resolveMcpServerName,
} from '../mcpServerForm';

const info = { name: 'remote-name', title: 'Remote title', version: '1' };

describe('MCP local connection names', () => {
  test('preserves a local alias even when the server advertises another name', () => {
    expect(resolveMcpServerName(' Work ', info, 'example.com')).toBe('Work');
  });

  test('uses discovery metadata only when no local alias was supplied', () => {
    expect(resolveMcpServerName(' ', info, 'example.com')).toBe('Remote title');
    expect(resolveMcpServerName('', { ...info, title: ' ' }, 'example.com')).toBe('remote-name');
    expect(resolveMcpServerName('', { name: ' ', version: '1' }, 'example.com')).toBe(
      'example.com',
    );
  });
});

describe('MCP save conflict guidance', () => {
  test('distinguishes a duplicate local name from a stale connection edit', () => {
    expect(
      getMcpServerSaveErrorKey(
        new DataApiError(ErrorCode.CONFLICT, 'private diagnostic', {
          resource: 'McpServer',
          field: 'name',
        }),
      ),
    ).toBe('settings.mcp.toast.nameConflict');
    expect(getMcpServerSaveErrorKey(DataApiErrorFactory.conflict('The connection changed'))).toBe(
      'settings.mcp.toast.saveConflict',
    );
  });

  test('does not infer a name conflict from diagnostic text or another resource', () => {
    expect(getMcpServerSaveErrorKey(new Error('MCP server name already exists'))).toBe(
      'settings.mcp.toast.saveFailed',
    );
    expect(
      getMcpServerSaveErrorKey(
        new DataApiError(ErrorCode.CONFLICT, 'private diagnostic', {
          resource: 'Other',
          field: 'name',
        }),
      ),
    ).toBe('settings.mcp.toast.saveConflict');
  });
});

describe('MCP unsaved changes detection', () => {
  const emptyForm = {
    authorization: 'headers' as const,
    clientId: '',
    endpointUrl: '',
    headers: '',
    name: '',
  };

  test('does not block leaving a blank new-server form, but flags typed inputs', () => {
    expect(hasMcpUnsavedChanges(emptyForm, emptyForm, true)).toBe(false);
    expect(hasMcpUnsavedChanges({ ...emptyForm, endpointUrl: '   ' }, emptyForm, true)).toBe(false);
    expect(
      hasMcpUnsavedChanges(
        { ...emptyForm, endpointUrl: 'https://mcp.example.com' },
        emptyForm,
        true,
      ),
    ).toBe(true);
    expect(
      hasMcpUnsavedChanges({ ...emptyForm, headers: 'Authorization=Bearer x' }, emptyForm, true),
    ).toBe(true);
  });

  test('flags any field modification when editing an existing server', () => {
    const saved = {
      authorization: 'headers' as const,
      clientId: '',
      endpointUrl: 'https://mcp.example.com',
      headers: 'X-Key=1',
      name: 'Docs',
    };
    expect(hasMcpUnsavedChanges({ ...saved }, saved, false)).toBe(false);
    expect(hasMcpUnsavedChanges({ ...saved, headers: 'X-Key=2' }, saved, false)).toBe(true);
    expect(hasMcpUnsavedChanges({ ...saved, authorization: 'oauth' }, saved, false)).toBe(true);
  });
});

describe('MCP error diagnostics', () => {
  test('classifies HTTP status and preserves nested transport causes instead of discarding them', () => {
    const cause = Object.assign(new Error('Unauthorized'), { status: 401 });
    const outer = new Error('Streamable HTTP transport failed', { cause });

    expect(extractMcpErrorDetail(outer)).toBe(
      'Streamable HTTP transport failed\nHTTP 401: Unauthorized',
    );
    expect(describeMcpError(outer, 'connect')).toEqual({
      summaryKey: 'settings.mcp.error.httpStatus',
      summaryParams: { status: '401' },
      technicalDetail: 'Streamable HTTP transport failed\nHTTP 401: Unauthorized',
    });
  });

  test('classifies transport timeouts cleanly on connect and tools phases', () => {
    const timeoutError = Object.assign(new Error('Request timed out'), {
      code: 'ETIMEDOUT',
    });

    expect(describeMcpError(timeoutError, 'connect')).toEqual({
      summaryKey: 'settings.mcp.error.timeout',
      technicalDetail: 'ETIMEDOUT: Request timed out',
    });
    expect(describeMcpError(timeoutError, 'tools')).toEqual({
      summaryKey: 'settings.mcp.error.timeout',
      technicalDetail: 'ETIMEDOUT: Request timed out',
    });
  });

  test('preserves both negotiation and legacy errors for McpLegacyFallbackError', () => {
    const error = new McpLegacyFallbackError(
      Object.assign(new Error('Method not allowed'), { statusCode: 405 }),
      new Error('SSE handshake timed out'),
    );

    expect(describeMcpError(error, 'tools')).toEqual({
      summaryKey: 'settings.mcp.tools.legacyFallbackFailed',
      technicalDetail: 'HTTP 405: Method not allowed\nSSE handshake timed out',
    });
  });

  test('returns localized summary copy for load, tools, redirect, and auth failures', () => {
    expect(describeMcpError(new Error('ECONNREFUSED 127.0.0.1:8080'), 'load')).toEqual({
      summaryKey: 'settings.mcp.detail.loadFailedDescription',
      technicalDetail: 'ECONNREFUSED 127.0.0.1:8080',
    });
    expect(describeMcpError(new Error('socket hang up'), 'tools')).toEqual({
      summaryKey: 'settings.mcp.tools.loadFailedDescription',
      technicalDetail: 'socket hang up',
    });
    expect(describeMcpError(new McpRedirectError('https://other.example/mcp'), 'connect')).toEqual({
      summaryKey: 'settings.mcp.toast.redirected',
      summaryParams: { url: 'https://other.example/mcp' },
    });
    expect(describeMcpError(new McpAuthorizationError('reauthorize'), 'connect')).toEqual({
      summaryKey: 'settings.mcp.oauth.errors.reauthorize',
    });
  });
});
