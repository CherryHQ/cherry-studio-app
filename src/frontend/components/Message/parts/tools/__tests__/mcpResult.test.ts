import { normalizeMcpResult } from '../mcpResult';

describe('normalizeMcpResult', () => {
  it('normalizes every supported content type', () => {
    expect(
      normalizeMcpResult({
        content: [
          { text: 'plain text', type: 'text' },
          { data: 'AAAA', mimeType: 'image/png', type: 'image' },
          { data: 'BBBB', mimeType: 'audio/mp3', type: 'audio' },
          { mimeType: 'audio/mp3', type: 'audio' },
          { resource: { text: 'resource body', uri: 'file://text' }, type: 'resource' },
          {
            resource: { blob: 'CCCC', mimeType: 'application/pdf', uri: 'file://blob' },
            type: 'resource',
          },
          { mimeType: 'text/html', type: 'resource_link', uri: 'https://example.com' },
        ],
      }),
    ).toEqual({
      content: [
        { kind: 'text', text: 'plain text' },
        { data: 'AAAA', kind: 'image', mimeType: 'image/png' },
        { data: 'BBBB', kind: 'audio', mimeType: 'audio/mp3' },
        { kind: 'audio', mimeType: 'audio/mp3' },
        {
          kind: 'resource',
          mimeType: 'application/octet-stream',
          text: 'resource body',
          uri: 'file://text',
        },
        { data: 'CCCC', kind: 'resource', mimeType: 'application/pdf', uri: 'file://blob' },
        { kind: 'resource-link', mimeType: 'text/html', uri: 'https://example.com' },
      ],
      isError: false,
      isMissing: false,
    });
  });

  it('keeps unknown content visible as JSON', () => {
    expect(normalizeMcpResult({ content: [{ payload: { value: 1 }, type: 'future' }] })).toEqual({
      content: [{ kind: 'json', value: { payload: { value: 1 }, type: 'future' } }],
      isError: false,
      isMissing: false,
    });
  });

  it('uses structured content only when unstructured content is empty', () => {
    expect(normalizeMcpResult({ content: [], structuredContent: { count: 1 } })).toEqual({
      content: [{ kind: 'json', value: { count: 1 } }],
      isError: false,
      isMissing: false,
    });
    expect(
      normalizeMcpResult({
        content: [{ text: '{"count":1}', type: 'text' }],
        structuredContent: { count: 1 },
      }),
    ).toEqual({
      content: [{ kind: 'text', text: '{"count":1}' }],
      isError: false,
      isMissing: false,
    });
  });

  it('keeps content-less errors visible and distinguishes a missing result', () => {
    expect(normalizeMcpResult({ isError: true })).toEqual({
      content: [{ kind: 'json', value: { isError: true } }],
      isError: true,
      isMissing: false,
    });
    expect(normalizeMcpResult(undefined)).toEqual({
      content: [],
      isError: false,
      isMissing: true,
    });
  });

  it('preserves a tool-reported error independently of its content', () => {
    expect(
      normalizeMcpResult({
        content: [{ text: 'Invalid query', type: 'text' }],
        isError: true,
      }),
    ).toEqual({
      content: [{ kind: 'text', text: 'Invalid query' }],
      isError: true,
      isMissing: false,
    });
  });
});
