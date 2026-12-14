import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

/**
 * Neutral linear indicator showing an Agent or conversation runs on the Team cloud server.
 * Leave `accessible` false when an enclosing pressable already incorporates the label.
 */
export function CloudMark({
  accessible = false,
  className,
}: {
  accessible?: boolean;
  className?: string;
}) {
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
      <CloudIcon
        accessible={false}
        className={
          className ? `size-4 text-muted-foreground ${className}` : 'size-4 text-muted-foreground'
        }
        strokeWidth={1.6}
      />
    </ContentStack>
  );
}
