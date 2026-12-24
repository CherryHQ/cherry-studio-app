import type { Translate } from '@/frontend/i18n';
import type { MiniAppInstallDisposition, MiniAppPermissionLeaf } from '@/shared/miniApp';

export function formatMiniAppPermissionLabel(leaf: MiniAppPermissionLeaf, t: Translate): string {
  switch (leaf) {
    case 'db.read':
      return t('miniApps.permissions.dbRead');
    case 'db.write':
      return t('miniApps.permissions.dbWrite');
    case 'media.pickImage':
      return t('miniApps.permissions.mediaPickImage');
    case 'media.takePhoto':
      return t('miniApps.permissions.mediaTakePhoto');
    case 'media.pickFile':
      return t('miniApps.permissions.mediaPickFile');
    case 'voice.speak':
      return t('miniApps.permissions.voiceSpeak');
    case 'voice.dictate':
      return t('miniApps.permissions.voiceDictate');
    case 'voice.transcribe':
      return t('miniApps.permissions.voiceTranscribe');
    case 'host.webSearch':
      return t('miniApps.permissions.hostWebSearch');
    case 'host.webFetch':
      return t('miniApps.permissions.hostWebFetch');
    case 'host.translate':
      return t('miniApps.permissions.hostTranslate');
    case 'host.generateImage':
      return t('miniApps.permissions.hostGenerateImage');
    case 'host.mcp':
      return t('miniApps.permissions.hostMcp');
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
  t: Translate,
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
