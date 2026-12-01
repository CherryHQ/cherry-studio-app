import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Button, Input, Section, TextField, useToast } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Platform, Text, View } from 'react-native';

import { usePreference } from '@/frontend/data';
import { usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlOemFamily } from '@/shared/contracts/phoneControl';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { PhoneControlSelfCheck, usePhoneControlSelfCheck } from './PhoneControlSelfCheck';

const VIRTUAL_DISPLAY_MIN_API = 31;
const INDEPENDENT_FOCUS_MIN_API = 34;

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

function getPairingError(message: string, t: TFunction) {
  switch (message) {
    case 'pairing_unauthorized':
      return t(
        'phoneControl.setup.pairing.unauthorized',
        'Debugging authorization was rejected. Enter a fresh wireless pairing code and tap Reset pairing key & reconnect, or approve the USB debugging prompt for a USB setup.',
      );
    case 'pairing_service_unavailable':
      return t(
        'phoneControl.setup.pairing.pairingServiceUnavailable',
        'Could not find the pairing service. Keep the pairing dialog open and enter the port shown with the code.',
      );
    case 'connect_service_unavailable':
      return t(
        'phoneControl.setup.pairing.connectServiceUnavailable',
        'Could not find the connection service. Enter the port from the main Wireless debugging screen.',
      );
    case 'manual_pairing_required':
      return t(
        'phoneControl.setup.pairing.manualPairingRequired',
        'Pair with a fresh six-digit code or enter a connection port if debugging is already set up.',
      );
    default:
      return t(
        'phoneControl.setup.pairing.failed',
        'Could not connect. Check that debugging is enabled and retry with a fresh pairing code or the current connection port.',
      );
  }
}

export function PhoneControlSetupScreen() {
  return Platform.OS === 'android' ? <AndroidPhoneControlSetup /> : null;
}

