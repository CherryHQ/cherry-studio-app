import { Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import type { DiagnosticAiReport } from '@/shared/contracts/diagnosticSession';

export function DiagnosticAiResult({ report }: { report: DiagnosticAiReport }) {
  const { t } = useTranslation();

  return (
    <ContentStack gap="section">
      <ContentStack gap="compact">
        <Typography.Compact accessibilityRole="header" emphasis="medium">
          {t('diagnosis.conclusion')}
        </Typography.Compact>
        <Typography.Body selectable>{report.cause}</Typography.Body>
      </ContentStack>
      <ContentStack gap="compact">
        <Typography.Compact accessibilityRole="header" emphasis="medium">
          {t('diagnosis.advice')}
        </Typography.Compact>
        {report.advice.map((advice) => (
          <Inline key={advice} align="stretch" gap="compact">
            <Typography.Description accessible={false}>{'\u2022'}</Typography.Description>
            <Typography.Compact fit="remaining" selectable>
              {advice}
            </Typography.Compact>
          </Inline>
        ))}
      </ContentStack>
    </ContentStack>
  );
}
