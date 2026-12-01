import { Button, ContentState, Section } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Text, View } from 'react-native';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type {
  PhoneControlModule,
  PhoneControlSelfCheck as SelfCheck,
} from '@/shared/contracts/phoneControl';

export function usePhoneControlSelfCheck(runSelfCheck: PhoneControlModule['runSelfCheck']) {
  const { getState, isRunning, run } = useAsyncAction();
  const [failed, setFailed] = useState(false);
  const refreshRequested = useRef(false);

  const refresh = useCallback(() => {
    refreshRequested.current = true;
    if (getState().status === 'running') return;
    void run(async ({ isCurrent }) => {
      do {
        refreshRequested.current = false;
        setFailed(false);
        try {
          await runSelfCheck();
        } catch {
          if (isCurrent()) setFailed(true);
        }
        // Pairing or returning from Settings can invalidate a check already in flight.
      } while (isCurrent() && refreshRequested.current);
    });
  }, [getState, run, runSelfCheck]);

  useFocusEffect(
    useCallback(() => {
      refresh();
      const subscription = AppState.addEventListener('change', (status) => {
        if (status === 'active') refresh();
      });
      return () => subscription.remove();
    }, [refresh]),
  );

  return { failed, isChecking: isRunning, refresh };
}

export function PhoneControlSelfCheck({
  selfCheck,
  check,
  showRecheck = false,
}: {
  selfCheck: SelfCheck | null;
  check: ReturnType<typeof usePhoneControlSelfCheck>;
  showRecheck?: boolean;
}) {
  const { t } = useTranslation();
  const { failed, isChecking, refresh } = check;
  const rows = [
    {
      id: 'accessibility',
      label: t('phoneControl.selfCheck.accessibility', 'Accessibility service'),
      ready: selfCheck?.accessibilityEnabled,
    },
    {
      id: 'overlay',
      label: t('phoneControl.selfCheck.overlay', 'Floating capsule'),
      ready: selfCheck?.overlayPermissionGranted,
    },
    {
      id: 'battery',
      label: t('phoneControl.selfCheck.battery', 'Unrestricted battery'),
      ready: selfCheck?.batteryOptimizationIgnored,
    },
    {
      id: 'display',
      label: t('phoneControl.selfCheck.virtualDisplay', 'Virtual display support'),
      ready: selfCheck?.canCreateVirtualDisplay,
    },
    {
      id: 'focus',
      label: t('phoneControl.selfCheck.independentFocus', 'Independent focus'),
      ready: selfCheck?.independentFocusSupported,
    },
    {
      id: 'wireless',
      label: t('phoneControl.selfCheck.wirelessShell', 'Wireless shell'),
      ready: selfCheck?.wirelessShellConnected,
    },
    {
      id: 'touch',
      label: t('phoneControl.selfCheck.touch', 'Touch input'),
      ready: selfCheck?.canDispatchTouch,
    },
    {
      id: 'capture',
      label: t('phoneControl.selfCheck.capture', 'Screen capture'),
      ready: selfCheck?.canCaptureScreen,
    },
  ];
  const statusLabel = (ready: boolean | undefined) => {
    if (isChecking) return t('phoneControl.selfCheck.checking', 'Checking…');
    if (ready === undefined) return t('phoneControl.selfCheck.unchecked', 'Unchecked');
    return ready
      ? t('phoneControl.selfCheck.ready', 'Ready')
      : t('phoneControl.selfCheck.missing', 'Not ready');
  };

  return (
    <Section title={t('phoneControl.selfCheck.title', 'Compatibility self-check')}>
      {failed ? (
        <View className="px-4 py-2">
          <ContentState.Error
            title={t('phoneControl.selfCheck.failed', 'Could not refresh the self-check')}
            primaryAction={
              showRecheck ? undefined : { children: t('common.retry'), onPress: refresh }
            }
          />
        </View>
      ) : null}
      {rows.map(({ id, label, ready }) => (
        <Section.Item
          density="compact"
          key={id}
          label={label}
          trailing={
            <Text className="text-right text-sm text-muted-foreground">{statusLabel(ready)}</Text>
          }
        />
      ))}
      {showRecheck ? (
        <View className="items-start px-4 py-2">
          <Button loading={isChecking} onPress={refresh} size="sm" variant="secondary">
            <Button.Label>{t('phoneControl.selfCheck.recheck', 'Re-check')}</Button.Label>
          </Button>
        </View>
      ) : null}
    </Section>
  );
}