function AndroidPhoneControlSetup() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [mode] = usePreference('feature.phone_control.mode');
  const {
    state,
    runSelfCheck,
    openAccessibilitySettings,
    openAppDetailsSettings,
    openOverlaySettings,
    openBatteryOptimizationSettings,
    openOemBackgroundSettings,
    openWirelessDebuggingSettings,
    openOemDeveloperSecuritySettings,
    pairAndConnectWirelessShell,
  } = usePhoneControl();
  const check = usePhoneControlSelfCheck(runSelfCheck);
  const selfCheck = state.lastSelfCheck;
  const oemBackgroundItem = getOemBackgroundItem(selfCheck?.oemFamily, t);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const isExpanded = expanded ?? mode === 'virtual_display';
  const supportsVirtualDisplay =
    selfCheck?.canCreateVirtualDisplay ?? Number(Platform.Version) >= VIRTUAL_DISPLAY_MIN_API;
  const needsSharedFocusNotice =
    selfCheck?.androidApiLevel != null && selfCheck.androidApiLevel < INDEPENDENT_FOCUS_MIN_API;
  const needsUsbSetup = selfCheck?.wirelessDebuggingSettingsAvailable === false;
  const needsOemSecurityNotice =
    selfCheck?.needsOemShellSecuritySetting &&
    (selfCheck.oemFamily === 'xiaomi' || selfCheck.oemFamily === 'oppo');

  const openSettings = async (open: () => Promise<boolean>) => {
    const opened = await open().catch(() => false);
    if (!opened) {
      toast.show({
        label: t('phoneControl.setup.openSettingsFailed', 'Could not open system settings'),
        variant: 'danger',
      });
    }
  };
  const status = (ready: boolean | undefined) => {
    if (ready === undefined) return t('phoneControl.selfCheck.unchecked', 'Unchecked');
    return ready
      ? t('phoneControl.selfCheck.ready', 'Ready')
      : t('phoneControl.selfCheck.missing', 'Not ready');
  };
  const backgroundTitle = t(
    'phoneControl.setup.background.title',
    'Background virtual display (Android 12+)',
  );
  const DisclosureChevron = isExpanded ? ChevronUpIcon : ChevronDownIcon;

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{ title: t('phoneControl.setup.title', 'Phone Control setup') }}
      keyboardShouldPersistTaps="handled"
    >
      <Section title={t('phoneControl.setup.foreground.title', 'Foreground setup')}>
        <Section.Item
          description={t(
            'phoneControl.setup.accessibility.description',
            'Enable Cherry Studio in Accessibility so it can read the screen and tap controls.',
          )}
          label={t('phoneControl.setup.accessibility.title', '1. Accessibility service')}
          trailing={
            <Text className="text-sm text-muted-foreground">
              {status(selfCheck?.accessibilityEnabled)}
            </Text>
          }
        />
        <Section.Item
          label={t('phoneControl.setup.accessibility.open', 'Open Accessibility settings')}
          onPress={() => void openSettings(openAccessibilitySettings)}
          testID="phone-control-open-accessibility"
        />
        {selfCheck?.supportsRestrictedSettingsUnlock && !selfCheck.accessibilityEnabled ? (
          <Section.Item
            description={t(
              'phoneControl.setup.accessibility.restrictedSettings',
              'If Android 13 or later blocks the service, go to App info → ⋮ → Allow restricted settings.',
            )}
            label={t('phoneControl.setup.accessibility.openAppInfo', 'Open app info')}
            onPress={() => void openSettings(openAppDetailsSettings)}
            testID="phone-control-open-app-details"
          />
        ) : null}
        <Section.Item
          description={t(
            'phoneControl.setup.capsule.description',
            'Allow Cherry Studio to display over other apps so you can see progress and take over.',
          )}
          label={t(
            'phoneControl.setup.capsule.title',
            '2. Floating capsule and background activity',
          )}
          trailing={
            <Text className="text-sm text-muted-foreground">
              {status(selfCheck?.overlayPermissionGranted)}
            </Text>
          }
        />
        <Section.Item
          label={t('phoneControl.setup.capsule.open', 'Open floating capsule settings')}
          onPress={() => void openSettings(openOverlaySettings)}
          testID="phone-control-open-overlay"
        />
        <Section.Item
          label={t('phoneControl.selfCheck.battery', 'Unrestricted battery')}
          trailing={
            <Text className="text-sm text-muted-foreground">
              {status(selfCheck?.batteryOptimizationIgnored)}
            </Text>
          }
        />
        <Section.Item
          label={t('phoneControl.setup.battery.open', 'Open battery optimization settings')}
          onPress={() => void openSettings(openBatteryOptimizationSettings)}
          testID="phone-control-open-battery-optimization"
        />
        {oemBackgroundItem ? (
          <Section.Item
            {...oemBackgroundItem}
            onPress={() => void openSettings(openOemBackgroundSettings)}
            testID="phone-control-open-oem-background"
          />
        ) : null}
      </Section>
      <Section>
        <Section.Item
          accessibilityState={{ expanded: isExpanded }}
          description={t('phoneControl.setup.background.optional', 'Optional')}
          label={backgroundTitle}
          onPress={() => setExpanded(!isExpanded)}
          showChevron={false}
          trailing={<DisclosureChevron className="size-5 text-muted-foreground" />}
        />
        {isExpanded && !supportsVirtualDisplay ? (
          <Section.Item
            label={t(
              'phoneControl.setup.background.unavailable',
              'This device does not support a separate display.',
            )}
          />
        ) : null}
        {isExpanded && supportsVirtualDisplay ? (
          <>
            {needsSharedFocusNotice ? (
              <Section.Item
                description={t(
                  'phoneControl.setup.background.sharedFocus',
                  'On Android 12–13, the virtual display shares focus with the main screen. Android 14 and later support independent focus.',
                )}
                label={t('phoneControl.selfCheck.independentFocus', 'Independent focus')}
              />
            ) : null}
            <Section.Item
              description={
                needsUsbSetup
                  ? t(
                      'phoneControl.setup.background.usbInstructions',
                      'Enable USB debugging, connect to a computer by USB, and run adb tcpip 5555. Then enter 5555 as the connection port below.',
                    )
                  : t(
                      'phoneControl.setup.background.pairingInstructions',
                      'Turn on Wireless debugging, then choose Pair device with pairing code.',
                    )
              }
              label={
                needsUsbSetup
                  ? t(
                      'phoneControl.setup.background.openDeveloperOptions',
                      'Open Developer options',
                    )
                  : t(
                      'phoneControl.setup.background.openWireless',
                      'Open Wireless debugging settings',
                    )
              }
              onPress={() => void openSettings(openWirelessDebuggingSettings)}
              testID="phone-control-open-wireless-debugging"
            />
            <WirelessPairingForm onPair={pairAndConnectWirelessShell} onSettled={check.refresh} />
            {needsOemSecurityNotice ? (
              <Section.Item
                description={
                  selfCheck.oemFamily === 'xiaomi'
                    ? t(
                        'phoneControl.setup.xiaomi.securityNotice',
                        'On Xiaomi, enable USB debugging (Security settings) in Developer options if touch input on the background display is blocked.',
                      )
                    : t(
                        'phoneControl.setup.oppo.securityNotice',
                        'On OPPO, OnePlus, or Realme, turn on Disable permission monitoring in Developer options if touch input on the background display is blocked.',
                      )
                }
                label={
                  selfCheck.oemFamily === 'xiaomi'
                    ? t('phoneControl.setup.xiaomi.openSecurity', 'Open Xiaomi security settings')
                    : t('phoneControl.setup.oppo.openSecurity', 'Open developer security settings')
                }
                onPress={() => void openSettings(openOemDeveloperSecuritySettings)}
                testID="phone-control-open-oem-developer-security"
              />
            ) : null}
          </>
        ) : null}
      </Section>
      <PhoneControlSelfCheck check={check} selfCheck={selfCheck} showRecheck />
    </SettingsScrollPage>
  );
}

