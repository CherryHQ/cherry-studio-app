import { File } from 'expo-file-system';

import { processPdf } from '../../../../../modules/pdf-text-extractor';
import { type PdfJob, tableFromText, writePdfJob } from '../pdf';

jest.mock('../../../../../modules/pdf-text-extractor', () => ({ processPdf: jest.fn() }));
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
