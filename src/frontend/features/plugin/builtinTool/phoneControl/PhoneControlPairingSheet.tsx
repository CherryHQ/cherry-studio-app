import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import {
  Badge,
  BottomSheet,
  Button,
  DisclosureChevron,
  Section,
  Spinner,
  Glyph,
  SheetContent,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import { ActionRow, CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlPairingPhase, PhoneControlState } from '@/shared/contracts/phoneControl';

import { getPairingPhase, openGuidedPairingSettings, pairingErrorKey } from './guidedPairing';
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
  const permissions = useBackendModule('permissions');
  const phase = getPairingPhase(state.pairingStatus, state.lastSelfCheck);
  const connected = phase === 'connected';
  const message = state.pairingStatus?.message;
  const failed = phase === 'failed' || phase === 'error';
  const statusKey =
    failed || message === 'notifications_unavailable'
      ? pairingErrorKey(message)
      : phase === 'code_ready' && needsManual
        ? 'phoneControl.guided.manualHint'
        : PHASE_LABELS[phase];
  const busy = phase === 'searching' || phase === 'pairing' || phase === 'connecting';
  const hasWirelessSettings = state.lastSelfCheck?.wirelessDebuggingSettingsAvailable !== false;

  useFocusEffect(
    useCallback(() => {
      if (!open) return;
      // Route dismissal also releases discovery; opening Android Settings keeps route focus.
      return () => {
        cancel();
        const latest = phone.getSnapshot();
        const latestPhase = getPairingPhase(latest.pairingStatus, latest.lastSelfCheck);
        if (
          latestPhase !== 'connected' &&
          latestPhase !== 'pairing' &&
          latestPhase !== 'connecting'
        ) {
          void phone.stopGuidedPairing?.().catch(() => {});
        }
      };
    }, [cancel, open, phone]),
  );

  const start = async () => {
    const outcome = await run(async ({ isCurrent, signal }) => {
      if (connected)
        return { opened: await phone.openWirelessDebuggingSettings(), needsManual: false };
      return openGuidedPairingSettings(phone, isCurrent, () =>
        permissions.requestAndroidNotificationAccess(signal),
      );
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
    <ContentStack gap="item">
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
    </ContentStack>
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
      <SheetContent layout="reading">
        <ContentStack gap="group">
          {connected ? (
            <CardContainer padding="lg">
              <Inline accessibilityLiveRegion="polite" gap="item">
                <Glyph icon={CheckIcon} size="action" tone="success" />
                <ContentStack gap="tight" size="remaining">
                  <Typography.Heading>{t('phoneControl.helper.connected')}</Typography.Heading>
                  <Typography.Description>
                    {t('phoneControl.guided.success')}
                  </Typography.Description>
                </ContentStack>
              </Inline>
            </CardContainer>
          ) : null}
          {initialManual ? fallback : null}
          {!connected ? (
            <>
              <PairingStep number={1} title={t('phoneControl.guided.enableWireless')}>
                {state.lastSelfCheck ? (
                  <Inline gap="compact" wrap>
                    <Badge
                      label={t(
                        state.lastSelfCheck.wifiConnected
                          ? 'phoneControl.guided.preflight.wifiReady'
                          : 'phoneControl.guided.preflight.wifiMissing',
                      )}
                      tone={state.lastSelfCheck.wifiConnected ? 'neutral' : 'warning'}
                    />
                    {state.lastSelfCheck.wirelessDebuggingEnabled != null ? (
                      <Badge
                        label={t(
                          state.lastSelfCheck.wirelessDebuggingEnabled
                            ? 'phoneControl.guided.preflight.wirelessOn'
                            : 'phoneControl.guided.preflight.wirelessOff',
                        )}
                        tone={state.lastSelfCheck.wirelessDebuggingEnabled ? 'neutral' : 'warning'}
                      />
                    ) : null}
                  </Inline>
                ) : null}
                {openSettingsButton}
              </PairingStep>
              <PairingStep number={2} title={t('phoneControl.guided.chooseCode')}>
                <Typography.Description>
                  {t(
                    state.lastSelfCheck?.accessibilityEnabled
                      ? 'phoneControl.guided.autoPair'
                      : 'phoneControl.guided.notification',
                  )}
                </Typography.Description>
              </PairingStep>
              <PairingStep number={3} title={t('phoneControl.guided.status')}>
                <Inline accessibilityLiveRegion="polite" gap="compact">
                  {busy ? <Spinner size="sm" /> : null}
                  <Typography.Compact fit="shrink" tone={failed ? 'warning' : 'default'}>
                    {t(statusKey)}
                  </Typography.Compact>
                </Inline>
                {needsManual &&
                message !== 'notifications_unavailable' &&
                statusKey !== 'phoneControl.guided.manualHint' ? (
                  <Typography.Description>
                    {t('phoneControl.guided.manualHint')}
                  </Typography.Description>
                ) : null}
              </PairingStep>
            </>
          ) : null}
          {!initialManual ? fallback : null}
        </ContentStack>
      </SheetContent>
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
    <CardContainer>
      <Inline align="start" gap="item">
        <Badge label={String(number)} />
        <ContentStack gap="compact" size="remaining">
          <Typography.Body
            accessibilityLabel={`${number}. ${title}`}
            accessibilityRole="header"
            emphasis="strong"
          >
            {title}
          </Typography.Body>
          {children}
        </ContentStack>
      </Inline>
    </CardContainer>
  );
}

// HelperHub writes a 24-hour USB bootstrap script on each request.
const USB_COMMAND_VALID_HOURS = 24;

function UsbInstructions({ getCommand }: { getCommand(): Promise<string | null> }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [command, setCommand] = useState<{
    text: string;
    issuedAt: number;
  } | null>();
  const { run, cancel, isRunning } = useAsyncAction();
  const refresh = useCallback(async () => {
    const issuedAt = Date.now();
    const outcome = await run(getCommand);
    if (outcome.status === 'completed') {
      setCommand(outcome.value ? { text: outcome.value, issuedAt } : null);
    } else if (outcome.status === 'failed') setCommand(null);
  }, [getCommand, run]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      return cancel;
    }, [cancel, refresh]),
  );

  const copyCommand = async () => {
    if (!command?.text) return;
    try {
      await Clipboard.setStringAsync(command.text);
      toast.show({ label: t('phoneControl.helper.copied', 'Command copied'), variant: 'success' });
    } catch {
      toast.show({ label: t('phoneControl.settings.saveFailed'), variant: 'danger' });
    }
  };

  if (command === undefined) return null;
  const refreshButton = (
    <Button
      variant="secondary"
      loading={isRunning}
      onPress={() => void refresh()}
      testID="phone-control-usb-refresh"
    >
      <Button.Label>{t('phoneControl.helper.refreshCommand')}</Button.Label>
    </Button>
  );
  return (
    <ContentStack gap="compact">
      <Typography.Description>
        {t(command ? 'phoneControl.helper.usb' : 'phoneControl.setup.background.usbInstructions')}
      </Typography.Description>
      {command ? (
        <>
          <Section.Callout>
            <Typography.Compact format="code" selectable>
              {command.text}
            </Typography.Compact>
          </Section.Callout>
          <Typography.Description format="numeric">
            {t('phoneControl.helper.validForHours', { hours: USB_COMMAND_VALID_HOURS })}
          </Typography.Description>
        </>
      ) : null}
      {command ? (
        <ActionRow>
          <Button
            icon={<CopyIcon />}
            onPress={() => void copyCommand()}
            testID="phone-control-usb-copy"
            variant="secondary"
          >
            <Button.Label>{t('common.copy', 'Copy')}</Button.Label>
          </Button>
          {refreshButton}
        </ActionRow>
      ) : (
        refreshButton
      )}
    </ContentStack>
  );
}
