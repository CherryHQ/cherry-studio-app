import { requestDeepseekJson } from '@/backend/services/providers/deepseekHttp';

import type { ExtractResult } from '../../../../../modules/pdf-text-extractor';
import { readFileTextCache, writeFileTextCache } from '../textExtraction/cache';
import { readDeepseekOcr } from '../textExtraction/deepseekOcr';

jest.mock('expo-file-system', () => ({
  File: jest.fn((uri: string) => ({ uri, exists: true, size: 10 })),
}));
jest.mock('@/backend/services/providers/deepseekConnection', () => ({
  resolveDeepseekConnection: async () => ({ scope: 'provider' }),
}));
jest.mock('@/backend/services/providers/deepseekHttp', () => ({
  deepseekUpload: jest.fn(),
  requestDeepseekJson: jest.fn(),
}));
jest.mock('../hash', () => ({ hashLocalFile: async () => 'file-hash' }));
jest.mock('../textExtraction/cache', () => ({
  fileTextCacheFile: jest.fn(),
  readFileTextCache: jest.fn(),
  writeFileTextCache: jest.fn(),
}));

test('an immediate follow-up read reuses the Cloud OCR result after an asynchronous cache write', async () => {
  let cached: ExtractResult | undefined;
  jest.mocked(requestDeepseekJson).mockResolvedValue({
    page_count: 1,
    pages: [{ index: 0, text: 'recognized', finish_reason: 'stop' }],
  });
  jest.mocked(readFileTextCache).mockImplementation(async () => cached);
  jest.mocked(writeFileTextCache).mockImplementation(async (_file, result) => {
    await new Promise(setImmediate);
    cached = result;
  });
  const signal = new AbortController().signal;
  const uri = 'file:///document.pdf';

  const first = await readDeepseekOcr(uri, signal);
  await expect(readDeepseekOcr(uri, signal)).resolves.toBe(first);
  expect(first.text).toBe('recognized');
  expect(requestDeepseekJson).toHaveBeenCalledTimes(1);
});
