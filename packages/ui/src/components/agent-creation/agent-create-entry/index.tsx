import FaceSlightlySmilingIcon from '@cherrystudio/app-icons/icons/face-slightly-smiling';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { type ReactNode, useRef, useState } from 'react';
import { Keyboard, type TextInputInstance, View } from 'react-native';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CONTENT_WIDTH_CLASSES, layoutSpacing, PageFooter } from '../../../layout';
import { Button } from '../../button';
import { Input } from '../../input';
import { Section } from '../../section';
import { TactilePressable } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph, type GlyphProps } from '../../typography/glyph';
import { AgentCreationHero } from '../agent-creation-hero';

export type AgentCreateEntryProps = {
  avatarAccessibilityLabel: string;
  canStart: boolean;
  emojiLabel: string;
  modelLabel: string;
  name: string;
  nameLabel: string;
  namePlaceholder: string;
  onChangeName: (value: string) => void;
  onChangePurpose: (value: string) => void;
  onOpenAvatarPicker: () => void;
  onOpenEmojiPicker: () => void;
  onOpenModelPicker: () => void;
  onRandomizeAvatar: () => void;
  onStartCreate: () => void;
  optionalLabel: string;
  popTrigger: number;
  purpose: string;
  purposeHint: string;
  purposeLabel: string;
  purposePlaceholder: string;
  randomAvatarLabel: string;
  renderAvatar: (size: number) => ReactNode;
  selectedModelIcon?: ReactNode;
  selectedModelName: string;
  startCreateLabel: string;
};

function AvatarAction({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: GlyphProps['icon'];
  label: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="min-w-0 flex-1"
      contentClassName="items-center gap-1"
      onPress={onPress}
      testID={testID}
    >
      <View className="size-11 items-center justify-center rounded-full bg-secondary">
        <Glyph icon={icon} size="control" />
      </View>
      <Typography.Caption align="center" numberOfLines={2}>
        {label}
      </Typography.Caption>
    </TactilePressable>
  );
}

export function AgentCreateEntry({
  avatarAccessibilityLabel,
  canStart,
  emojiLabel,
  modelLabel,
  name,
  nameLabel,
  namePlaceholder,
  onChangeName,
  onChangePurpose,
  onOpenAvatarPicker,
  onOpenEmojiPicker,
  onOpenModelPicker,
  onRandomizeAvatar,
  onStartCreate,
  optionalLabel,
  popTrigger,
  purpose,
  purposeHint,
  purposeLabel,
  purposePlaceholder,
  randomAvatarLabel,
  renderAvatar,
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
        <View className="w-full max-w-xs flex-row items-center self-center">
          <AvatarAction
            icon={RefreshCwIcon}
            label={randomAvatarLabel}
            onPress={onRandomizeAvatar}
            testID="agent-create-random-avatar-button"
          />
          <AgentCreationHero
            accessibilityLabel={avatarAccessibilityLabel}
            onPress={() => {
              Keyboard.dismiss();
              onOpenAvatarPicker();
            }}
            popTrigger={popTrigger}
            renderAvatar={renderAvatar}
            showEditBadge
            testID="agent-create-avatar-button"
            variant="entry"
          />
          <AvatarAction
            icon={FaceSlightlySmilingIcon}
            label={emojiLabel}
            onPress={() => {
              Keyboard.dismiss();
              onOpenEmojiPicker();
            }}
            testID="agent-create-emoji-button"
          />
        </View>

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
