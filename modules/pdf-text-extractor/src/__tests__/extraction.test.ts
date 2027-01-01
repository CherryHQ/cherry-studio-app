import { requireOptionalNativeModule } from 'expo';

import { extractImageText, extractPdfText, getOcrCapabilities } from '../../index';
import type { ExtractionProgress, ExtractResult, OcrCapabilities } from '../PdfTextExtractor.types';

jest.mock('expo', () => {
  const native = {
    createRequest: jest.fn(),
    getOcrCapabilities: jest.fn(),
    cancelRequest: jest.fn(),
    extractText: jest.fn(),
    extractImageText: jest.fn(),
    addListener: jest.fn(),
  };
  return { requireOptionalNativeModule: jest.fn(() => native) };
});
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const native = jest.mocked(requireOptionalNativeModule).mock.results[0].value as {
  createRequest: jest.Mock;
  getOcrCapabilities?: jest.Mock;
  cancelRequest: jest.Mock;
  extractText: jest.Mock;
  extractImageText: jest.Mock;
  addListener: jest.Mock;
};
const result: ExtractResult = {
  text: 'Native page\n\n扫描文字',
  totalPages: 2,
  extractedPages: 2,
  isTruncated: false,
  extractionError: false,
  ocrError: false,
  ocrUnavailable: false,
  unrecognizedPages: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  native.createRequest.mockReturnValue('request');
});

test('image recognition uses the image bridge and discards a result returned after cancellation', async () => {
  let finish!: (value: ExtractResult) => void;
  native.extractImageText.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const extraction = extractImageText(
    '/receipt.png',
    { language: 'zh-CN' },
    { signal: controller.signal },
  );
  const rejected = expect(extraction).rejects.toThrow('stopped');
  expect(native.extractImageText).toHaveBeenCalledWith(
    '/receipt.png',
    { language: 'zh-CN' },
    'request',
  );
  expect(native.extractText).not.toHaveBeenCalled();
  controller.abort(new Error('stopped'));
  expect(native.cancelRequest).toHaveBeenCalledWith('request');
  finish(result);
  await rejected;
});

test('an already cancelled request never reserves native work', async () => {
  const controller = new AbortController();
  controller.abort(new Error('stopped'));
  await expect(extractPdfText('/scan.pdf', {}, { signal: controller.signal })).rejects.toThrow(
    'stopped',
  );
  expect(native.createRequest).not.toHaveBeenCalled();
});

test('routes progress by request and removes the listener when extraction finishes', async () => {
  let listener!: (progress: ExtractionProgress) => void;
  const remove = jest.fn();
  native.addListener.mockImplementation((_name, receive) => {
    listener = receive;
    return { remove };
  });
  native.extractText.mockImplementation(async () => {
    listener({ requestId: 'other', completedPages: 0, totalPages: 2, phase: 'ocr' });
    listener({ requestId: 'request', completedPages: 1, totalPages: 2, phase: 'ocr' });
    return result;
  });
  const onProgress = jest.fn();
  await expect(extractPdfText('/scan.pdf', {}, { onProgress })).resolves.toEqual(result);
  expect(onProgress).toHaveBeenCalledTimes(1);
  expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'request' }));
  expect(remove).toHaveBeenCalledTimes(1);
  listener({ requestId: 'request', completedPages: 2, totalPages: 2, phase: 'ocr' });
  expect(onProgress).toHaveBeenCalledTimes(1);
});

test('cancellation reaches a queued native request and discards its late result', async () => {
  let finish!: (value: ExtractResult) => void;
  native.extractText.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const extraction = extractPdfText('/scan.pdf', {}, { signal: controller.signal });
  const rejected = expect(extraction).rejects.toThrow('stopped');
  controller.abort(new Error('stopped'));
  expect(native.cancelRequest).toHaveBeenCalledWith('request');
  finish(result);
  await rejected;
});

test('a failed native request removes its abort listener and progress subscription', async () => {
  const remove = jest.fn();
  native.addListener.mockReturnValue({ remove });
  native.extractText.mockRejectedValueOnce(new Error('recognition failed'));
  const controller = new AbortController();
  await expect(
    extractPdfText('/scan.pdf', {}, { signal: controller.signal, onProgress: jest.fn() }),
  ).rejects.toThrow('recognition failed');
  const cancellationCount = native.cancelRequest.mock.calls.length;
  controller.abort();
  expect(native.cancelRequest).toHaveBeenCalledTimes(cancellationCount);
  expect(remove).toHaveBeenCalledTimes(1);
});

test('queries native OCR capabilities with explicit language or null and falls back safely', () => {
  const capabilities: OcrCapabilities = {
    available: true,
    engine: 'apple-vision',
    supportedScripts: ['Cyrl', 'Hans', 'Hant', 'Jpan', 'Latn'],
    supportedLanguages: ['en-US', 'zh-Hans', 'ja-JP'],
    supportsLanguage: true,
    supportsDocumentStructure: true,
    supportsAutoLanguageDetection: true,
  };
  native.getOcrCapabilities!.mockReturnValueOnce(capabilities);
  expect(getOcrCapabilities('ja-JP')).toEqual(capabilities);
  expect(native.getOcrCapabilities).toHaveBeenCalledWith('ja-JP');

  native.getOcrCapabilities!.mockReturnValueOnce({ ...capabilities, supportsLanguage: false });
  expect(getOcrCapabilities()).toMatchObject({ supportsLanguage: false });
  expect(native.getOcrCapabilities).toHaveBeenLastCalledWith(null);

  native.getOcrCapabilities!.mockImplementationOnce(() => {
    throw new Error('probe failed');
  });
  expect(getOcrCapabilities('en-US')).toMatchObject({
    available: false,
    engine: 'unavailable',
    supportsLanguage: false,
  });

  const saved = native.getOcrCapabilities;
  try {
    delete native.getOcrCapabilities;
    expect(getOcrCapabilities('el-GR')).toMatchObject({
      available: true,
      engine: 'apple-vision',
      supportsLanguage: false,
      supportsDocumentStructure: false,
    });
    expect(getOcrCapabilities('zh-CN')).toMatchObject({
      available: true,
      engine: 'apple-vision',
      supportsLanguage: true,
    });
  } finally {
    native.getOcrCapabilities = saved;
  }
});
