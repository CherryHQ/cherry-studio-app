import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import type {
  ExtractOptions,
  ExtractResult,
  ExtractionControl,
  NativeOcrEngineId,
  OcrCapabilities,
  PdfTextExtractorModule,
} from './src/PdfTextExtractor.types';

export type {
  ExtractOptions,
  ExtractResult,
  ExtractionControl,
  NativeOcrEngineId,
  OcrCapabilities,
};
export type { ExtractionProgress } from './src/PdfTextExtractor.types';

const NativeModule: PdfTextExtractorModule | null =
  Platform.OS === 'web' ? null : requireOptionalNativeModule('PdfTextExtractor');

const UNAVAILABLE_OCR_CAPABILITIES: OcrCapabilities = {
  available: false,
  engine: 'unavailable',
  supportedScripts: [],
  supportedLanguages: [],
  supportsLanguage: false,
  supportsDocumentStructure: false,
  supportsAutoLanguageDetection: false,
};

function fallbackSupportsLanguage(platform: string, language?: string): boolean {
  const tag = (language ?? '').trim().toLowerCase().replaceAll('_', '-');
  if (!tag) return true;
  const primary = tag.split('-')[0];
  if (primary === 'el') return false;
  if (platform === 'android' && (primary === 'ru' || primary === 'ja')) return false;
  return true;
}

/** Reports what the current device/build's on-device OCR engine actually supports. */
export function getOcrCapabilities(language?: string): OcrCapabilities {
  if (!NativeModule) return UNAVAILABLE_OCR_CAPABILITIES;
  if (typeof NativeModule.getOcrCapabilities === 'function') {
    try {
      return NativeModule.getOcrCapabilities(language ?? null);
    } catch {
      return UNAVAILABLE_OCR_CAPABILITIES;
    }
  }
  // Older native clients predate the runtime capability probe; reflect their shipped engines.
  if (Platform.OS === 'ios') {
    return {
      available: true,
      engine: 'apple-vision',
      supportedScripts: ['Latn', 'Hans', 'Hant', 'Jpan', 'Kore', 'Cyrl'],
      supportedLanguages: [],
      supportsLanguage: fallbackSupportsLanguage('ios', language),
      supportsDocumentStructure: false,
      supportsAutoLanguageDetection: true,
    };
  }
  if (Platform.OS === 'android') {
    return {
      available: true,
      engine: 'mlkit-bundled',
      supportedScripts: ['Latn', 'Hans', 'Hant'],
      supportedLanguages: ['en', 'zh-Hans', 'zh-Hant'],
      supportsLanguage: fallbackSupportsLanguage('android', language),
      supportsDocumentStructure: false,
      supportsAutoLanguageDetection: false,
    };
  }
  return UNAVAILABLE_OCR_CAPABILITIES;
}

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
