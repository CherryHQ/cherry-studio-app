import { useAlert, useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import * as MediaLibrary from 'expo-media-library';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { canRequestDevicePermission, canUseDevicePermission } from '@/shared/contracts';
import { diagnosticIdentifier } from '@/shared/utils/diagnosticIdentifier';

const logger = loggerService.withContext('SaveImageToPhotos', { operation: 'saveToPhotos' });
const SAVE_FAILED = 'Failed to save image to Photos';

function photoSaveErrorMetadata(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  return {
    code: diagnosticIdentifier(typeof code === 'number' ? String(code) : code),
    name: error instanceof Error ? diagnosticIdentifier(error.name) : undefined,
  };
}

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
      const { signal } = controller;
      saving.current = controller;
      let phase: 'prepare' | 'create_asset' = 'prepare';
      try {
        // A system permission promise can settle before the foreground event arrives.
        if (AppState.currentState !== 'active') {
          await new Promise<void>((resolve) => {
            const finish = () => {
              subscription.remove();
              signal.removeEventListener('abort', finish);
              resolve();
            };
            const subscription = AppState.addEventListener('change', (state) => {
              if (state === 'active') finish();
            });
            signal.addEventListener('abort', finish, { once: true });
          });
        }
        if (signal.aborted) return;
        const images = await read(signal);
        if (images === null || signal.aborted) return;
        if (images.length === 0) {
          logger.error(SAVE_FAILED, { phase, code: 'empty-images' });
          toast.show({ label: t('imageActions.saveFailed'), variant: 'danger' });
          return;
        }
        phase = 'create_asset';
        for (const { uri } of images) {
          await MediaLibrary.Asset.create(uri);
          if (signal.aborted) return;
        }
        toast.show({ label: t('imageActions.saved'), variant: 'success' });
      } catch (error) {
        logger.error(SAVE_FAILED, { phase, ...photoSaveErrorMetadata(error) });
        if (!signal.aborted) {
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
          logger.warn(SAVE_FAILED, { phase: 'open_settings', ...photoSaveErrorMetadata(error) });
          if (mounted.current) {
            toast.show({ label: t('imageActions.openSettingsFailed'), variant: 'danger' });
          }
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
        logger.error(SAVE_FAILED, {
          phase: 'permission_request',
          ...photoSaveErrorMetadata(error),
        });
        if (mounted.current) {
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
          logger.warn(SAVE_FAILED, { phase: 'download', code: permission?.state });
          toast.show({ label: t('imageActions.saveFailed'), variant: 'danger' });
        }
      } catch (error) {
        logger.error(SAVE_FAILED, { phase: 'download', ...photoSaveErrorMetadata(error) });
        if (mounted.current) {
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
