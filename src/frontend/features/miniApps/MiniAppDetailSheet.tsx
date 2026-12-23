import {
  Badge,
  BottomSheet,
  Button,
  Dialog,
  Section,
  SheetContent,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  useNavigationShellActions,
  useNavigationShellLayout,
} from '@/frontend/appShell/navigationShell/state';
import { formatMiniAppPermissionLabel, MiniAppIcon } from '@/frontend/components/MiniApp';
import { ModelPickerDrawer } from '@/frontend/components/ModelPicker';
import { useBackendModule } from '@/frontend/data';
import { useMiniAppUsage } from '@/frontend/hooks/miniApps';
import { formatByteSize } from '@/frontend/utils/skillFeedback';
import { toMiniAppDockTabId } from '@/shared/data/preference/preferenceSchema';
import {
  resolveLocalizedText,
  type MiniAppModelSlot,
  type MiniAppPermissionLeaf,
  type MiniAppRecord,
} from '@/shared/miniApp';

type MiniAppDetailSheetProps = {
  open: boolean;
  app: MiniAppRecord | null;
  onClose: () => void;
  onOpenApp?: (appId: string) => void;
  onUninstalled?: (appId: string) => void;
};

export function MiniAppDetailSheet({
  open,
  app,
  onClose,
  onOpenApp,
  onUninstalled,
}: MiniAppDetailSheetProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const { toast } = useToast();
  const miniApps = useBackendModule('miniApps');
  const { pinnedTabs } = useNavigationShellLayout();
  const { pinTabToDock, unpinTabFromDock } = useNavigationShellActions();
  const usageQuery = useMiniAppUsage(app?.id, open && Boolean(app));

  const [pickingSlot, setPickingSlot] = useState<MiniAppModelSlot | null>(null);
  const [confirmAction, setConfirmAction] = useState<'clear-data' | 'uninstall' | null>(null);
  const [busy, setBusy] = useState(false);

  if (!app) {
    return (
      <BottomSheet onClose={onClose} open={false} size="large" title={t('miniApps.detail.title')}>
        <SheetContent layout="sections">{null}</SheetContent>
      </BottomSheet>
    );
  }

  const appName = resolveLocalizedText(app.manifest.name, locale) || app.id;
  const appDescription = resolveLocalizedText(app.manifest.description, locale);
  const grantedSet = new Set<MiniAppPermissionLeaf>(app.grantedPermissions);
  const usage = usageQuery.data;
  const dockTabId = toMiniAppDockTabId(app.id);
  const isPinnedToDock = pinnedTabs.includes(dockTabId);

  const handleToggleDockPin = () => {
    if (isPinnedToDock) {
      unpinTabFromDock(dockTabId);
    } else {
      pinTabToDock(dockTabId);
    }
  };

  const handleTogglePin = async () => {
    setBusy(true);
    try {
      await miniApps.setPinned(app.id, !app.pinned);
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePermission = async (leaf: MiniAppPermissionLeaf, enabled: boolean) => {
    try {
      await miniApps.setPermission(app.id, leaf, enabled);
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    }
  };

  const handleSelectSlotModel = async (slot: MiniAppModelSlot, modelId: string | null) => {
    setPickingSlot(null);
    try {
      await miniApps.updateModelSlots(
        app.id,
        slot === 'default' ? { defaultModelId: modelId } : { quickModelId: modelId },
      );
      toast.show({ label: t('miniApps.detail.modelUpdated'), variant: 'success' });
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    }
  };

  const handleExport = async () => {
    setBusy(true);
    try {
      const exported = await miniApps.exportPackage(app.id);
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        toast.show({ label: t('miniApps.detail.exportUnavailable'), variant: 'warning' });
        return;
      }
      await Sharing.shareAsync(exported.uri, { dialogTitle: exported.filename });
    } catch {
      toast.show({ label: t('miniApps.error.exportFailed'), variant: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDestructive = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (!action) return;
    setBusy(true);
    try {
      if (action === 'clear-data') {
        await miniApps.clearData(app.id);
        void usageQuery.refetch();
        toast.show({ label: t('miniApps.detail.dataCleared'), variant: 'success' });
      } else {
        await miniApps.uninstall(app.id);
        if (isPinnedToDock) {
          unpinTabFromDock(dockTabId);
        }
        onClose();
        onUninstalled?.(app.id);
        toast.show({ label: t('miniApps.detail.uninstalled'), variant: 'success' });
      }
    } catch {
      toast.show({ label: t('miniApps.error.actionFailed'), variant: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <BottomSheet
        bodyInset="none"
        closeAction={{ accessibilityLabel: t('common.close') }}
        onClose={onClose}
        open={open}
        size="large"
        testID="miniapp-detail-sheet"
        title={appName}
      >
        <SheetContent layout="sections">
          <Inline align="center" gap="item">
            <MiniAppIcon iconDataUrl={app.iconDataUrl} name={appName} variant="header" />
            <ContentStack gap="compact" size="remaining">
              <Inline align="center" gap="compact" wrap>
                <Badge label={`v${app.manifest.version}`} />
                {app.pinned ? <Badge label={t('miniApps.detail.pinned')} tone="positive" /> : null}
                {isPinnedToDock ? (
                  <Badge label={t('miniApps.detail.pinnedToDock')} tone="positive" />
                ) : null}
              </Inline>
              <Typography.Caption format="code">{app.id}</Typography.Caption>
              {appDescription ? (
                <Typography.Description>{appDescription}</Typography.Description>
              ) : null}
            </ContentStack>
          </Inline>

          <Inline gap="compact" wrap>
            {onOpenApp ? (
              <Button
                disabled={busy}
                onPress={() => {
                  onClose();
                  onOpenApp(app.id);
                }}
              >
                {t('miniApps.detail.open')}
              </Button>
            ) : null}
            <Button disabled={busy} onPress={() => void handleTogglePin()} variant="secondary">
              {app.pinned ? t('miniApps.detail.unpin') : t('miniApps.detail.pin')}
            </Button>
            <Button
              disabled={busy}
              onPress={handleToggleDockPin}
              testID="miniapp-detail-dock-pin"
              variant="secondary"
            >
              {isPinnedToDock ? t('miniApps.detail.unpinFromDock') : t('miniApps.detail.pinToDock')}
            </Button>
            <Button disabled={busy} onPress={() => void handleExport()} variant="secondary">
              {t('miniApps.detail.export')}
            </Button>
          </Inline>

          {grantedSet.has('ai.chat') ? (
            <Section title={t('miniApps.detail.aiModelsTitle')}>
              <Section.SelectItem
                description={t('miniApps.detail.defaultSlotDescription')}
                label={t('miniApps.detail.defaultSlot')}
                onPress={() => setPickingSlot('default')}
                value={app.modelSlots.defaultModelId ?? t('miniApps.detail.followDefault')}
              />
              <Section.SelectItem
                description={t('miniApps.detail.quickSlotDescription')}
                label={t('miniApps.detail.quickSlot')}
                onPress={() => setPickingSlot('quick')}
                value={app.modelSlots.quickModelId ?? t('miniApps.detail.followQuick')}
              />
              {app.modelSlots.defaultModelId || app.modelSlots.quickModelId ? (
                <Section.Item
                  label={t('miniApps.detail.resetModelSlots')}
                  onPress={() =>
                    void miniApps
                      .updateModelSlots(app.id, {
                        defaultModelId: null,
                        quickModelId: null,
                      })
                      .then(
                        () =>
                          toast.show({
                            label: t('miniApps.detail.modelUpdated'),
                            variant: 'success',
                          }),
                        () =>
                          toast.show({
                            label: t('miniApps.error.actionFailed'),
                            variant: 'danger',
                          }),
                      )
                  }
                />
              ) : null}
            </Section>
          ) : null}

          {[
            { title: t('miniApps.permissions.requiredTitle'), leaves: app.requiredPermissions },
            { title: t('miniApps.permissions.optionalTitle'), leaves: app.optionalPermissions },
          ].map(({ title, leaves }) =>
            leaves.length ? (
              <Section key={title} title={title}>
                {leaves.map((leaf) => (
                  <Section.SwitchItem
                    key={leaf}
                    description={leaf}
                    label={formatMiniAppPermissionLabel(leaf, t)}
                    onValueChange={(value) => void handleTogglePermission(leaf, value)}
                    value={grantedSet.has(leaf)}
                  />
                ))}
              </Section>
            ) : null,
          )}

          {app.networkHosts.length > 0 ? (
            <Section title={t('miniApps.permissions.networkHostsTitle')}>
              {app.networkHosts.map((host) => (
                <Section.Item key={host} label={host} />
              ))}
            </Section>
          ) : null}

          <Section title={t('miniApps.detail.storageTitle')}>
            <Section.Item
              description={
                usage
                  ? t('miniApps.detail.storageSummary', {
                      kvSize: formatByteSize(usage.storageBytes, locale),
                      kvCount: usage.storageCount,
                      recordSize: formatByteSize(usage.recordBytes, locale),
                      recordCount: usage.recordCount,
                      fileSize: formatByteSize(usage.fileBytes, locale),
                      fileCount: usage.fileCount,
                    })
                  : t('miniApps.runner.loading')
              }
              label={t('miniApps.detail.localData')}
            />
            <Section.Item
              destructive
              disabled={busy}
              label={t('miniApps.detail.clearData')}
              onPress={() => setConfirmAction('clear-data')}
            />
            <Section.Item
              destructive
              disabled={busy}
              label={t('miniApps.detail.uninstall')}
              onPress={() => setConfirmAction('uninstall')}
            />
          </Section>
        </SheetContent>
      </BottomSheet>

      <ModelPickerDrawer
        modelType="text"
        onClose={() => setPickingSlot(null)}
        onSelect={(item) => {
          if (pickingSlot) void handleSelectSlotModel(pickingSlot, item.modelId);
        }}
        open={pickingSlot !== null}
        selectedModelId={
          pickingSlot === 'quick'
            ? (app.modelSlots.quickModelId ?? null)
            : (app.modelSlots.defaultModelId ?? null)
        }
        title={
          pickingSlot === 'quick'
            ? t('miniApps.detail.quickSlot')
            : t('miniApps.detail.defaultSlot')
        }
      />

      <Dialog
        onOpenChange={(isOpen) => {
          if (!isOpen) setConfirmAction(null);
        }}
        open={confirmAction !== null}
        title={
          confirmAction === 'uninstall'
            ? t('miniApps.detail.uninstallConfirmTitle')
            : t('miniApps.detail.clearDataConfirmTitle')
        }
      >
        <Typography.Description>
          {confirmAction === 'uninstall'
            ? t('miniApps.detail.uninstallConfirmDescription', { name: appName })
            : t('miniApps.detail.clearDataConfirmDescription', { name: appName })}
        </Typography.Description>
        <Dialog.Actions>
          <Button onPress={() => void handleConfirmDestructive()} size="lg" variant="destructive">
            {confirmAction === 'uninstall'
              ? t('miniApps.detail.uninstall')
              : t('miniApps.detail.clearData')}
          </Button>
          <Button onPress={() => setConfirmAction(null)} variant="secondary">
            {t('common.cancel')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </>
  );
}
