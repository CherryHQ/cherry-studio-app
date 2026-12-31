import { FileDownloadError } from '@/backend/services/download';
import { BackupError } from '@/shared/contracts/backup';
import { RuntimePluginError, type RuntimeCatalogEntry } from '@/shared/contracts/runtimePlugins';

import { RuntimePlanError, type RuntimeRelease } from './catalog';

export function describeRelease(release: RuntimeRelease): RuntimeCatalogEntry {
  const { id, version, publisher, license, conflicts } = release;
  const shared = { id, version, publisher, license, conflicts };
  if (release.kind === 'tool') return { ...shared, kind: 'tool', requires: release.requires };
  const { architecture, libc, kernelAbi } = release;
  return { ...shared, kind: 'linux', architecture, libc, kernelAbi };
}

/** Never forward private file paths, native exceptions or catalog payloads to the page. */
export function pluginFailure(error: unknown) {
  if (error instanceof RuntimePluginError) return error;
  if (error instanceof RuntimePlanError) {
    const { code } = error;
    return new RuntimePluginError(
      code === 'incompatible' || code === 'conflict' || code === 'missing' ? code : 'invalid',
    );
  }
  if (error instanceof FileDownloadError) {
    if (error.reason === 'disk-space') return new RuntimePluginError('disk-space');
    return new RuntimePluginError(error.code === 'invalid-request' ? 'invalid' : error.code);
  }
  if (error instanceof BackupError && error.code === 'busy') return new RuntimePluginError('busy');
  return new RuntimePluginError('failed');
}
