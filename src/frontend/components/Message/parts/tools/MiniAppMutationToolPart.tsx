import { isMiniAppProtocolError } from '@cherrystudio/mini-apps';
import { TaskCard, useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MiniAppBadge } from '@/frontend/components/MiniAppBadge';
import { useMiniAppActions, useMiniAppMutationsLog } from '@/frontend/hooks/miniApps';
import {
  MiniAppMutationToolResultSchema,
  type MiniAppMutationToolResult,
} from '@/shared/contracts/miniApps';

import { GenericToolPart } from './GenericToolPart';
import type { ToolPartDetailProps } from './toolPartState';

/** Native chat receipt for `miniapp_mutate` with one-tap undo and direct Mini App launch. */
export function MiniAppMutationToolPart(detailProps: ToolPartDetailProps) {
  const { part } = detailProps;
  const result =
    part.state === 'output-available'
      ? MiniAppMutationToolResultSchema.safeParse(part.output)
      : undefined;
  if (!result?.success) return <GenericToolPart {...detailProps} />;

  return <MiniAppMutationReceiptCard receipt={result.data} />;
}

function MiniAppMutationReceiptCard({ receipt }: { receipt: MiniAppMutationToolResult }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const actions = useMiniAppActions();
  const [localUndone, setLocalUndone] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);

  const mutationsQuery = useMiniAppMutationsLog(receipt.appId, Boolean(receipt.mutationId));
  const persistedUndone = Boolean(
    receipt.mutationId &&
    mutationsQuery.data?.some(
      (entry) => entry.id === receipt.mutationId && entry.undoneAt !== null,
    ),
  );
  const isUndone = localUndone || persistedUndone;
  const canUndo = Boolean(receipt.undoable && receipt.mutationId && !isUndone && !isUndoing);

  const openApp = useCallback(() => {
    router.push({ pathname: '/mini-apps/[appId]', params: { appId: receipt.appId } });
  }, [receipt.appId, router]);

  const handleUndo = useCallback(async () => {
    if (!canUndo || !receipt.mutationId) return;
    setIsUndoing(true);
    try {
      const outcome = await actions.undoMutation(receipt.appId, receipt.mutationId, 'user');
      if (outcome.undone) {
        setLocalUndone(true);
        toast.show({ label: t('miniApps.history.undoneToast'), variant: 'success' });
      }
    } catch (error) {
      if (isMiniAppProtocolError(error) && error.code === 'already_undone') {
        setLocalUndone(true);
        return;
      }
      toast.show({
        label: error instanceof Error ? error.message : t('miniApps.history.undoFailed'),
        variant: 'danger',
      });
    } finally {
      setIsUndoing(false);
    }
  }, [actions, canUndo, receipt.appId, receipt.mutationId, t, toast]);

  const metadata = receipt.table
    ? t('miniApps.receipt.tableMeta', { table: receipt.table })
    : receipt.key
      ? t('miniApps.receipt.kvMeta', { key: receipt.key })
      : t('miniApps.receipt.updatedMeta');

  return (
    <TaskCard.Result
      testID="mini-app-mutation-receipt"
      renderAvatar={(size) => (
        <MiniAppBadge
          icon={receipt.appIcon}
          size={Math.max(18, Math.round(size * 0.65))}
          tone={receipt.appTone}
        />
      )}
      title={receipt.appName}
      status={t(isUndone ? 'miniApps.receipt.undone' : 'miniApps.receipt.saved')}
      summary={receipt.summary}
      metadata={metadata}
      edit={
        canUndo
          ? {
              label: t('miniApps.history.undoAction'),
              onPress: () => void handleUndo(),
              testID: 'mini-app-receipt-undo-button',
            }
          : {
              label: t('miniApps.actions.open'),
              onPress: openApp,
              testID: 'mini-app-receipt-open-secondary',
            }
      }
      primary={
        canUndo
          ? {
              label: t('miniApps.actions.open'),
              accessibilityLabel: t('miniApps.receipt.openAccessibility', {
                name: receipt.appName,
              }),
              onPress: openApp,
              testID: 'mini-app-receipt-open-button',
            }
          : undefined
      }
    />
  );
}
