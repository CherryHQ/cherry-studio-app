import type { TFunction } from 'i18next';

import { isMiniAppProtocolError, type MiniAppMutationOp } from '@/shared/miniApps';

const SUMMARY_KEYS = {
  'kv.set': 'miniApps.history.keySet',
  'kv.delete': 'miniApps.history.keyDeleted',
  'table.insert': 'miniApps.history.rowInserted',
  'table.update': 'miniApps.history.rowUpdated',
  'table.delete': 'miniApps.history.rowDeleted',
  'table.clear': 'miniApps.history.tableCleared',
} as const;

export function miniAppMutationSummary(
  t: TFunction,
  kind: MiniAppMutationOp['kind'],
  target: string | undefined,
) {
  return target ? t(SUMMARY_KEYS[kind], { target }) : t('miniApps.receipt.updatedMeta');
}

export function miniAppErrorMessage(t: TFunction, error: unknown, fallback: string) {
  if (isMiniAppProtocolError(error)) {
    if (error.code === 'corrupt_storage') return t('miniApps.storage.corrupt');
    if (error.code === 'unsupported_schema') return t('miniApps.storage.unsupported');
  }
  return fallback;
}
