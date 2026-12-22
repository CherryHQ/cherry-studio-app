import type { TFunction } from 'i18next';

import type { MiniAppInstallDisposition, MiniAppPermissionLeaf } from '@/shared/miniApp';

export function formatMiniAppPermissionLabel(leaf: MiniAppPermissionLeaf, t: TFunction): string {
  switch (leaf) {
    case 'ai.chat':
      return t('miniApps.permissions.aiChat');
    case 'storage.get':
      return t('miniApps.permissions.storageGet');
    case 'storage.set':
      return t('miniApps.permissions.storageSet');
    case 'storage.delete':
      return t('miniApps.permissions.storageDelete');
    case 'storage.keys':
      return t('miniApps.permissions.storageKeys');
    case 'file.save':
      return t('miniApps.permissions.fileSave');
    case 'file.load':
      return t('miniApps.permissions.fileLoad');
    case 'file.list':
      return t('miniApps.permissions.fileList');
    case 'file.delete':
      return t('miniApps.permissions.fileDelete');
    case 'file.export':
      return t('miniApps.permissions.fileExport');
    case 'notification.show':
      return t('miniApps.permissions.notificationShow');
    case 'network.fetch':
      return t('miniApps.permissions.networkFetch');
    case 'clipboard.read':
      return t('miniApps.permissions.clipboardRead');
    case 'clipboard.write':
      return t('miniApps.permissions.clipboardWrite');
  }
}

export function formatMiniAppDisposition(
  disposition: MiniAppInstallDisposition | undefined,
  t: TFunction,
): string {
  switch (disposition) {
    case 'upgrade':
      return t('miniApps.install.upgrade');
    case 'reinstall':
      return t('miniApps.install.reinstall');
    case 'downgrade':
      return t('miniApps.install.downgrade');
    default:
      return t('miniApps.install.confirm');
  }
}
