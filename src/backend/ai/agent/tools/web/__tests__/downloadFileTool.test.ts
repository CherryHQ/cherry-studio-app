import { strToU8, zipSync } from 'fflate/browser';

import { createInternalEntryWithPreview } from '@/backend/services/file/filePreviewStorage';
import { createHttpClient, HttpError } from '@/backend/services/http';
import { FileEntrySchema } from '@/shared/data/types/file';

import { createDownloadFileTool } from '../downloadFileTool';

jest.mock('@/backend/data/services/FileEntryService', () => ({ fileEntryService: {} }));
jest.mock('@/backend/services/file/filePreviewStorage', () => ({
  createInternalEntryWithPreview: jest.fn(),
}));
jest.mock('@/backend/services/http', () => ({
  ...jest.requireActual('@/backend/services/http'),
  createHttpClient: jest.fn(),
}));

const request = jest.fn();
const saveFile = jest.mocked(createInternalEntryWithPreview);
const workspaceId = '00000000-0000-7000-8000-000000000001';

function execute(
  url: string,
  options: {
    folderId?: string | null;
    saveToLibrary?: boolean;
    name?: string;
    signal?: AbortSignal;
  } = {},
) {
  return createDownloadFileTool(
    options.folderId === undefined ? workspaceId : options.folderId,
  ).execute({
    input: {
      url,
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.saveToLibrary === undefined ? {} : { save_to_library: options.saveToLibrary }),
    },
    signal: options.signal ?? new AbortController().signal,
    toolCallId: 'download',
    turnId: 'turn',
  });
}

beforeEach(() => {
  request.mockReset();
  saveFile.mockReset();
  jest.mocked(createHttpClient).mockReturnValue({ request });
});

it('downloads a conversation-only picture by default without saving it to the file library', async () => {
  const tool = createDownloadFileTool(workspaceId);
  expect(tool.approval).toBe('auto');
  expect(tool.inputPreview).toEqual({ textField: 'url', nameField: 'name' });

  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000002',
    filename: '山景.png',
    isConversationOnly: true,
    mediaType: 'image/png',
    size: bytes.byteLength,
    provenance: 'imported',
    createdAt: 1,
    updatedAt: 1,
  });
  request.mockResolvedValueOnce({
    status: 302,
    data: new ArrayBuffer(0),
    headers: { location: 'https://cdn.example.com/%E5%B1%B1%E6%99%AF.jpg?token=a%2Bb' },
  });
  request.mockResolvedValueOnce({ status: 200, data: bytes.buffer, headers: {} });
  saveFile.mockResolvedValueOnce(entry);

  await expect(execute('https://example.com/image')).resolves.toEqual({
    value: {
      status: 'created',
      fileEntryId: entry.id,
      filename: entry.filename,
      mediaType: entry.mediaType,
      size: entry.size,
      savedToLibrary: false,
    },
    artifacts: [
      {
        ref: { kind: 'managed-file', fileEntryId: entry.id },
        kind: 'created',
        name: entry.filename,
        mediaType: entry.mediaType,
      },
    ],
  });
  expect(request.mock.calls[1]?.[0]).toMatchObject({
    path: '/%E5%B1%B1%E6%99%AF.jpg?token=a%2Bb',
    credentials: 'omit',
    redirect: 'manual',
  });
  expect(saveFile.mock.calls[0]?.[1]).toEqual({
    data: bytes,
    mediaType: 'image/png',
    name: '山景.png',
    provenance: 'imported',
    saveToLibrary: false,
    source: 'bytes',
  });
});

