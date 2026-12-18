import { type FullscreenContentViewerLabels, useToast } from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewInstance } from 'react-native';

import { shareFile, shareTextFile, useSaveImagesToPhotos } from '@/frontend/appShell/fileExport';
import { captureViewToPng } from '@/frontend/utils/capturePng';
import { loggerService } from '@/shared/core/logger/LoggerService';

const logger = loggerService.withContext('FullscreenContent');

type ShareTextFallback = {
  filename: string;
  mediaType: string;
  text: string;
};

type UseFullscreenExportActionsOptions = {
  copyPrimaryLabel?: string;
  copyPrimarySuccessLabel?: string;
  csvText?: string;
  filenameBase: string;
  markdownText?: string;
  /** When true, Share delivers the text/HTML file directly instead of capturing a PNG first. */
  preferTextShare?: boolean;
  shareFallbackText?: ShareTextFallback;
};

/**
 * Shared Copy Markdown/CSV, Save image, and Share props for FullscreenContentViewer modals.
 */
export function useFullscreenExportActions({
  copyPrimaryLabel,
  copyPrimarySuccessLabel,
  csvText,
  filenameBase,
  markdownText,
  preferTextShare = false,
  shareFallbackText,
}: UseFullscreenExportActionsOptions) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const saveImagesToPhotos = useSaveImagesToPhotos();
  const stageRef = useRef<ViewInstance>(null);
  const captureReleaseRef = useRef<(() => void) | undefined>(undefined);
  const [isSavingImage, setIsSavingImage] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  const releaseTrackedCapture = useCallback(() => {
    const release = captureReleaseRef.current;
    captureReleaseRef.current = undefined;
    release?.();
  }, []);

  useEffect(() => releaseTrackedCapture, [releaseTrackedCapture]);

  const copyText = useCallback(
    (text: string, successLabel: string) => {
      void Clipboard.setStringAsync(text).then(
        (copied) => {
          if (copied === false) throw new Error('Clipboard write failed');
          toast.show({ label: successLabel, variant: 'success' });
        },
        () => {
          toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
        },
      );
    },
    [t, toast],
  );

  const onCopyMarkdown = useMemo(
    () =>
      markdownText
        ? () =>
            copyText(markdownText, copyPrimarySuccessLabel ?? t('chat.fullscreen.copiedMarkdown'))
        : undefined,
    [copyPrimarySuccessLabel, copyText, markdownText, t],
  );

  const onCopyCsv = useMemo(
    () => (csvText ? () => copyText(csvText, t('chat.fullscreen.copiedCsv')) : undefined),
    [copyText, csvText, t],
  );

  const onSaveImage = useCallback(() => {
    if (isSavingImage) return;
    setIsSavingImage(true);
    void saveImagesToPhotos(async (signal) => {
      const stage = stageRef.current;
      if (!stage || signal.aborted) return null;
      releaseTrackedCapture();
      const captured = await captureViewToPng(stageRef);
      if (signal.aborted || stageRef.current !== stage) {
        captured.release();
        return null;
      }
      captureReleaseRef.current = captured.release;
      return [{ uri: captured.uri }];
    })
      .catch((error) => logger.warn('Fullscreen image save failed', error as Error))
      .finally(() => setIsSavingImage(false));
  }, [isSavingImage, releaseTrackedCapture, saveImagesToPhotos]);

  const onShare = useCallback(() => {
    if (isSharing) return;
    setIsSharing(true);
    void (async () => {
      let captured: Awaited<ReturnType<typeof captureViewToPng>> | undefined;
      try {
        const stage = stageRef.current;
        if (stage && !(preferTextShare && shareFallbackText)) {
          try {
            captured = await captureViewToPng(stageRef);
          } catch (error) {
            if (!shareFallbackText) throw error;
          }
          if (stageRef.current !== stage) return;
        }
        // Once the system share sheet is invoked, cancellation must never start a second share.
        if (captured) {
          await shareFile(
            { filename: `${filenameBase}.png`, mediaType: 'image/png', uri: captured.uri },
            { watermark: { kind: 'none' } },
          );
        } else if (shareFallbackText) {
          await shareTextFile(async () => shareFallbackText);
        }
      } catch (error) {
        logger.warn('Fullscreen share failed', error as Error);
        toast.show({ label: t('chat.fullscreen.exportFailed'), variant: 'danger' });
      } finally {
        captured?.release();
        setIsSharing(false);
      }
    })();
  }, [filenameBase, isSharing, preferTextShare, shareFallbackText, t, toast]);

  const labels = useMemo<FullscreenContentViewerLabels>(
    () => ({
      close: t('common.close'),
      copyCsv: csvText ? t('chat.fullscreen.copyCsv') : undefined,
      copyMarkdown: markdownText
        ? (copyPrimaryLabel ?? t('chat.fullscreen.copyMarkdown'))
        : undefined,
      landscape: t('chat.fullscreen.landscape'),
      portrait: t('chat.fullscreen.portrait'),
      resetZoom: t('chat.fullscreen.resetZoom'),
      saveImage: t('chat.fullscreen.saveImage'),
      share: t('chat.fullscreen.share'),
    }),
    [copyPrimaryLabel, csvText, markdownText, t],
  );

  return {
    captureRef: stageRef,
    isSavingImage,
    isSharing,
    labels,
    onCopyCsv,
    onCopyMarkdown,
    onSaveImage,
    onShare,
  };
}
