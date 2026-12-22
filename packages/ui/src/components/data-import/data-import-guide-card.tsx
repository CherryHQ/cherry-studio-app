import InfoIcon from '@cherrystudio/app-icons/icons/info';
import { Pressable, Text, View } from 'react-native';

import { PanelChevron } from '../disclosure/disclosure-chevron';
import { DisclosureContent } from '../disclosure/disclosure-content';
import { Typography } from '../typography';

export type DataImportGuideCardProps = {
  title: string;
  steps: readonly string[];
  expanded: boolean;
  onToggle: () => void;
  testID?: string;
};

/** Collapsible numbered step guide card for obtaining a valid export link. */
export function DataImportGuideCard({
  title,
  steps,
  expanded,
  onToggle,
  testID,
}: DataImportGuideCardProps) {
  return (
    <View
      className="overflow-hidden rounded-3xl border border-border-subtle border-continuous bg-card"
      testID={testID}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        className="flex-row items-center gap-2.5 rounded-3xl px-4 py-3.5 active:bg-secondary/60"
        onPress={onToggle}
        testID={testID ? `${testID}-toggle` : undefined}
      >
        <InfoIcon accessible={false} className="size-4 shrink-0 text-muted-foreground" />
        <Typography.Compact emphasis="medium" fit="remaining">
          {title}
        </Typography.Compact>
        <PanelChevron expanded={expanded} />
      </Pressable>
      <DisclosureContent animateOnMount={false}>
        {expanded ? (
          <View>
            <View className="mx-4 h-px bg-border-subtle" />
            <View className="gap-3 px-4 py-3.5">
              {steps.map((step, index) => (
                <View key={step} className="flex-row items-start gap-2.5">
                  <View className="mt-0.5 size-5 shrink-0 items-center justify-center rounded-full bg-secondary">
                    <Text className="text-xs font-semibold tabular-nums text-foreground">
                      {index + 1}
                    </Text>
                  </View>
                  <Typography.Compact fit="remaining" tone="muted">
                    {step}
                  </Typography.Compact>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </DisclosureContent>
    </View>
  );
}
