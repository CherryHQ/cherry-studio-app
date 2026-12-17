import {
  Badge,
  BottomSheet,
  Button,
  ContentState,
  Section,
  SheetContent,
  Tabs,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, StateRegion } from '@cherrystudio/ui/layout';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMiniAppActions, useMiniAppMutationsLog } from '@/frontend/hooks/miniApps';
import { miniAppErrorMessage, miniAppMutationSummary } from '@/frontend/utils/miniAppFeedback';
import type { MiniAppActor, MiniAppVersionSummary } from '@/shared/miniApps';

export type MiniAppHistorySheetProps = {
  open: boolean;
  appId: string;
  currentVersion: number;
  versions: readonly MiniAppVersionSummary[];
  onClose: () => void;
};

function formatTimestamp(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return String(timestamp);
  }
}

const ACTOR_LABEL_KEYS: Readonly<Record<MiniAppActor, string>> = {
  app: 'miniApps.history.actorApp',
  agent: 'miniApps.history.actorAgent',
  user: 'miniApps.history.actorUser',
};

/** Dual-tab sheet exposing retained HTML version snapshots (last 10) and reversible data mutations. */
export function MiniAppHistorySheet({
  appId,
  currentVersion,
  onClose,
  open,
  versions,
}: MiniAppHistorySheetProps) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const { toast } = useToast();
  const actions = useMiniAppActions();
  const [tab, setTab] = useState<'versions' | 'data'>('versions');
  const [busyId, setBusyId] = useState<string | null>(null);
  const mutationsQuery = useMiniAppMutationsLog(appId, open && tab === 'data');

  const handleRestoreVersion = useCallback(
    (version: MiniAppVersionSummary) => {
      alert.confirm({
        title: t('miniApps.history.restoreConfirmTitle', { version: version.version }),
        description: t('miniApps.history.restoreConfirmDescription'),
        confirmLabel: t('miniApps.history.restoreAction'),
        onConfirm: () => {
          setBusyId(version.id);
          void actions
            .restoreVersion(appId, version.version)
            .then((restored) => {
              toast.show({
                label: t('miniApps.history.restoredToast', {
                  from: version.version,
                  to: restored.currentVersion,
                }),
                variant: 'success',
              });
              onClose();
            })
            .catch((error: unknown) => {
              toast.show({
                label: miniAppErrorMessage(t, error, t('miniApps.history.restoreFailed')),
                variant: 'danger',
              });
            })
            .finally(() => setBusyId(null));
        },
      });
    },
    [actions, alert, appId, onClose, t, toast],
  );

  const handleUndoMutation = useCallback(
    async (mutationId: string) => {
      if (busyId) return;
      setBusyId(mutationId);
      try {
        const result = await actions.undoMutation(appId, mutationId, 'user');
        if (result.undone) {
          toast.show({
            label: t('miniApps.history.undoneToast'),
            variant: 'success',
          });
        }
      } catch (error) {
        toast.show({
          label: miniAppErrorMessage(t, error, t('miniApps.history.undoFailed')),
          variant: 'danger',
        });
      } finally {
        setBusyId(null);
      }
    },
    [actions, appId, busyId, t, toast],
  );

  if (!open) return null;

  const mutations = mutationsQuery.data ?? [];
  const latestActiveId = mutations.find((entry) => entry.undoneAt === null)?.id;

  return (
    <BottomSheet
      onClose={onClose}
      open
      size="large"
      testID="mini-app-history-sheet"
      title={t('miniApps.history.title')}
    >
      <SheetContent layout="sections">
        <ContentStack gap="group">
          <Tabs
            accessibilityLabel={t('miniApps.history.tabsLabel')}
            items={[
              {
                value: 'versions',
                label: t('miniApps.history.versionsTab'),
                testID: 'mini-app-history-tab-versions',
              },
              {
                value: 'data',
                label: t('miniApps.history.dataTab'),
                testID: 'mini-app-history-tab-data',
              },
            ]}
            onValueChange={setTab}
            value={tab}
          />

          {tab === 'versions' ? (
            <ContentStack gap="compact">
              <Typography.Description>{t('miniApps.history.versionsNote')}</Typography.Description>
              <Section variant="plain">
                {versions.map((entry) => {
                  const isCurrent = entry.version === currentVersion;
                  const meta = entry.restoredFromVersion
                    ? `${t('miniApps.history.restoredFrom', { version: entry.restoredFromVersion })} · ${formatTimestamp(entry.createdAt)}`
                    : formatTimestamp(entry.createdAt);
                  const versionLabel = isCurrent
                    ? entry.summary ||
                      t('miniApps.history.versionLabel', { version: entry.version })
                    : entry.summary
                      ? `v${entry.version} · ${entry.summary}`
                      : t('miniApps.history.versionLabel', { version: entry.version });
                  return (
                    <Section.IdentityItem
                      key={entry.id}
                      description={meta}
                      inset="none"
                      label={versionLabel}
                      labelAccessory={
                        isCurrent ? (
                          <Badge
                            label={t('miniApps.history.currentVersion', { version: entry.version })}
                            tone="neutral"
                          />
                        ) : undefined
                      }
                      trailing={
                        isCurrent ? undefined : (
                          <Button
                            disabled={busyId !== null}
                            onPress={() => handleRestoreVersion(entry)}
                            shape="pill"
                            size="sm"
                            testID={`mini-app-restore-v${entry.version}`}
                            variant="secondary"
                          >
                            {t('miniApps.history.restoreAction')}
                          </Button>
                        )
                      }
                    />
                  );
                })}
              </Section>
            </ContentStack>
          ) : mutationsQuery.isPending ? (
            <StateRegion placement="center" spacing="panel">
              <ContentState.Loading title={t('miniApps.loading')} />
            </StateRegion>
          ) : mutationsQuery.isError ? (
            <ContentState.Error
              title={miniAppErrorMessage(t, mutationsQuery.error, t('miniApps.loadFailed'))}
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void mutationsQuery.refetch(),
              }}
            />
          ) : mutations.length === 0 ? (
            <StateRegion placement="center" spacing="panel">
              <ContentState.Empty
                description={t('miniApps.history.dataEmptyDescription')}
                title={t('miniApps.history.dataEmptyTitle')}
              />
            </StateRegion>
          ) : (
            <Section variant="plain">
              {mutations.map((entry) => {
                const isUndone = entry.undoneAt !== null;
                return (
                  <Section.IdentityItem
                    key={entry.id}
                    description={`${t(ACTOR_LABEL_KEYS[entry.actor])} · ${formatTimestamp(entry.createdAt)}`}
                    inset="none"
                    label={
                      entry.summary ||
                      miniAppMutationSummary(
                        t,
                        entry.op.kind,
                        'key' in entry.op ? entry.op.key : entry.op.table,
                      )
                    }
                    labelAccessory={
                      isUndone ? (
                        <Badge label={t('miniApps.history.undoneBadge')} tone="neutral" />
                      ) : undefined
                    }
                    trailing={
                      entry.id !== latestActiveId ? undefined : (
                        <Button
                          disabled={busyId !== null}
                          onPress={() => void handleUndoMutation(entry.id)}
                          shape="pill"
                          size="sm"
                          testID={`mini-app-undo-${entry.id}`}
                          variant="secondary"
                        >
                          {t('miniApps.history.undoAction')}
                        </Button>
                      )
                    }
                  />
                );
              })}
            </Section>
          )}
        </ContentStack>
      </SheetContent>
    </BottomSheet>
  );
}
