/**
 * PDF 文本提取选项
 */
export interface ExtractOptions {
  /**
   * 最大提取页数，默认 100 页
   * 超过此限制的页面将被截断
   */
  maxPages?: number;
  /** Resolved app language. Selects recognition languages; unsupported scripts skip OCR. */
  language?: string;
}

export type ExtractionProgress = {
  requestId: string;
  completedPages: number;
  totalPages: number;
  phase: 'text' | 'ocr';
};

export type ExtractionControl = {
  signal?: AbortSignal;
  onProgress?: (progress: ExtractionProgress) => void;
};

export type NativeOcrEngineId = 'apple-vision' | 'mlkit-bundled' | 'unavailable';

/** Runtime facts about the on-device OCR engine available on the current OS/build. */
export type OcrCapabilities = {
  available: boolean;
  engine: NativeOcrEngineId;
  /** ISO 15924 script codes supported by the on-device recognizer (e.g. Latn, Hans, Hant, Jpan). */
  supportedScripts: string[];
  /** BCP-47 language tags reported by the platform recognizer. */
  supportedLanguages: string[];
  /** Whether the queried language (or default language) is supported on-device. */
  supportsLanguage: boolean;
  /** Native structured document/table recognition (iOS 26+ RecognizeDocumentsRequest). */
  supportsDocumentStructure: boolean;
  /** Native automatic multi-language detection. */
  supportsAutoLanguageDetection: boolean;
};

/**
 * Native text extraction result. A standalone image is one recognition page.
 */
export interface ExtractResult {
  /**
   * 提取的文本内容
   */
  text: string;

  /**
   * PDF 总页数
   */
  totalPages: number;

  /**
   * 实际提取的页数
   */
  extractedPages: number;

  /**
   * 是否因页数或文字长度限制而截断
   */
  isTruncated: boolean;

  /**
   * 文本提取过程中是否发生错误
   * 当为 true 时，text 可能为空或不完整
   */
  extractionError: boolean;
  /** Rendering or recognition failed; partial text must not be sent. */
  ocrError: boolean;
  /** Image pages were skipped because the engine cannot read the app language's script. */
  ocrUnavailable: boolean;
  /** One-based nonblank pages whose visual content yielded no usable text. */
  unrecognizedPages: number[];
  /** Structured tables extracted natively when the OS provides document layout analysis. */
  tables?: string[][][];
}

/**
 * PDF 文本提取模块接口
 */
export interface PdfTextExtractorModule {
  /** Reserve before dispatch so cancellation cannot overtake a queued extraction. */
  createRequest(): string;
  getOcrCapabilities?(language: string | null): OcrCapabilities;
  processPdf?(job: string, output: string, requestId: string): Promise<void>;
  cancelRequest(requestId: string): void;
  addListener(
    event: 'onProgress',
    listener: (progress: ExtractionProgress) => void,
  ): { remove(): void };
  /**
   * 异步提取 PDF 文本
   * @param filePath - PDF 文件路径（支持 file:// 协议或绝对路径）
   * @param options - 提取选项
   * @returns 提取结果
   */
  extractText(filePath: string, options: ExtractOptions, requestId: string): Promise<ExtractResult>;
  extractImageText(
    filePath: string,
    options: ExtractOptions,
    requestId: string,
  ): Promise<ExtractResult>;
}
