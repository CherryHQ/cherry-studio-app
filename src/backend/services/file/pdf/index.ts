import { File } from 'expo-file-system';

import { canProcessPdf, processPdf } from '../../../../../modules/pdf-text-extractor';
import { FileOperationError } from '../errors';
import { readImageText } from '../textExtraction';

export { canProcessPdf };

export type PdfJob = {
  sources: { uri: string; pages?: number[] }[];
  operation: 'compose' | 'images' | 'render' | 'compress' | 'extract_image';
  edge: number;
  quality: number;
  image: number;
};

/** Compression flattens pages. Never publish an oversize artifact as satisfying a requested target. */
export async function writePdfJob(
  job: PdfJob,
  output: string,
  signal: AbortSignal,
  targetBytes?: number,
) {
  const file = new File(output);
  for (let attempt = 0; attempt < 4; attempt++) {
    signal.throwIfAborted();
    const edge = Math.max(256, Math.round(job.edge * Math.pow(0.75, attempt)));
    const quality = Math.max(0.1, job.quality - 0.15 * attempt);
    if (file.exists) file.delete();
    await processPdf({ ...job, edge, quality }, output, signal);
    if (!file.size) throw new FileOperationError('Empty PDF result.');
    if (!targetBytes || file.size <= targetBytes) return;
  }
  throw new FileOperationError('Compression could not meet the target size.');
}

export function tableFromText(text: string) {
  const rows = text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.trim().split(/\t+| {2,}|\s*\|\s*/));
  if (
    rows.length < 2 ||
    rows.length > 500 ||
    rows[0]!.length < 2 ||
    rows.some((row) => row.length !== rows[0]!.length)
  )
    throw new FileOperationError(
      'No consistent columns detected. Inspect the rendered page before converting.',
    );
  return rows;
}

export async function recognizePage(job: PdfJob, uri: string, signal: AbortSignal, table: boolean) {
  await writePdfJob(job, uri, signal);
  const result = await readImageText(new File(uri), signal);
  if (
    result.ocrError ||
    result.extractionError ||
    result.ocrUnavailable ||
    result.isTruncated ||
    !result.text.trim()
  )
    throw new FileOperationError('Could not recognize a complete page locally.');
  if (result.text.length > 24000)
    throw new FileOperationError('Page exceeds recognition output budget.');
  return { text: result.text, rows: table ? tableFromText(result.text) : null };
}
