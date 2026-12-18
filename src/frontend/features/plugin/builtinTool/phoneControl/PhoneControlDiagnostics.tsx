import {
  Button,
  DisclosureChevron,
  Section,
  type SectionItemPressProps,
  type SectionItemProps,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, PageContainer } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  isHelperConnected,
  type PhoneControlSelfCheck as SelfCheck,
} from '@/shared/contracts/phoneControl';

import type { usePhoneControlSelfCheck } from './usePhoneControlSelfCheck';

type Diagnostic = ReturnType<typeof usePhoneControlSelfCheck>;

export function PhoneControlCheckItem({
  check,
  ready,
  ...props
}: SectionItemPressProps &
  Pick<SectionItemProps, 'accessibilityHint' | 'density' | 'description' | 'onPress' | 'testID'> & {
    check: Diagnostic;
    label: string;
    ready: boolean | null | undefined;
  }) {
  const { t } = useTranslation();
  const status = check.isChecking
    ? t('phoneControl.selfCheck.checking')
    : check.failed || ready == null
      ? t('phoneControl.selfCheck.unchecked')
      : t(ready ? 'phoneControl.selfCheck.ready' : 'phoneControl.selfCheck.missing');

  return (
    <Section.Item
      {...props}
      accessibilityValue={{ text: status }}
      trailing={<Typography.Description>{status}</Typography.Description>}
    />
  );
}
PhoneControlCheckItem.sectionItem = true as const;

export function PhoneControlDiagnostics({
  selfCheck,
  check,
}: {
  selfCheck: SelfCheck | null;
  check: Diagnostic;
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
            <PageContainer>
              <Typography.Description accessibilityLiveRegion="polite">
                {t('phoneControl.selfCheck.failed')}
              </Typography.Description>
            </PageContainer>
          ) : null}
          {rows.map(({ id, label, ready }) => (
            <PhoneControlCheckItem
              check={check}
              density="compact"
              key={id}
              label={label}
              ready={ready}
            />
          ))}
          <Section.Fields>
            <ContentStack align="start">
              <Button loading={isChecking} onPress={refresh} size="sm" variant="secondary">
                <Button.Label>{t('phoneControl.selfCheck.recheck')}</Button.Label>
              </Button>
            </ContentStack>
          </Section.Fields>
        </>
      ) : null}
    </Section>
  );
}