function isInvalidPort(port: number | undefined) {
  return port !== undefined && (port < 1 || port > 65535);
}

function WirelessPairingForm({
  onPair,
  onSettled,
}: {
  onPair: ReturnType<typeof usePhoneControl>['pairAndConnectWirelessShell'];
  onSettled: () => void;
}) {
  const { t } = useTranslation();
  const [pairingCode, setPairingCode] = useState('');
  const [pairingPortText, setPairingPortText] = useState('');
  const [connectPortText, setConnectPortText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { isRunning, kind, run } = useAsyncAction<'connect' | 'reset'>();
  const pairingPort = pairingPortText ? Number(pairingPortText) : undefined;
  const connectPort = connectPortText ? Number(connectPortText) : undefined;
  const invalidPairingPort = isInvalidPort(pairingPort);
  const invalidConnectPort = isInvalidPort(connectPort);
  const canConnect =
    (pairingCode.length === 6 || (pairingCode.length === 0 && connectPort !== undefined)) &&
    !invalidPairingPort &&
    !invalidConnectPort;
  const codeLabel = t(
    'phoneControl.setup.pairing.code',
    'Six-digit pairing code (optional with a connection port)',
  );
  const pairingPortLabel = t('phoneControl.setup.pairing.port', 'Pairing port (optional)');
  const connectPortLabel = t(
    'phoneControl.setup.pairing.connectPort',
    'Connection port (optional)',
  );
  const invalidPortLabel = t(
    'phoneControl.setup.pairing.invalidPort',
    'Enter a port from 1 to 65535.',
  );

  const pair = async (resetPairing: boolean) => {
    Keyboard.dismiss();
    const outcome = await run(
      async () => {
        setError(null);
        try {
          return await onPair({
            pairingCode: pairingCode || undefined,
            pairingPort,
            connectPort,
            resetPairing,
          });
        } finally {
          onSettled();
        }
      },
      { kind: resetPairing ? 'reset' : 'connect' },
    );
    if (outcome.status === 'completed') {
      if (outcome.value.ok && outcome.value.connected) {
        setPairingCode('');
        setPairingPortText('');
        setConnectPortText('');
      } else {
        setError(outcome.value.message ?? 'unknown');
      }
    } else if (outcome.status === 'failed') {
      setError('unknown');
    }
  };

  return (
    <View className="gap-3 px-4 py-3">
      <TextField disabled={isRunning}>
        <TextField.Label>{codeLabel}</TextField.Label>
        <Input
          accessibilityLabel={codeLabel}
          autoComplete="off"
          keyboardType="number-pad"
          maxLength={6}
          onChangeText={(value) => setPairingCode(value.replace(/\D/g, ''))}
          testID="phone-control-pairing-code"
          value={pairingCode}
        />
      </TextField>
      <TextField disabled={isRunning} invalid={invalidPairingPort}>
        <TextField.Label>{pairingPortLabel}</TextField.Label>
        <Input
          accessibilityLabel={pairingPortLabel}
          keyboardType="number-pad"
          maxLength={5}
          onChangeText={(value) => setPairingPortText(value.replace(/\D/g, ''))}
          testID="phone-control-pairing-port"
          value={pairingPortText}
        />
        <TextField.Error>{invalidPortLabel}</TextField.Error>
      </TextField>
      <TextField disabled={isRunning} invalid={invalidConnectPort}>
        <TextField.Label>{connectPortLabel}</TextField.Label>
        <Input
          accessibilityLabel={connectPortLabel}
          keyboardType="number-pad"
          maxLength={5}
          onChangeText={(value) => setConnectPortText(value.replace(/\D/g, ''))}
          testID="phone-control-connect-port"
          value={connectPortText}
        />
        <TextField.Error>{invalidPortLabel}</TextField.Error>
      </TextField>
      <Button
        disabled={!canConnect || isRunning}
        loading={kind === 'connect'}
        onPress={() => void pair(false)}
        testID="phone-control-pair-and-connect"
      >
        <Button.Label>
          {pairingCode
            ? t('phoneControl.setup.pairing.connect', 'Pair & Connect')
            : t('phoneControl.setup.pairing.connectOnly', 'Connect')}
        </Button.Label>
      </Button>
      <Button
        disabled={!canConnect || isRunning}
        loading={kind === 'reset'}
        onPress={() => void pair(true)}
        testID="phone-control-reset-pairing"
        variant="secondary"
      >
        <Button.Label>
          {t('phoneControl.setup.pairing.reset', 'Reset pairing key & reconnect')}
        </Button.Label>
      </Button>
      {error !== null ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {getPairingError(error, t)}
        </Text>
      ) : null}
    </View>
  );
}
