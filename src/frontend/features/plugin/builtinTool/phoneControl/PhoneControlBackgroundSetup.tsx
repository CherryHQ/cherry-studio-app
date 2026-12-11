import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Section } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import type { usePhoneControl } from '@/frontend/hooks/phoneControl';

import { WirelessPairingForm } from './WirelessPairingForm';

const HELPER_STATUS_KEYS = {
  unverified: 'phoneControl.helper.unverified',
  connected: 'phoneControl.helper.connected',
  disconnected: 'phoneControl.helper.disconnected',
  unavailable: 'phoneControl.helper.unsupported',
} as const;

export function PhoneControlBackgroundSetup({
  children,
  phone,
  expanded,
  setExpanded,
  openSettings,
  refresh,
  supported,
}: {
  children: ReactNode;
  phone: ReturnType<typeof usePhoneControl>;
  expanded: boolean;
  setExpanded(expanded: boolean): void;
  openSettings(open: () => Promise<boolean>): void;
  refresh(): void;
  supported: boolean;
}) {
  const { t } = useTranslation();
  const check = phone.state.lastSelfCheck;
  const wirelessAvailable = check?.wirelessDebuggingSettingsAvailable !== false;
  const status = check?.helperStatus ?? 'unverified';

  return (
    <Section>
      {children}
      {supported ? (
        <Section.Item
          accessibilityState={{ expanded }}
          label={t('phoneControl.setup.background.title')}
          onPress={() => setExpanded(!expanded)}
          showChevron={false}
          trailing={
            expanded ? (
              <ChevronUpIcon className="size-4 text-muted-foreground" />
            ) : (
              <ChevronDownIcon className="size-4 text-muted-foreground" />
            )
          }
        />
      ) : null}
      {expanded ? (
        <>
          <Section.Item
            label={t('phoneControl.helper.title')}
            trailing={
              <Text className="text-sm text-muted-foreground">{t(HELPER_STATUS_KEYS[status])}</Text>
            }
          />
          {check?.needsOemShellSecuritySetting ? (
            <Section.Item
              description={
                check.oemFamily === 'xiaomi'
                  ? t('phoneControl.setup.xiaomi.securityNotice')
                  : t('phoneControl.setup.oppo.securityNotice')
              }
              label={t('phoneControl.setup.oppo.openSecurity')}
              onPress={() => openSettings(phone.openOemDeveloperSecuritySettings)}
              testID="phone-control-open-oem-developer-security"
            />
          ) : null}
          <Section.Item
            description={
              wirelessAvailable ? t('phoneControl.setup.background.pairingInstructions') : undefined
            }
            label={
              wirelessAvailable
                ? t('phoneControl.setup.background.openWireless')
                : t('phoneControl.setup.background.openDeveloperOptions')
            }
            onPress={() => openSettings(phone.openWirelessDebuggingSettings)}
            testID="phone-control-open-wireless-debugging"
          />
          {!wirelessAvailable ? <UsbHelperHint getCommand={phone.getHelperLaunchCommand} /> : null}
          <WirelessPairingForm
            onPair={phone.pairAndConnectWirelessShell}
            onSettled={refresh}
            wirelessAvailable={wirelessAvailable}
          />
        </>
      ) : null}
    </Section>
  );
}

function UsbHelperHint({ getCommand }: { getCommand(): Promise<string | null> }) {
  const { t } = useTranslation();
  const [command, setCommand] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void getCommand().then(
        (value) => {
          if (active) setCommand(value);
        },
        () => {
          if (active) setCommand(null);
        },
      );
      return () => {
        active = false;
      };
    }, [getCommand]),
  );

  return (
    <View className="gap-2 px-4 py-2">
      <Text className="text-sm text-muted-foreground">
        {t(command ? 'phoneControl.helper.usb' : 'phoneControl.setup.background.usbInstructions')}
      </Text>
      {command ? (
        <Text selectable className="font-mono text-sm text-foreground">
          {command}
        </Text>
      ) : null}
    </View>
  );
}
