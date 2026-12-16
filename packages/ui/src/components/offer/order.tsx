import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import { Text, View } from 'react-native';

import { ContentStack, Inline } from '../../layout/content-stack';
import { useThemeColor } from '../../utils/use-theme-color';
import { Button } from '../button';
import type { ImageProps } from '../image';
import { Spinner } from '../loading/spinner';
import { Typography } from '../typography';
import { Usage } from './usage';

function Header({
  title,
  back,
}: {
  title: string;
  back: { label: string; onPress: () => void; testID?: string };
}) {
  return (
    <Inline gap="compact">
      <View className="w-11 items-center">
        <Button
          accessibilityLabel={back.label}
          hitSlop={5}
          icon={<ChevronLeftIcon />}
          onPress={back.onPress}
          shape="pill"
          size="sm"
          testID={back.testID}
          variant="secondary"
        />
      </View>
      <Typography.Body accessibilityRole="header" align="center" emphasis="strong" fit="fill">
        {title}
      </Typography.Body>
      <View className="w-11" />
    </Inline>
  );
}
type SummaryProps = {
  title: string;
  source: ImageProps['source'];
  intervalLabel?: string;
  amount?: string;
  details: readonly { label: string; value: string }[];
};
function Summary({ title, source, intervalLabel, amount, details }: SummaryProps) {
  return (
    <>
      <View className="flex-row items-center justify-between gap-3 rounded-2xl border-continuous border border-border bg-card px-4 py-3">
        <Inline gap="control" size="remaining">
          <Usage.Mark size="order" source={source} />
          <ContentStack size="remaining">
            <Text className="font-semibold text-foreground">{title}</Text>
            {intervalLabel ? <Typography.Caption>{intervalLabel}</Typography.Caption> : null}
          </ContentStack>
        </Inline>
        {amount ? (
          <Typography.Heading align="right" emphasis="bold" fit="fixed" format="numeric">
            {amount}
          </Typography.Heading>
        ) : null}
      </View>
      <View className="rounded-2xl border-continuous border border-border bg-card">
        {details.map(({ label, value }, index) => (
          <View key={label}>
            {index > 0 ? <View className="h-px bg-border/60" /> : null}
            <View className="flex-row items-center justify-between gap-3 px-4 py-2.5">
              <Typography.Description fit="shrink">{label}</Typography.Description>
              <Typography.Compact align="right" emphasis="medium" fit="shrink" format="numeric">
                {value}
              </Typography.Compact>
            </View>
          </View>
        ))}
      </View>
    </>
  );
}

function Loading({ children }: { children: string }) {
  return (
    <Text accessibilityLiveRegion="polite" className="p-3 text-center text-muted-foreground">
      {children}
    </Text>
  );
}
function Status({
  title,
  hint,
  busy,
  testID,
}: {
  title: string;
  hint: string;
  busy?: boolean;
  testID?: string;
}) {
  const foregroundColor = useThemeColor('foreground');
  return (
    <View
      accessibilityLiveRegion="polite"
      className="items-center gap-1.5 rounded-2xl border-continuous border border-border bg-secondary px-4 py-3.5"
      testID={testID}
    >
      {busy ? <Spinner color={foregroundColor} size="sm" /> : null}
      <Typography.Compact align="center" emphasis="medium">
        {title}
      </Typography.Compact>
      <Typography.Caption align="center">{hint}</Typography.Caption>
    </View>
  );
}
function PolicyLink({ children, onPress }: { children: string; onPress: () => void }) {
  return (
    <Text
      accessibilityRole="link"
      className="self-center text-xs text-muted-foreground underline"
      onPress={onPress}
    >
      {children}
    </Text>
  );
}

export const Order = { Header, Summary, Loading, Status, PolicyLink } as const;