it('saves into the captured workspace or library root only when save_to_library is true', async () => {
  const bytes = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000006',
    filename: 'chart.png',
    mediaType: 'image/png',
    size: bytes.byteLength,
    provenance: 'imported',
    createdAt: 1,
    updatedAt: 1,
  });
  request.mockResolvedValue({ status: 200, data: bytes.buffer, headers: {} });
  saveFile.mockResolvedValue(entry);

  await expect(
    execute('https://example.com/chart.png', { saveToLibrary: true }),
  ).resolves.toMatchObject({
    value: { status: 'created', fileEntryId: entry.id, savedToLibrary: true },
  });
  expect(saveFile.mock.calls[0]?.[1]).toEqual({
    data: bytes,
    folderId: workspaceId,
    mediaType: 'image/png',
    name: 'chart.png',
    provenance: 'imported',
    source: 'bytes',
  });

  await expect(
    execute('https://example.com/chart.png', { folderId: null, saveToLibrary: true }),
  ).resolves.toMatchObject({
    value: { status: 'created', fileEntryId: entry.id, savedToLibrary: true },
  });
  expect(saveFile.mock.calls[1]?.[1]).toEqual({
    data: bytes,
    folderId: null,
    mediaType: 'image/png',
    name: 'chart.png',
    provenance: 'imported',
    source: 'bytes',
  });
});

it('publishes a PDF even when the URL and response headers provide no format', async () => {
  const bytes = Uint8Array.from('%PDF-1.7\n%%EOF', (character) => character.charCodeAt(0));
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000003',
    filename: 'guide.pdf',
    mediaType: 'application/pdf',
    size: bytes.byteLength,
    provenance: 'imported',
    createdAt: 1,
    updatedAt: 1,
  });
  request.mockResolvedValueOnce({
    status: 200,
    data: bytes.buffer,
    headers: { 'content-type': 'application/octet-stream' },
  });
  saveFile.mockResolvedValueOnce(entry);

  await expect(execute('https://example.com/guide?token=a%2Bb')).resolves.toMatchObject({
    value: { status: 'created', fileEntryId: entry.id, filename: 'guide.pdf' },
    artifacts: [{ ref: { fileEntryId: entry.id }, mediaType: 'application/pdf' }],
  });
  expect(saveFile.mock.calls[0]?.[1]).toMatchObject({
    data: bytes,
    name: 'guide.pdf',
    mediaType: 'application/pdf',
  });
});

it.each([
  ['docx', 'word/document.xml', 'wordprocessingml.document'],
  ['xlsx', 'xl/workbook.xml', 'spreadsheetml.sheet'],
])('attaches %s based on the Office package contents', async (extension, part, mediaTypeSuffix) => {
  const mediaType = `application/vnd.openxmlformats-officedocument.${mediaTypeSuffix}`;
  const bytes = zipSync({
    '[Content_Types].xml': strToU8(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${part}" ContentType="${mediaType}.main+xml"/></Types>`,
    ),
    [part]: strToU8('<main/>'),
  });
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000004',
    filename: `download.${extension}`,
    mediaType,
    size: bytes.byteLength,
    provenance: 'imported',
    createdAt: 1,
    updatedAt: 1,
  });
  request.mockResolvedValueOnce({
    status: 200,
    data: bytes.buffer,
    headers: { 'content-type': 'application/octet-stream' },
  });
  saveFile.mockResolvedValueOnce(entry);

  await expect(execute('https://example.com/download?token=a%2Bb')).resolves.toMatchObject({
    value: { status: 'created', fileEntryId: entry.id, mediaType },
    artifacts: [{ ref: { fileEntryId: entry.id }, mediaType }],
  });
  expect(saveFile.mock.calls[0]?.[1]).toMatchObject({
    data: bytes,
    name: entry.filename,
    mediaType,
  });
});

it('rejects an ordinary ZIP even when it has a Word filename and media type', async () => {
  const bytes = zipSync({ 'word/document.xml': strToU8('<main/>') });
  request.mockResolvedValueOnce({
    status: 200,
    data: bytes.buffer,
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
  });

  await expect(execute('https://example.com/document.docx')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'unsupported_download_format' } },
  });
  expect(saveFile).not.toHaveBeenCalled();
});

