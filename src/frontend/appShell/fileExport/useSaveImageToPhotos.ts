import { useAlert, useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import * as MediaLibrary from 'expo-media-library';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { canRequestDevicePermission, canUseDevicePermission } from '@/shared/contracts';

import {
  buildPhotoSaveFailureLog,
  classifyPhotoUri,
  normalizePhotoSaveUri,
  PhotoSaveError,
  type PhotoUriKind,
  type SavePhotoStage,
} from './photoSaveDiagnostics';

const logger = loggerService.withContext('SaveImageToPhotos');

/** Shared add-only Photos permission flow for generated and managed images. */
export function useSaveImageToPhotos({ uri }: { uri: string }) {
  const save = useSaveImagesToPhotos();
  return useCallback(() => save(async () => [{ uri }]), [save, uri]);
}

export function useSaveImagesToPhotos() {
  const { t } = useTranslation();
  const permissions = useBackendModule('permissions');
  const { toast } = useToast();
  const { alert } = useAlert();
  const saving = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      saving.current?.abort();
    };
  }, []);

  const saveToPhotos = useCallback(
    async (read: ReadImages) => {
      if (saving.current || !mounted.current) return;
      const controller = new AbortController();
      saving.current = controller;
      let stage: SavePhotoStage = 'wait-active';
      let uriKind: PhotoUriKind | undefined;
      let imageCount: number | undefined;
      let imageIndex: number | undefined;
      try {
        // A system permission promise can settle before the foreground event arrives.
        if (AppState.currentState !== 'active') {
          await new Promise<void>((resolve, reject) => {
            const abort = () => {
              subscription.remove();
              reject(controller.signal.reason);
            };
            const subscription = AppState.addEventListener('change', (state) => {
              if (state !== 'active') return;
              subscription.remove();
              controller.signal.removeEventListener('abort', abort);
              resolve();
            });
            controller.signal.addEventListener('abort', abort, { once: true });
          });
        }
        controller.signal.throwIfAborted();
        stage = 'read';
        const images = await read(controller.signal);
        if (images === null) return;
        stage = 'validate-uri';
        imageCount = images.length;
        if (images.length === 0) {
          throw new PhotoSaveError('empty-images', 'No images to save.');
        }
        for (const [index, image] of images.entries()) {
          controller.signal.throwIfAborted();
          imageIndex = index;
          stage = 'validate-uri';
          uriKind = classifyPhotoUri(image.uri);
          const normalized = normalizePhotoSaveUri(image.uri);
          stage = 'create-asset';
          await MediaLibrary.Asset.create(normalized.uri);
        }
        controller.signal.throwIfAborted();
        toast.show({ label: t('imageActions.saved'), variant: 'success' });
      } catch (error) {
        if (!controller.signal.aborted) {
          const failure = buildPhotoSaveFailureLog(error, {
            stage,
            uriKind,
            imageCount,
            imageIndex,
          });
          logger.error('Failed to save image to Photos', failure.error, failure.metadata);
          toast.show({ label: t('imageActions.saveFailed'), variant: 'danger' });
        }
      } finally {
        if (saving.current === controller) saving.current = undefined;
      }
    },
    [t, toast],
  );

  const showOpenSettingsAlert = useCallback(() => {
    alert.confirm({
      confirmLabel: t('settings.permissions.openSystemSettings'),
      description: t('imageActions.savePermissionDenied'),
      onConfirm: () =>
        permissions.openSystemSettings('photos').catch((error) => {
          const failure = buildPhotoSaveFailureLog(error, { stage: 'open-settings' });
          logger.warn('Failed to open photo library settings', failure.error, failure.metadata);
          toast.show({ label: t('imageActions.openSettingsFailed'), variant: 'danger' });
        }),
      title: t('settings.permissions.accessRequired'),
    });
  }, [alert, permissions, t, toast]);

  const requestPhotoAccessAndSave = useCallback(
    async (read: ReadImages) => {
      if (!mounted.current) return;
      try {
        const statuses = await permissions.request(['photos.write']);
        if (!mounted.current) return;
        const permission = statuses['photos.write'];
        if (canUseDevicePermission('photos.write', permission)) {
          await saveToPhotos(read);
        } else if (permission?.state === 'denied' && !permission.canAskAgain) {
          showOpenSettingsAlert();
        } else {
          toast.show({ label: t('imageActions.saveAccessDenied'), variant: 'danger' });
        }
      } catch (error) {
        if (mounted.current) {
          const failure = buildPhotoSaveFailureLog(error, { stage: 'permission-request' });
          logger.error('Failed to request photo save permission', failure.error, failure.metadata);
          toast.show({ label: t('imageActions.saveFailed'), variant: 'danger' });
        }
      }
    },
    [permissions, saveToPhotos, showOpenSettingsAlert, t, toast],
  );

  const download = useCallback(
    async (read: ReadImages) => {
      if (!mounted.current) return;
      try {
        // Write-only (add-only) access is enough to save; the legacy
        // saveToLibraryAsync throws in SDK 57, so use the class-based Asset.create.
        const statuses = await permissions.getStatuses(['photos.write']);
        if (!mounted.current) return;
        const permission = statuses['photos.write'];
        if (canUseDevicePermission('photos.write', permission)) {
          await saveToPhotos(read);
        } else if (canRequestDevicePermission(permission)) {
          alert.confirm({
            confirmLabel: t('settings.permissions.action.request'),
            description: t('imageActions.savePermissionDenied'),
            onConfirm: () => requestPhotoAccessAndSave(read),
            title: t('settings.permissions.accessRequired'),
          });
        } else if (permission?.state === 'denied') {
          showOpenSettingsAlert();
        } else {
          logger.warn('Photo library write permission unavailable', {
            operation: 'saveToPhotos',
            stage: 'permission-check',
            platform: Platform.OS,
            platformVersion: Platform.Version,
            permissionState: permission?.state ?? 'missing',
            ...(permission && 'reason' in permission && permission.reason
              ? { permissionReason: permission.reason }
              : {}),
          });
          toast.show({ label: t('imageActions.saveFailed'), variant: 'danger' });
        }
      } catch (error) {
        if (mounted.current) {
          const failure = buildPhotoSaveFailureLog(error, { stage: 'permission-check' });
          logger.error('Failed to check photo save permission', failure.error, failure.metadata);
          toast.show({ label: t('imageActions.saveFailed'), variant: 'danger' });
        }
      }
    },
    [alert, permissions, requestPhotoAccessAndSave, saveToPhotos, showOpenSettingsAlert, t, toast],
  );

  return download;
}

/** A null result skips the save and its feedback when the caller no longer owns delivery. */
type ReadImages = (signal: AbortSignal) => Promise<readonly { uri: string }[] | null>;
