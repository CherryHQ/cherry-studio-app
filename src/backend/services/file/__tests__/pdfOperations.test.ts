import { File } from 'expo-file-system';

import { extractPdfText, processPdf } from '../../../../../modules/pdf-text-extractor';
import { inspectPdfFile, type PdfJob, selectTableRows, tableFromText, writePdfJob } from '../pdf';

jest.mock('../../../../../modules/pdf-text-extractor', () => ({
  extractPdfText: jest.fn(),
  processPdf: jest.fn(),
}));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));

const job: PdfJob = {
  operation: 'compress',
  sources: [{ uri: 'file:///in.pdf', pages: [3, 1] }],
  quality: 0.8,
  edge: 1600,
  image: 1,
};
test('compression reduces resolution and rejects an unmet target instead of publishing it', async () => {
  const output = { exists: true, delete: jest.fn(), size: 9000 };
  (File as unknown as jest.Mock).mockImplementation(() => output);
  const controller = new AbortController();
  await expect(writePdfJob(job, 'file:///out.pdf', controller.signal, 500)).rejects.toThrow(
    'target',
  );
  expect(processPdf).toHaveBeenCalledTimes(4);
  expect(jest.mocked(processPdf).mock.calls[1]?.[0]).toMatchObject({
    edge: 1200,
    sources: job.sources,
  });
  controller.abort();
  await expect(writePdfJob(job, 'file:///out.pdf', controller.signal)).rejects.toThrow();
  expect(processPdf).toHaveBeenCalledTimes(4);
});

test('offers tabular rows only for consistent column boundaries', () => {
  expect(tableFromText('Name | Total\nItem | 12.50')).toEqual([
    ['Name', 'Total'],
    ['Item', '12.50'],
  ]);
  expect(() => tableFromText('Order  123\nNo clear amount')).toThrow('consistent');
});

test('prefers native structured tables when valid and falls back to delimited text', () => {
  expect(
    selectTableRows({
      text: 'Unstructured text without delimiters',
      tables: [
        [['Single row', 'Ignored']],
        [
          ['Item', 'Qty', 'Total'],
          ['Coffee', '2', '36.00'],
        ],
      ],
    }),
  ).toEqual([
    ['Item', 'Qty', 'Total'],
    ['Coffee', '2', '36.00'],
  ]);
  expect(
    selectTableRows({
      text: 'Name | Total\nItem | 12.50',
      tables: [[['Ragged'], ['Row', 'Two']]],
    }),
  ).toEqual([
    ['Name', 'Total'],
    ['Item', '12.50'],
  ]);
});

test('inspectPdfFile verifies saved PDF openability and pageCount using maxPages: 0 without OCR', async () => {
  const controller = new AbortController();
  jest.mocked(extractPdfText).mockResolvedValueOnce({
    text: '',
    totalPages: 3,
    extractedPages: 0,
    isTruncated: true,
    extractionError: false,
    ocrError: false,
    ocrUnavailable: false,
    unrecognizedPages: [],
  });
  await expect(inspectPdfFile('file:///saved.pdf', controller.signal)).resolves.toEqual({
    openable: true,
    pageCount: 3,
  });
  expect(extractPdfText).toHaveBeenCalledWith(
    'file:///saved.pdf',
    { maxPages: 0 },
    { signal: controller.signal },
  );

  // Returns undefined instead of fabricating counts on extraction error or zero pages.
  jest.mocked(extractPdfText).mockResolvedValueOnce({
    text: '',
    totalPages: 0,
    extractedPages: 0,
    isTruncated: false,
    extractionError: true,
    ocrError: false,
    ocrUnavailable: false,
    unrecognizedPages: [],
  });
  await expect(inspectPdfFile('file:///broken.pdf', controller.signal)).resolves.toBeUndefined();

  jest.mocked(extractPdfText).mockRejectedValueOnce(new Error('corrupt'));
  await expect(inspectPdfFile('file:///corrupt.pdf', controller.signal)).resolves.toBeUndefined();

  controller.abort(new Error('cancelled'));
  await expect(inspectPdfFile('file:///saved.pdf', controller.signal)).rejects.toThrow('cancelled');
});
