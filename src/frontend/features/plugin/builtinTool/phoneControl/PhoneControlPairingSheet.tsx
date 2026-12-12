import CheckIcon from '@cherrystudio/app-icons/icons/check';
import {
  BottomSheet,
  Button,
  DisclosureChevron,
  Section,
  Spinner,
  Surface,
  useToast,
} from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlPairingPhase, PhoneControlState } from '@/shared/contracts/phoneControl';

import { getPairingPhase, openGuidedPairingSettings } from './guidedPairing';
import { WirelessPairingForm } from './WirelessPairingForm';

const PHASE_LABELS = {
  idle: 'phoneControl.guided.idle',
  searching: 'phoneControl.guided.searching',
  code_ready: 'phoneControl.guided.codeReady',
  pairing: 'phoneControl.guided.pairing',
  connecting: 'phoneControl.guided.connecting',
  connected: 'phoneControl.helper.connected',
  failed: 'phoneControl.guided.failed',
  error: 'phoneControl.guided.failed',
  cancelled: 'phoneControl.guided.idle',
} as const satisfies Record<PhoneControlPairingPhase, string>;

export function PhoneControlPairingSheet({
  initialManual,
  onClosed,
  state,
  refresh,
}: {
  initialManual: boolean;
  onClosed(): void;
  state: PhoneControlState;
  refresh(): void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [open, setOpen] = useState(true);
  const [manual, setManual] = useState(initialManual);
  const [needsManual, setNeedsManual] = useState(false);
  const { cancel, run, isRunning } = useAsyncAction();
  const phone = useBackendModule('phoneControl');
  const phase = getPairingPhase(state.pairingStatus, state.lastSelfCheck);
  const connected = phase === 'connected';
  const busy = phase === 'searching' || phase === 'pairing' || phase === 'connecting';
  const hasWirelessSettings = state.lastSelfCheck?.wirelessDebuggingSettingsAvailable !== false;

  useFocusEffect(
    useCallback(() => {
      if (!open) return;
      // Route dismissal also releases discovery; opening Android Settings keeps route focus.
      return () => {
        cancel();
        const latest = phone.getSnapshot();
        if (getPairingPhase(latest.pairingStatus, latest.lastSelfCheck) !== 'connected') {
          void phone.stopGuidedPairing?.().catch(() => {});
        }
      };
    }, [cancel, open, phone]),
  );

  const start = async () => {
    const outcome = await run(async ({ isCurrent }) => {
      if (connected)
        return { opened: await phone.openWirelessDebuggingSettings(), needsManual: false };
      return openGuidedPairingSettings(phone, isCurrent);
    });
    if (outcome.status === 'completed' && outcome.value) setNeedsManual(outcome.value.needsManual);
    if (
      outcome.status === 'failed' ||
      (outcome.status === 'completed' && outcome.value?.opened === false)
    ) {
      toast.show({ label: t('phoneControl.setup.openSettingsFailed'), variant: 'danger' });
    }
  };

  const close = () => {
    cancel();
    setOpen(false);
  };
  const openSettingsButton = (
    <Button
      loading={isRunning}
      onPress={() => void start()}
      testID="phone-control-open-wireless-debugging"
      variant={connected ? 'secondary' : 'default'}
    >
      <Button.Label>
        {t(
          hasWirelessSettings
            ? 'phoneControl.setup.background.openWireless'
            : 'phoneControl.setup.background.openDeveloperOptions',
        )}
      </Button.Label>
    </Button>
  );
  const fallback = (
    <View className="gap-3">
      <Section.Item
        inset="none"
        accessibilityState={{ expanded: manual }}
        label={t(initialManual ? 'phoneControl.guided.manual' : 'phoneControl.guided.fallback')}
        onPress={() => setManual(!manual)}
        trailing={<DisclosureChevron expanded={manual} />}
      />
      {manual ? (
        <>
          {connected ? openSettingsButton : null}
          <UsbInstructions getCommand={phone.getHelperLaunchCommand} />
          <WirelessPairingForm
            onPair={phone.pairAndConnectWirelessShell}
            onSettled={refresh}
            allowUsbReset={!hasWirelessSettings}
          />
        </>
      ) : null}
    </View>
  );

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={
        connected ? (
          <Button onPress={close}>
            <Button.Label>{t('common.done')}</Button.Label>
          </Button>
        ) : undefined
      }
      onClose={close}
      onClosed={onClosed}
      open={open}
      size="large"
      title={t('phoneControl.guided.title')}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-2 pb-6"
      >
        {connected ? (
          <Surface shape="card" className="p-5">
            <View accessibilityLiveRegion="polite" className="flex-row items-center gap-3">
              <CheckIcon className="size-6 text-success" />
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-lg font-semibold text-foreground">
                  {t('phoneControl.helper.connected')}
                </Text>
                <Text className="text-sm text-muted-foreground">
                  {t('phoneControl.guided.success')}
                </Text>
              </View>
            </View>
          </Surface>
        ) : null}
        {initialManual ? fallback : null}
        {!connected ? (
          <>
            <PairingStep number={1} title={t('phoneControl.guided.enableWireless')}>
              {openSettingsButton}
            </PairingStep>
            <PairingStep number={2} title={t('phoneControl.guided.chooseCode')}>
              <Text className="text-sm text-muted-foreground">
                {t('phoneControl.guided.notification')}
              </Text>
            </PairingStep>
            <PairingStep number={3} title={t('phoneControl.guided.status')}>
              <View accessibilityLiveRegion="polite" className="flex-row items-center gap-2">
                {busy ? <Spinner size="sm" /> : null}
                <Text
                  className={
                    phase === 'failed'
                      ? 'shrink text-sm text-warning'
                      : 'shrink text-sm text-foreground'
                  }
                >
                  {t(
                    phase === 'code_ready' && needsManual
                      ? 'phoneControl.guided.manualHint'
                      : PHASE_LABELS[phase],
                  )}
                </Text>
              </View>
              {(needsManual && phase !== 'code_ready') ||
              state.pairingStatus?.message === 'notifications_unavailable' ? (
                <Text className="text-sm text-muted-foreground">
                  {t('phoneControl.guided.manualHint')}
                </Text>
              ) : null}
            </PairingStep>
          </>
        ) : null}
        {!initialManual ? fallback : null}
      </ScrollView>
    </BottomSheet>
  );
}

function PairingStep({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <Surface className="p-4">
      <View className="flex-row items-start gap-3">
        <View className="min-h-7 min-w-7 items-center justify-center rounded-full bg-secondary px-1">
          <Text className="text-sm font-semibold text-foreground">{number}</Text>
        </View>
        <View className="min-w-0 flex-1 gap-2">
          <Text accessibilityRole="header" className="text-base font-semibold text-foreground">
            {title}
          </Text>
          {children}
        </View>
      </View>
    </Surface>
  );
}

function UsbInstructions({ getCommand }: { getCommand(): Promise<string | null> }) {
  const { t } = useTranslation();
  const [command, setCommand] = useState<string | null>();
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

  if (command === undefined) return null;
  return (
    <View className="gap-2 py-2">
      <Text className="text-sm text-muted-foreground">
        {t(command ? 'phoneControl.helper.usb' : 'phoneControl.setup.background.usbInstructions')}
      </Text>
      {command ? (
        <Text selectable className="rounded-xl bg-secondary p-3 font-mono text-sm text-foreground">
          {command}
        </Text>
      ) : null}
    </View>
  );
}
