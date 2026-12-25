import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import type {
  ExtractOptions,
  ExtractResult,
  ExtractionControl,
  PdfTextExtractorModule,
} from './src/PdfTextExtractor.types';

export type { ExtractOptions, ExtractResult, ExtractionControl };
export type { ExtractionProgress } from './src/PdfTextExtractor.types';

const NativeModule: PdfTextExtractorModule | null =
  Platform.OS === 'web' ? null : requireOptionalNativeModule('PdfTextExtractor');

const getNativeModule = (): PdfTextExtractorModule => {
  if (!NativeModule) {
    throw new Error(
      'PdfTextExtractor is not supported on web or Expo Go. Use a dev build or production build.',
    );
  }

  return NativeModule;
};

/**
 * 提取 PDF 文本内容
 * @param filePath - PDF 文件路径
 * @param options - 提取选项
 */
export async function extractPdfText(
  filePath: string,
  options?: ExtractOptions,
  control: ExtractionControl = {},
): Promise<ExtractResult> {
  return extractText('extractText', filePath, options, control);
}

/** Recognizes the first frame locally, sharing native cancellation and scheduling with PDFs. */
export async function extractImageText(
  filePath: string,
  options?: Pick<ExtractOptions, 'language'>,
  control: ExtractionControl = {},
): Promise<ExtractResult> {
  return extractText('extractImageText', filePath, options, control);
}

async function extractText(
  method: 'extractText' | 'extractImageText',
  filePath: string,
  options: ExtractOptions | undefined,
  control: ExtractionControl,
): Promise<ExtractResult> {
  const { signal, onProgress } = control;
  signal?.throwIfAborted();
  const native = getNativeModule();
  const requestId = native.createRequest();
  const cancel = () => native.cancelRequest(requestId);
  let subscription: { remove(): void } | undefined;
  let isActive = true;
  try {
    subscription = onProgress
      ? native.addListener('onProgress', (progress) => {
          if (isActive && progress.requestId === requestId && !signal?.aborted)
            onProgress(progress);
        })
      : undefined;
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    // Always dispatch a reserved request, including a cancelled one, so native cleanup runs.
    const result = await native[method](filePath, options ?? {}, requestId);
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    isActive = false;
    signal?.removeEventListener('abort', cancel);
    subscription?.remove();
    cancel();
  }
}

export const canProcessPdf = typeof NativeModule?.processPdf === 'function';

export async function processPdf(job: object, output: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const native = getNativeModule();
  if (!native.processPdf) throw new Error('PDF processing requires an updated client.');
  const id = native.createRequest();
  const cancel = () => native.cancelRequest(id);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await native.processPdf(JSON.stringify(job), output, id);
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
