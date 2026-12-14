import { DisclosureChevron, Section, Typography, useToast } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { isHelperConnected, type PhoneControlOemFamily } from '@/shared/contracts/phoneControl';

import { PhoneControlDiagnostics } from './PhoneControlDiagnostics';
import { needsOemSecurityGuidance } from './phoneControlReadiness';
import type { usePhoneControlSelfCheck } from './usePhoneControlSelfCheck';

function getOemBackgroundItem(oemFamily: PhoneControlOemFamily | undefined, t: TFunction) {
  switch (oemFamily) {
    case 'xiaomi':
      return {
        label: t('phoneControl.setup.xiaomi.openAutostart'),
        description: t('phoneControl.setup.xiaomi.autostartDescription'),
      };
    case 'oppo':
      return {
        label: t('phoneControl.setup.oppo.openBackground'),
        description: t('phoneControl.setup.oppo.backgroundDescription'),
      };
    case 'vivo':
      return {
        label: t('phoneControl.setup.vivo.openBackground'),
        description: t('phoneControl.setup.vivo.backgroundDescription'),
      };
    case 'huawei':
      return {
        label: t('phoneControl.setup.huawei.openBackground'),
        description: t('phoneControl.setup.huawei.backgroundDescription'),
      };
    case 'samsung':
      return {
        label: t('phoneControl.setup.samsung.openBackground'),
        description: t('phoneControl.setup.samsung.backgroundDescription'),
      };
    default:
      return null;
  }
}

export function PhoneControlAdvancedSettings({
  phone,
  openSettings,
  diagnostic,
  screenAwake,
  onScreenAwakeChange,
  saving,
  onManualPairing,
}: {
  phone: ReturnType<typeof usePhoneControl>;
  openSettings(open: () => Promise<boolean>): void;
  diagnostic: ReturnType<typeof usePhoneControlSelfCheck>;
  screenAwake: boolean;
  onScreenAwakeChange(value: boolean): void;
  saving: boolean;
  onManualPairing(): void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const grant = useAsyncAction();
  const check = phone.state.lastSelfCheck;
  const grantPermissions = async () => {
    const outcome = await grant.run(phone.grantRecommendedPermissions);
    if (outcome.status !== 'completed' && outcome.status !== 'failed') return;
    diagnostic.refresh();
    const result = outcome.status === 'completed' ? outcome.value : undefined;
    if (result?.ok && result.accessibilityGranted && result.batteryWhitelisted) return;
    toast.show({
      label: t(
        result?.message === 'shell_grant_unavailable'
          ? 'phoneControl.setup.helperGrant.unavailable'
          : 'phoneControl.setup.helperGrant.incomplete',
      ),
      variant: 'danger',
    });
  };
  const oemSettings = getOemBackgroundItem(check?.oemFamily, t);
  const permission = (ready: boolean | undefined) => (
    <Typography.Description>
      {ready === undefined
        ? t('phoneControl.selfCheck.unchecked')
        : ready
          ? t('phoneControl.selfCheck.ready')
          : t('phoneControl.selfCheck.missing')}
    </Typography.Description>
  );

  return (
    <ContentStack gap="item">
      <Section variant="plain">
        <Section.Item
          accessibilityState={{ expanded }}
          label={t('phoneControl.settings.advanced')}
          onPress={() => setExpanded(!expanded)}
          trailing={<DisclosureChevron expanded={expanded} />}
        />
      </Section>
      {expanded ? (
        <>
          <Section title={t('phoneControl.settings.permissions')}>
            <Section.Item
              description={t('phoneControl.setup.capsule.description')}
              label={t('phoneControl.selfCheck.overlay')}
              onPress={() => openSettings(phone.openOverlaySettings)}
              testID="phone-control-open-overlay"
              trailing={permission(check?.overlayPermissionGranted)}
            />
            <Section.Item
              label={t('phoneControl.setup.battery.open')}
              onPress={() => openSettings(phone.openBatteryOptimizationSettings)}
              testID="phone-control-open-battery-optimization"
              trailing={permission(check?.batteryOptimizationIgnored)}
            />
            {check &&
            isHelperConnected(check) &&
            (!check.accessibilityEnabled || !check.batteryOptimizationIgnored) ? (
              <Section.Item
                disabled={grant.isRunning}
                label={t('phoneControl.setup.helperGrant.action')}
                onPress={() => void grantPermissions()}
                showChevron={false}
                testID="phone-control-grant-recommended-permissions"
              />
            ) : null}
            {oemSettings ? (
              <Section.Item
                {...oemSettings}
                onPress={() => openSettings(phone.openOemBackgroundSettings)}
                testID="phone-control-open-oem-background"
              />
            ) : null}
            {check && needsOemSecurityGuidance(check) ? (
              <Section.Item
                description={t(
                  check.oemFamily === 'xiaomi'
                    ? 'phoneControl.setup.xiaomi.securityNotice'
                    : 'phoneControl.setup.oppo.securityNotice',
                )}
                label={t('phoneControl.setup.oppo.openSecurity')}
                onPress={() => openSettings(phone.openOemDeveloperSecuritySettings)}
                testID="phone-control-open-oem-developer-security"
              />
            ) : null}
            <Section.SwitchItem
              disabled={saving}
              label={t('phoneControl.settings.keepScreenAwake')}
              onValueChange={onScreenAwakeChange}
              value={screenAwake}
            />
          </Section>
          <PhoneControlDiagnostics check={diagnostic} selfCheck={check} />
          <Section variant="plain">
            <Section.Item label={t('phoneControl.guided.manual')} onPress={onManualPairing} />
          </Section>
        </>
      ) : null}
    </ContentStack>
  );
}
