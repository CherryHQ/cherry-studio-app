import { Button, DisclosureChevron, Section } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import type { PhoneControlSelfCheck as SelfCheck } from '@/shared/contracts/phoneControl';

import { isHelperConnected } from './phoneControlReadiness';
import type { usePhoneControlSelfCheck } from './usePhoneControlSelfCheck';

export function PhoneControlDiagnostics({
  selfCheck,
  check,
}: {
  selfCheck: SelfCheck | null;
  check: ReturnType<typeof usePhoneControlSelfCheck>;
}) {
  const { t } = useTranslation();
  const { failed, isChecking, refresh } = check;
  const [expanded, setExpanded] = useState(false);
  const rows = [
    {
      id: 'accessibility',
      label: t('phoneControl.selfCheck.accessibility'),
      ready: selfCheck?.accessibilityEnabled,
    },
    {
      id: 'overlay',
      label: t('phoneControl.selfCheck.overlay'),
      ready: selfCheck?.overlayPermissionGranted,
    },
    {
      id: 'battery',
      label: t('phoneControl.selfCheck.battery'),
      ready: selfCheck?.batteryOptimizationIgnored,
    },
    {
      id: 'display',
      label: t('phoneControl.selfCheck.virtualDisplay'),
      ready: selfCheck?.canCreateVirtualDisplay,
    },
    {
      id: 'helper',
      label: t('phoneControl.selfCheck.helper'),
      ready: selfCheck && isHelperConnected(selfCheck),
    },
    {
      id: 'focus',
      label: t('phoneControl.selfCheck.independentFocus'),
      ready: selfCheck?.supportsIndependentFocus,
    },
    {
      id: 'ime',
      label: t('phoneControl.selfCheck.imeIsolation'),
      ready: selfCheck?.supportsImeIsolation,
    },
    {
      id: 'touch',
      label: t('phoneControl.selfCheck.touch'),
      ready: selfCheck?.canDispatchTouch,
    },
    {
      id: 'capture',
      label: t('phoneControl.selfCheck.capture'),
      ready: selfCheck?.canCaptureScreen,
    },
  ];
  const statusLabel = (ready: boolean | null | undefined) => {
    if (isChecking) return t('phoneControl.selfCheck.checking');
    if (failed || ready == null) return t('phoneControl.selfCheck.unchecked');
    return ready ? t('phoneControl.selfCheck.ready') : t('phoneControl.selfCheck.missing');
  };

  return (
    <Section variant="plain">
      <Section.Item
        accessibilityState={{ expanded }}
        label={t('phoneControl.selfCheck.title')}
        onPress={() => setExpanded(!expanded)}
        showChevron={false}
        trailing={<DisclosureChevron expanded={expanded} />}
      />
      {expanded ? (
        <>
          {failed ? (
            <Text
              accessibilityLiveRegion="polite"
              className="px-4 py-2 text-sm text-muted-foreground"
            >
              {t('phoneControl.selfCheck.failed')}
            </Text>
          ) : null}
          {rows.map(({ id, label, ready }) => (
            <Section.Item
              density="compact"
              key={id}
              label={label}
              trailing={<Text className="text-sm text-muted-foreground">{statusLabel(ready)}</Text>}
            />
          ))}
          <View className="items-start px-4 py-2">
            <Button loading={isChecking} onPress={refresh} size="sm" variant="secondary">
              <Button.Label>{t('phoneControl.selfCheck.recheck')}</Button.Label>
            </Button>
          </View>
        </>
      ) : null}
    </Section>
  );
}
