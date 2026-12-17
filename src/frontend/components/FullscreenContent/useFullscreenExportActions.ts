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
  /** Label override for the primary copy button (defaults to Copy Markdown). */
  copyPrimaryLabel?: string;
  /** Toast override after the primary copy succeeds. */
  copyPrimarySuccessLabel?: string;
  csvText?: string;
  filenameBase: string;
  markdownText?: string;
  /** When true, Share delivers the text/HTML file directly instead of capturing a PNG first. */
  preferTextShare?: boolean;
  shareFallbackText?: ShareTextFallback;
};

/**
 * Shared Copy Markdown/CSV, Save image, and Share action handlers for fullscreen content modals.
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

  const onCopyMarkdown = useMemo(
    () =>
      markdownText
        ? () => {
            void Clipboard.setStringAsync(markdownText).then(
              (copied) => {
                if (copied === false) throw new Error('Clipboard write failed');
                toast.show({
                  label: copyPrimarySuccessLabel ?? t('chat.fullscreen.copiedMarkdown'),
                  variant: 'success',
                });
              },
              () => {
                toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
              },
            );
          }
        : undefined,
    [copyPrimarySuccessLabel, markdownText, t, toast],
  );

  const onCopyCsv = useMemo(
    () =>
      csvText
        ? () => {
            void Clipboard.setStringAsync(csvText).then(
              (copied) => {
                if (copied === false) throw new Error('Clipboard write failed');
                toast.show({ label: t('chat.fullscreen.copiedCsv'), variant: 'success' });
              },
              () => {
                toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
              },
            );
          }
        : undefined,
    [csvText, t, toast],
  );

  const onSaveImage = useCallback(() => {
    if (isSavingImage) return;
    setIsSavingImage(true);
    void saveImagesToPhotos(async () => {
      if (!stageRef.current) return null;
      releaseTrackedCapture();
      const captured = await captureViewToPng(stageRef);
      captureReleaseRef.current = captured.release;
      return [{ uri: captured.uri }];
    })
      .catch((error) => {
        logger.warn('Fullscreen image save failed', error as Error);
      })
      .finally(() => {
        setIsSavingImage(false);
      });
  }, [isSavingImage, releaseTrackedCapture, saveImagesToPhotos]);

  const onShare = useCallback(() => {
    if (isSharing) return;
    setIsSharing(true);
    void (async () => {
      try {
        if (preferTextShare && shareFallbackText) {
          await shareTextFile(async () => shareFallbackText);
          return;
        }
        if (stageRef.current) {
          const captured = await captureViewToPng(stageRef);
          try {
            await shareFile(
              {
                filename: `${filenameBase}.png`,
                mediaType: 'image/png',
                uri: captured.uri,
              },
              { watermark: { kind: 'none' } },
            );
            return;
          } finally {
            captured.release();
          }
        }
        if (shareFallbackText) {
          await shareTextFile(async () => shareFallbackText);
        }
      } catch (error) {
        logger.warn('Fullscreen share failed', error as Error);
        toast.show({ label: t('chat.fullscreen.exportFailed'), variant: 'danger' });
      } finally {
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
    isSavingImage,
    isSharing,
    labels,
    onCopyCsv,
    onCopyMarkdown,
    onSaveImage,
    onShare,
    stageRef,
  };
}
