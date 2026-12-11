import { Section } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import type { usePhoneControl } from '@/frontend/hooks/phoneControl';
import type { PhoneControlOemFamily } from '@/shared/contracts/phoneControl';

function getOemBackgroundItem(oemFamily: PhoneControlOemFamily | undefined, t: TFunction) {
  switch (oemFamily) {
    case 'xiaomi':
      return {
        label: t('phoneControl.setup.xiaomi.openAutostart', 'Open Xiaomi autostart settings'),
        description: t(
          'phoneControl.setup.xiaomi.autostartDescription',
          'Allow Cherry Studio to start in the background.',
        ),
      };
    case 'oppo':
      return {
        label: t('phoneControl.setup.oppo.openBackground', 'Open startup and background settings'),
        description: t(
          'phoneControl.setup.oppo.backgroundDescription',
          'In ColorOS, OxygenOS, or Realme UI, allow auto-launch and exclude Cherry Studio from app freezing.',
        ),
      };
    case 'vivo':
      return {
        label: t('phoneControl.setup.vivo.openBackground', 'Open vivo background settings'),
        description: t(
          'phoneControl.setup.vivo.backgroundDescription',
          'In OriginOS, allow background autostart and high background power use for Cherry Studio.',
        ),
      };
    case 'huawei':
      return {
        label: t('phoneControl.setup.huawei.openBackground', 'Open App launch settings'),
        description: t(
          'phoneControl.setup.huawei.backgroundDescription',
          'In HarmonyOS or MagicOS, choose Manage manually under App launch and allow Cherry Studio to run in the background.',
        ),
      };
    case 'samsung':
      return {
        label: t('phoneControl.setup.samsung.openBackground', 'Open Never sleeping apps'),
        description: t(
          'phoneControl.setup.samsung.backgroundDescription',
          'In One UI, add Cherry Studio to Never sleeping apps.',
        ),
      };
    default:
      return null;
  }
}

export function PhoneControlForegroundSetup({
  phone,
  openSettings,
}: {
  phone: ReturnType<typeof usePhoneControl>;
  openSettings(open: () => Promise<boolean>): void;
}) {
  const { t } = useTranslation();
  const check = phone.state.lastSelfCheck;
  const oemSettings = getOemBackgroundItem(check?.oemFamily, t);
  const permission = (ready: boolean | undefined) => (
    <Text className="text-sm text-muted-foreground">
      {ready === undefined
        ? t('phoneControl.selfCheck.unchecked')
        : ready
          ? t('phoneControl.selfCheck.ready')
          : t('phoneControl.selfCheck.missing')}
    </Text>
  );

  return (
    <Section title={t('phoneControl.setup.foreground.title')} variant="plain">
      <Section.Item
        description={t('phoneControl.setup.accessibility.description')}
        label={t('phoneControl.selfCheck.accessibility')}
        onPress={() => openSettings(phone.openAccessibilitySettings)}
        testID="phone-control-open-accessibility"
        trailing={permission(check?.accessibilityEnabled)}
      />
      {check?.supportsRestrictedSettingsUnlock && !check.accessibilityEnabled ? (
        <Section.Item
          description={t('phoneControl.setup.accessibility.restrictedSettings')}
          label={t('phoneControl.setup.accessibility.openAppInfo')}
          onPress={() => openSettings(phone.openAppDetailsSettings)}
          testID="phone-control-open-app-details"
        />
      ) : null}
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
      {oemSettings ? (
        <Section.Item
          {...oemSettings}
          onPress={() => openSettings(phone.openOemBackgroundSettings)}
          testID="phone-control-open-oem-background"
        />
      ) : null}
    </Section>
  );
}
