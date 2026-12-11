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

function isInvalidPort(port: number | undefined) {
  return port !== undefined && (port < 1 || port > 65535);
}

export function WirelessPairingForm({
  onPair,
  onSettled,
  wirelessAvailable,
}: {
  onPair: PhoneControlModule['pairAndConnectWirelessShell'];
  onSettled: () => void;
  wirelessAvailable: boolean;
}) {
  const { t } = useTranslation();
  const [pairingCode, setPairingCode] = useState('');
  const [pairingPortText, setPairingPortText] = useState('');
  const [connectPortText, setConnectPortText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { isRunning, kind, run } = useAsyncAction<'connect' | 'reset'>();
  const pairingPort = wirelessAvailable && pairingPortText ? Number(pairingPortText) : undefined;
  const connectPort = connectPortText ? Number(connectPortText) : undefined;
  const invalidPairingPort = isInvalidPort(pairingPort);
  const invalidConnectPort = isInvalidPort(connectPort);
  const code = wirelessAvailable ? pairingCode : '';
  const canConnect =
    (code.length === 6 || (code.length === 0 && pairingPort === undefined)) &&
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
            pairingCode: code || undefined,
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
      {wirelessAvailable ? (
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
      ) : null}
      {wirelessAvailable ? (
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
      ) : null}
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
          {code
            ? t('phoneControl.setup.pairing.connect', 'Pair & Connect')
            : t('phoneControl.setup.pairing.connectOnly', 'Connect')}
        </Button.Label>
      </Button>
      <Button
        disabled={!canConnect || isRunning || (wirelessAvailable && code.length !== 6)}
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