it('attaches a self-contained SVG with its original vector bytes', async () => {
  const bytes = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <defs><linearGradient id="paint"><stop offset="0%" stop-color="#fff"/></linearGradient></defs>
  <path d="M0 0 L24 24 L24 0 Z" style="fill: url(#paint); stroke-width: 2"/>
</svg>`);
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000005',
    filename: 'logo.svg',
    mediaType: 'image/svg+xml',
    size: bytes.byteLength,
    provenance: 'imported',
    createdAt: 1,
    updatedAt: 1,
  });
  request.mockResolvedValueOnce({ status: 200, data: bytes.buffer, headers: {} });
  saveFile.mockResolvedValueOnce(entry);

  await expect(execute('https://example.com/logo')).resolves.toMatchObject({
    value: { status: 'created', filename: 'logo.svg', mediaType: 'image/svg+xml' },
    artifacts: [{ ref: { fileEntryId: entry.id }, mediaType: 'image/svg+xml' }],
  });
  expect(saveFile.mock.calls[0]?.[1]).toMatchObject({
    data: bytes,
    name: 'logo.svg',
    mediaType: 'image/svg+xml',
  });
});

it('attaches a self-contained SVG using clip-path on content elements', async () => {
  const bytes = strToU8(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <defs><clipPath id="c"><rect width="12" height="12"/></clipPath></defs>
  <g clip-path="url(#c)"><path d="M0 0 L24 24"/></g>
</svg>`);
  const entry = FileEntrySchema.parse({
    id: '00000000-0000-7000-8000-000000000007',
    filename: 'clipped.svg',
    mediaType: 'image/svg+xml',
    size: bytes.byteLength,
    provenance: 'imported',
    createdAt: 1,
    updatedAt: 1,
  });
  request.mockResolvedValueOnce({ status: 200, data: bytes.buffer, headers: {} });
  saveFile.mockResolvedValueOnce(entry);

  await expect(execute('https://example.com/clipped.svg')).resolves.toMatchObject({
    value: { status: 'created', filename: 'clipped.svg', mediaType: 'image/svg+xml' },
    artifacts: [{ ref: { fileEntryId: entry.id }, mediaType: 'image/svg+xml' }],
  });
  expect(saveFile.mock.calls[0]?.[1]).toMatchObject({
    data: bytes,
    name: 'clipped.svg',
    mediaType: 'image/svg+xml',
  });
});

it.each([
  '<script>throw 0</script>',
  '<path onload="throw 0" d="M0 0"/>',
  '<image href="https://example.com/remote.png"/>',
  '<rect style="fill: url(https&#58;//example.com/remote.svg)"/>',
  '<style>@import "https://example.com/style.css";</style>',
  '<?xml-stylesheet href="https://example.com/style.css"?>',
  '<defs><clipPath id="a"><rect clip-path="url(#b)"/></clipPath><clipPath id="b"><rect width="10" height="10"/></clipPath></defs>',
  '<defs><clipPath id="dup"/><clipPath id="dup"/></defs>',
])('rejects SVG with active or external content: %s', async (content) => {
  const bytes = strToU8(`<svg xmlns="http://www.w3.org/2000/svg">${content}</svg>`);
  request.mockResolvedValueOnce({ status: 200, data: bytes.buffer, headers: {} });

  await expect(execute('https://example.com/logo.svg')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'unsupported_download_format' } },
  });
  expect(saveFile).not.toHaveBeenCalled();
});

it('rejects an oversized SVG above 512 KiB even when PNG bytes are small', async () => {
  const padding = 'a'.repeat(512 * 1024 + 1);
  const bytes = strToU8(`<svg xmlns="http://www.w3.org/2000/svg"><!--${padding}--></svg>`);
  request.mockResolvedValueOnce({ status: 200, data: bytes.buffer, headers: {} });

  await expect(execute('https://example.com/large.svg')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'unsupported_download_format' } },
  });
  expect(saveFile).not.toHaveBeenCalled();
});

