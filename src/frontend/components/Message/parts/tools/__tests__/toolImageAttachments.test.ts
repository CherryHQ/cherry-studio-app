import { extractToolImages } from '../toolImageAttachments';
import type { ToolMessagePart } from '../toolPartState';

function makeToolPart(overrides: Partial<ToolMessagePart> & { toolName: string }): ToolMessagePart {
  return {
    input: {},
    output: undefined,
    state: 'output-available',
    toolCallId: `call-${overrides.toolName}`,
    type: 'dynamic-tool',
    ...overrides,
  } as ToolMessagePart;
}

describe('extractToolImages', () => {
  test('extracts generated images and deduplicates reference image_ids from generate_image', () => {
    const part = makeToolPart({
      input: { image_ids: ['ref-1', 'gen-1'], prompt: 'Draw a cherry' },
      output: [
        { id: 'gen-1', name: 'cherry.png' },
        { id: 'gen-2', name: 'cherry-2.png' },
      ],
      toolName: 'generate_image',
    });

    expect(extractToolImages([part])).toEqual([
      { fileEntryId: 'gen-1', id: 'managed:gen-1', kind: 'managed', name: 'cherry.png' },
      { fileEntryId: 'gen-2', id: 'managed:gen-2', kind: 'managed', name: 'cherry-2.png' },
      { fileEntryId: 'ref-1', id: 'managed:ref-1', kind: 'managed', name: 'ref-1' },
    ]);
  });

  test('extracts managed images from read_file and ignores plain text file reads', () => {
    const imageRead = makeToolPart({
      output: {
        delivery: 'image-to-model; png',
        fileEntryId: 'file-img-1',
        filename: 'diagram.png',
        mediaType: 'image/png',
        status: 'ok',
      },
      toolCallId: 'call-img',
      toolName: 'read_file',
    });
    const ocrRead = makeToolPart({
      output: {
        fileEntryId: 'file-ocr-1',
        filename: 'receipt.jpg',
        lineCount: 12,
        parser: 'native-image-ocr',
        startLine: 1,
        status: 'ok',
        totalLines: 12,
      },
      toolCallId: 'call-ocr',
      toolName: 'read_file',
    });
    const textRead = makeToolPart({
      output: {
        fileEntryId: 'file-txt-1',
        filename: 'notes.md',
        lineCount: 10,
        mediaType: 'text/markdown',
        startLine: 1,
        status: 'ok',
        totalLines: 10,
      },
      toolCallId: 'call-txt',
      toolName: 'read_file',
    });

    expect(extractToolImages([imageRead, ocrRead, textRead])).toEqual([
      { fileEntryId: 'file-img-1', id: 'managed:file-img-1', kind: 'managed', name: 'diagram.png' },
      { fileEntryId: 'file-ocr-1', id: 'managed:file-ocr-1', kind: 'managed', name: 'receipt.jpg' },
    ]);
  });

  test('extracts inline base64 image blocks from MCP tool results', () => {
    const mcpPart = makeToolPart({
      output: {
        content: [
          { text: 'Rendered screenshot', type: 'text' },
          { data: 'AQID', mimeType: 'image/webp', type: 'image' },
        ],
      },
      title: 'Screenshot',
      toolCallId: 'call-mcp-1',
      toolName: 'mcp__browser__screenshot',
    });

    expect(extractToolImages([mcpPart])).toEqual([
      {
        id: 'inline:call-mcp-1:0',
        kind: 'inline',
        name: 'Screenshot',
        uri: 'data:image/webp;base64,AQID',
      },
    ]);
  });
});
