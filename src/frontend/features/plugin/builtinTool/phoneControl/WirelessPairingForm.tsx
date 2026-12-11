import { Button, Input, TextField } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Text, View } from 'react-native';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlModule } from '@/shared/contracts/phoneControl';

function getPairingError(message: string, t: TFunction) {
  switch (message) {
    case 'pairing_unauthorized':
      return t('phoneControl.setup.pairing.unauthorized');
    case 'pairing_service_unavailable':
      return t('phoneControl.setup.pairing.pairingServiceUnavailable');
    case 'connect_service_unavailable':
      return t('phoneControl.setup.pairing.connectServiceUnavailable');
    case 'manual_pairing_required':
      return t('phoneControl.setup.pairing.manualPairingRequired');
    default:
      return t('phoneControl.setup.pairing.failed');
  }
}

function isInvalidPort(port: number | undefined) {
  return port !== undefined && (port < 1 || port > 65535);
}

export function WirelessPairingForm({
  onPair,
  onSettled,
  allowUsbReset,
}: {
  onPair: PhoneControlModule['pairAndConnectWirelessShell'];
  onSettled: () => void;
  allowUsbReset: boolean;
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
    (pairingCode.length === 6 || (pairingCode.length === 0 && pairingPort === undefined)) &&
    !invalidPairingPort &&
    !invalidConnectPort;
  const codeLabel = t('phoneControl.setup.pairing.code');
  const pairingPortLabel = t('phoneControl.setup.pairing.port');
  const connectPortLabel = t('phoneControl.setup.pairing.connectPort');
  const invalidPortLabel = t('phoneControl.setup.pairing.invalidPort');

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
    <View className="gap-4">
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
        variant="secondary"
      >
        <Button.Label>
          {pairingCode
            ? t('phoneControl.setup.pairing.connect')
            : t('phoneControl.setup.pairing.connectOnly')}
        </Button.Label>
      </Button>
      <Button
        disabled={!canConnect || isRunning || (!allowUsbReset && pairingCode.length !== 6)}
        loading={kind === 'reset'}
        onPress={() => void pair(true)}
        testID="phone-control-reset-pairing"
        variant="ghost"
      >
        <Button.Label>{t('phoneControl.setup.pairing.reset')}</Button.Label>
      </Button>
      {error !== null ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {getPairingError(error, t)}
        </Text>
      ) : null}
    </View>
  );
}
