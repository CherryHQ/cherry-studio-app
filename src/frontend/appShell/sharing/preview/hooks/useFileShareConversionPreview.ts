import { useCallback, useEffect, useState } from 'react';

import {
  DocumentExportError,
  HTML_CONVERSION_MAX_PAGES,
  type ExportFormat,
  type HtmlConversionArtifact,
} from '@/shared/contracts/documentExport';
import type { ExportWatermark } from '@/shared/contracts/fileExport';

import { getShareRequest, retainShareOperation } from '../../shareRequest';
import { useHtmlConversion } from './useHtmlConversion';

type Request = Extract<NonNullable<ReturnType<typeof getShareRequest>>, { kind: 'files' }>;
type ShareFormat = ExportFormat | 'original' | 'pptx';

/** Owns the conversion and temporary output for the selected share preview. */
export function useFileShareConversionPreview(
  request: Request,
  format: ShareFormat,
  canConvert: boolean,
  createWatermark: () => ExportWatermark,
) {
  const { watermark } = request;
  const { convert, surface } = useHtmlConversion(request.id);
  const [conversion, setConversion] = useState<{
    attempt: number;
    format: ShareFormat;
    watermark: string;
    artifacts: readonly HtmlConversionArtifact[];
    error?: unknown;
  }>();
  const [attempt, setAttempt] = useState(0);
  const convertFiles = useCallback(
    async (signature: ExportWatermark, signal: AbortSignal) => {
      const artifacts: HtmlConversionArtifact[] = [];
      for (const file of request.files) {
        const artifact = await convert(
          file,
          format === 'pptx' ? 'pptx' : 'image',
          signature,
          signal,
        );
        artifacts.push(artifact);
        if (artifacts.reduce((sum, item) => sum + item.pages.length, 0) > HTML_CONVERSION_MAX_PAGES)
          throw new DocumentExportError('size-limit');
      }
      return artifacts;
    },
    [convert, format, request.files],
  );
  useEffect(() => {
    if (format === 'original' || !canConvert) return;
    const controller = new AbortController();
    void retainShareOperation(
      request.id,
      (async () => {
        try {
          const artifacts = await convertFiles(createWatermark(), controller.signal);
          if (!controller.signal.aborted) setConversion({ attempt, format, watermark, artifacts });
        } catch (error) {
          if (!controller.signal.aborted)
            setConversion({ attempt, format, watermark, artifacts: [], error });
        }
      })(),
    );
    return () => controller.abort();
  }, [attempt, canConvert, convertFiles, createWatermark, format, request.id, watermark]);
  const current =
    conversion?.format === format &&
    conversion.watermark === watermark &&
    conversion.attempt === attempt
      ? conversion
      : undefined;
  const isConverting = format !== 'original' && !current;
  return {
    convertFiles,
    current,
    isConverting,
    surface,
    retry: () => setAttempt((value) => value + 1),
  };
}