it('rejects a landing page masquerading as a downloadable file', async () => {
  request.mockResolvedValueOnce({
    status: 200,
    data: Uint8Array.of(0x3c, 0x68, 0x31, 0x3e).buffer,
    headers: { 'content-type': 'application/pdf' },
  });

  await expect(execute('https://example.com/guide.pdf')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'unsupported_download_format' } },
  });
  expect(saveFile).not.toHaveBeenCalled();
});

it('rejects a loopback redirect before sending another request', async () => {
  request.mockResolvedValueOnce({
    status: 302,
    data: new ArrayBuffer(0),
    headers: { location: 'https://127.0.0.1/image.png' },
  });

  await expect(execute('https://example.com/image.png')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'download_redirect' } },
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(saveFile).not.toHaveBeenCalled();
});

it('returns download_http_error on terminal non-200 HTTP responses', async () => {
  request.mockResolvedValueOnce({ status: 404, data: new ArrayBuffer(0), headers: {} });

  await expect(execute('https://example.com/missing.png')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'download_http_error' } },
  });
  expect(saveFile).not.toHaveBeenCalled();
});

it('rejects redirects missing a Location header or exceeding MAX_REDIRECTS', async () => {
  request.mockResolvedValueOnce({ status: 302, data: new ArrayBuffer(0), headers: {} });

  await expect(execute('https://example.com/no-location.png')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'download_redirect' } },
  });
  expect(request).toHaveBeenCalledTimes(1);

  request.mockReset();
  for (let hop = 1; hop <= 6; hop++) {
    request.mockResolvedValueOnce({
      status: 302,
      data: new ArrayBuffer(0),
      headers: { location: `https://example.com/hop-${hop}.png` },
    });
  }

  await expect(execute('https://example.com/hop-0.png')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'download_redirect' } },
  });
  expect(request).toHaveBeenCalledTimes(6);
  expect(saveFile).not.toHaveBeenCalled();
});

it('surfaces RESPONSE_TOO_LARGE HTTP errors as tool failures', async () => {
  request.mockRejectedValueOnce(
    new HttpError('Response exceeded 8 MiB.', {
      code: 'RESPONSE_TOO_LARGE',
      kind: 'invalid_response',
    }),
  );

  await expect(execute('https://example.com/huge.pdf')).resolves.toMatchObject({
    artifacts: [],
    failure: { error: { code: 'RESPONSE_TOO_LARGE' } },
  });
  expect(saveFile).not.toHaveBeenCalled();
});

it('returns download_timeout when the global 30s deadline expires before a redirect hop', async () => {
  request.mockResolvedValueOnce({
    status: 302,
    data: new ArrayBuffer(0),
    headers: { location: 'https://cdn.example.com/next.png' },
  });
  const nowSpy = jest
    .spyOn(Date, 'now')
    .mockReturnValueOnce(1_000)
    .mockReturnValueOnce(1_000)
    .mockReturnValueOnce(31_000);

  try {
    await expect(execute('https://example.com/slow.png')).resolves.toMatchObject({
      artifacts: [],
      failure: { error: { code: 'download_timeout' } },
    });
  } finally {
    nowSpy.mockRestore();
  }
  expect(request).toHaveBeenCalledTimes(1);
  expect(saveFile).not.toHaveBeenCalled();
});

it('rethrows abort signals before and during downloads without converting them into failures', async () => {
  const preAborted = new AbortController();
  preAborted.abort(new Error('cancelled before start'));
  await expect(
    execute('https://example.com/image.png', { signal: preAborted.signal }),
  ).rejects.toThrow('cancelled before start');
  expect(request).not.toHaveBeenCalled();

  const controller = new AbortController();
  request.mockImplementationOnce(async () => {
    controller.abort(new Error('cancelled mid-download'));
    throw new Error('network aborted');
  });
  await expect(
    execute('https://example.com/image.png', { signal: controller.signal }),
  ).rejects.toThrow('cancelled mid-download');
  expect(saveFile).not.toHaveBeenCalled();
});
