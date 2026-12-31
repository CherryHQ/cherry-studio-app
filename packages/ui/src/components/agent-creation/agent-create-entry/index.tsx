import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Button } from '@ui/components/button';
import { Input } from '@ui/components/input';
import { Section } from '@ui/components/section';
import { Typography } from '@ui/components/typography';
import { CONTENT_WIDTH_CLASSES } from '@ui/layout/content-width';
import { PageFooter } from '@ui/layout/page-footer';
import { layoutSpacing } from '@ui/layout/spacing';
import { type ReactNode, useRef, useState } from 'react';
import { Keyboard, type TextInputInstance, View } from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type AgentCreateEntryProps = {
  avatar: ReactNode;
  canStart: boolean;
  modelLabel: string;
  name: string;
  nameLabel: string;
  namePlaceholder: string;
  onChangeName: (value: string) => void;
  onChangePurpose: (value: string) => void;
  onOpenModelPicker: () => void;
  onStartCreate: () => void;
  optionalLabel: string;
  purpose: string;
  purposeHint: string;
  purposeLabel: string;
  purposePlaceholder: string;
  selectedModelIcon?: ReactNode;
  selectedModelName: string;
  startCreateLabel: string;
};

export function AgentCreateEntry({
  avatar,
  canStart,
  modelLabel,
  name,
  nameLabel,
  namePlaceholder,
  onChangeName,
  onChangePurpose,
  onOpenModelPicker,
  onStartCreate,
  optionalLabel,
  purpose,
  purposeHint,
  purposeLabel,
  purposePlaceholder,
  selectedModelIcon,
  selectedModelName,
  startCreateLabel,
}: AgentCreateEntryProps) {
  const purposeRef = useRef<TextInputInstance>(null);
  const { bottom } = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const openedOffset = Math.max(0, bottom - layoutSpacing.pageGutter);
  const actionClearance = Math.max(0, footerHeight - openedOffset);

  return (
    <View className="flex-1 bg-background">
      <KeyboardAwareScrollView
        bottomOffset={actionClearance + layoutSpacing.keyboardClearance}
        className="flex-1"
        contentContainerClassName={`mx-auto ${CONTENT_WIDTH_CLASSES.reading} gap-5 px-4 py-5`}
        contentInsetAdjustmentBehavior="never"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View className="items-center py-3">{avatar}</View>

        <View className="gap-2">
          <Typography.Compact emphasis="medium">{nameLabel}</Typography.Compact>
          <Input
            accessibilityLabel={nameLabel}
            autoCorrect={false}
            className="min-h-12 rounded-2xl font-medium"
            onChangeText={onChangeName}
            onSubmitEditing={() => purposeRef.current?.focus()}
            placeholder={namePlaceholder}
            returnKeyType="next"
            submitBehavior="submit"
            testID="agent-create-name-input"
            value={name}
          />
        </View>

        <View className="gap-2">
          <View className="flex-row flex-wrap items-center justify-between gap-x-2">
            <Typography.Compact emphasis="medium">{purposeLabel}</Typography.Compact>
            <Typography.Caption>{optionalLabel}</Typography.Caption>
          </View>
          <Input
            ref={purposeRef}
            accessibilityHint={purposeHint}
            accessibilityLabel={purposeLabel}
            className="rounded-2xl"
            multiline
            onChangeText={onChangePurpose}
            placeholder={purposePlaceholder}
            testID="agent-create-purpose-input"
            textAlignVertical="top"
            value={purpose}
          />
          <Typography.Caption>{purposeHint}</Typography.Caption>
        </View>

        <Section>
          <Section.SelectItem
            label={modelLabel}
            onPress={() => {
              Keyboard.dismiss();
              onOpenModelPicker();
            }}
            testID="agent-create-model-button"
            value={selectedModelName}
            valueLeading={selectedModelIcon}
          />
        </Section>
      </KeyboardAwareScrollView>
      <KeyboardStickyView
        offset={{ opened: openedOffset }}
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
      >
        <PageFooter>
          <Button
            disabled={!canStart}
            icon={<SparklesIcon />}
            onPress={() => {
              Keyboard.dismiss();
              onStartCreate();
            }}
            shape="pill"
            size="lg"
            testID="agent-create-submit-button"
          >
            {startCreateLabel}
          </Button>
        </PageFooter>
      </KeyboardStickyView>
    </View>
  );
}
