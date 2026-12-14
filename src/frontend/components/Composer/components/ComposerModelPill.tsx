import { Composer, LockedMark, LockedTrigger, Typography } from '@cherrystudio/ui/components';
import { type PropsWithChildren, type ReactNode, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import { useModelChoice } from '@/frontend/components/Policy';

import { useComposerPresentationActions } from '../context/ComposerProvider';

type ComposerModelPillProps = PropsWithChildren<{
  disabled?: boolean;
  hideLabel?: boolean;
  /** Composed model icon; the pill falls back to the label's initial. */
  icon?: ReactNode;
  label?: string;
  onPress: () => void;
  renderLabel?: (label: string) => ReactNode;
}>;

/**
 * The model button. `children` trail the label inside the pill, for whatever
 * the caller wants said about the model — chat puts its reasoning effort there.
 */
export function ComposerModelPill(props: ComposerModelPillProps) {
  const { isLocked } = useModelChoice();
  const pill = (
    <ComposerModelPillButton {...props} disabled={isLocked || props.disabled}>
      {props.children}
      {isLocked && props.label ? <LockedMark className="size-3.5" /> : null}
    </ComposerModelPillButton>
  );
  return isLocked && !props.disabled && props.label ? (
    <LockedTrigger accessibilityLabel={props.label}>{pill}</LockedTrigger>
  ) : (
    pill
  );
}

/** A model trigger whose availability comes from the owning catalog. */
export function ComposerModelPillButton({
  children,
  disabled,
  hideLabel,
  icon,
  label,
  onPress,
  renderLabel,
  testID = 'composer-model-button',
}: ComposerModelPillProps & { testID?: string }) {
  const { t } = useTranslation();
  const { runInputReplacement } = useComposerPresentationActions();

  const handlePress = useCallback(() => {
    if (!disabled) void runInputReplacement(onPress);
  }, [disabled, onPress, runInputReplacement]);

  if (!label) {
    return (
      <Composer.Pill
        accessibilityLabel={t('chat.model.select')}
        disabled={disabled}
        onPress={handlePress}
        testID={testID}
      >
        <Text className="min-w-0 shrink font-semibold text-foreground text-sm" numberOfLines={1}>
          {t('chat.model.select')}
        </Text>
      </Composer.Pill>
    );
  }

  return (
    <Composer.Pill
      accessibilityLabel={label}
      disabled={disabled}
      icon={
        icon ?? (
          <Typography.Compact emphasis="strong">
            {label.trim().charAt(0).toUpperCase() || 'M'}
          </Typography.Compact>
        )
      }
      onPress={handlePress}
      testID={testID}
    >
      {hideLabel ? null : renderLabel ? (
        renderLabel(label)
      ) : (
        <Text className="min-w-0 shrink font-semibold text-foreground text-sm" numberOfLines={1}>
          {label}
        </Text>
      )}
      {children}
    </Composer.Pill>
  );
}
