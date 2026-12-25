import PaletteIcon from '@cherrystudio/app-icons/icons/palette';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import type { ReactNode } from 'react';
import { Keyboard, View } from 'react-native';

import { CONTENT_WIDTH_CLASSES, KeyboardForm } from '../../../layout';
import { Button } from '../../button';
import { Input } from '../../input';
import { Section } from '../../section';
import { TactilePressable } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';
import { AgentCreationHero } from '../agent-creation-hero';

export type AgentCreateEntryProps = {
  avatarAccessibilityLabel: string;
  canStart: boolean;
  customizeAvatarLabel: string;
  headerHeight: number;
  modelLabel: string;
  modelRowLabel: string;
  name: string;
  nameLabel: string;
  namePlaceholder: string;
  onChangeName: (value: string) => void;
  onChangePurpose: (value: string) => void;
  onOpenAvatarPicker: () => void;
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

/**
 * Single-screen Agent creation entry:
 * Avatar hero -> Name -> Optional Purpose -> Chat Model -> Sticky pill CTA.
 */
export function AgentCreateEntry({
  avatarAccessibilityLabel,
  canStart,
  customizeAvatarLabel,
  headerHeight,
  modelLabel,
  modelRowLabel,
  name,
  nameLabel,
  namePlaceholder,
  onChangeName,
  onChangePurpose,
  onOpenAvatarPicker,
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
  return (
    <KeyboardForm
      footer={
        <View className={`mx-auto ${CONTENT_WIDTH_CLASSES.reading}`}>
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
        </View>
      }
      headerHeight={headerHeight}
      layout="column"
    >
      <View className="items-center gap-2.5">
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
        <View className="flex-row items-center justify-center gap-2.5">
          <TactilePressable
            accessibilityLabel={randomAvatarLabel}
            accessibilityRole="button"
            onPress={() => {
              Keyboard.dismiss();
              onRandomizeAvatar();
            }}
            testID="agent-create-random-avatar-button"
          >
            <View className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card px-3.5 py-1.5">
              <Glyph icon={RefreshCwIcon} size="caption" tone="muted" />
              <Typography.Compact emphasis="medium">{randomAvatarLabel}</Typography.Compact>
            </View>
          </TactilePressable>
          <TactilePressable
            accessibilityLabel={customizeAvatarLabel}
            accessibilityRole="button"
            onPress={() => {
              Keyboard.dismiss();
              onOpenAvatarPicker();
            }}
            testID="agent-create-customize-avatar-button"
          >
            <View className="flex-row items-center gap-1.5 rounded-full border border-border-subtle bg-card px-3.5 py-1.5">
              <Glyph icon={PaletteIcon} size="caption" tone="muted" />
              <Typography.Compact emphasis="medium">{customizeAvatarLabel}</Typography.Compact>
            </View>
          </TactilePressable>
        </View>
      </View>

      <View className="gap-2">
        <Typography.Compact emphasis="medium" tone="muted">
          {nameLabel}
        </Typography.Compact>
        <View className="rounded-2xl border border-border-subtle bg-card px-4 py-3">
          <Input
            accessibilityLabel={nameLabel}
            autoCorrect={false}
            className="text-base font-medium text-foreground"
            onChangeText={onChangeName}
            placeholder={namePlaceholder}
            returnKeyType="next"
            testID="agent-create-name-input"
            value={name}
            variant="bare"
          />
        </View>
      </View>

      <View className="gap-2">
        <View className="flex-row items-center justify-between px-1">
          <Typography.Compact emphasis="medium" tone="muted">
            {purposeLabel}
          </Typography.Compact>
          <Typography.Compact tone="muted">{optionalLabel}</Typography.Compact>
        </View>
        <View className="rounded-2xl border border-border-subtle bg-card px-4 py-3">
          <Input
            accessibilityLabel={purposeLabel}
            className="min-h-24 text-base text-foreground"
            multiline
            onChangeText={onChangePurpose}
            placeholder={purposePlaceholder}
            testID="agent-create-purpose-input"
            textAlignVertical="top"
            value={purpose}
            variant="bare"
          />
        </View>
        <Typography.Compact tone="muted">{purposeHint}</Typography.Compact>
      </View>

      <View className="gap-2">
        <Typography.Compact emphasis="medium" tone="muted">
          {modelLabel}
        </Typography.Compact>
        <Section>
          <Section.SelectItem
            label={modelRowLabel}
            onPress={() => {
              Keyboard.dismiss();
              onOpenModelPicker();
            }}
            testID="agent-create-model-button"
            value={selectedModelName}
            valueLeading={selectedModelIcon}
          />
        </Section>
      </View>
    </KeyboardForm>
  );
}
