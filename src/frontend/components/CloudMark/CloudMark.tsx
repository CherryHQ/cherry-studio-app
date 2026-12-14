import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import { Glyph } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

/**
 * Neutral linear indicator showing an Agent or conversation runs on the Team cloud server.
 * Leave `accessible` false when an enclosing pressable already incorporates the label.
 */
export function CloudMark({ accessible = false }: { accessible?: boolean }) {
  const { t } = useTranslation();

  return (
    <ContentStack
      accessible={accessible}
      accessibilityLabel={accessible ? t('teamAgent.cloudExecution') : undefined}
      accessibilityRole={accessible ? 'image' : undefined}
      align="center"
      justify="center"
      size="fixed"
      testID="cloud-execution-mark"
    >
      <Glyph icon={CloudIcon} accessible={false} tone="muted" lightStroke />
    </ContentStack>
  );
}
