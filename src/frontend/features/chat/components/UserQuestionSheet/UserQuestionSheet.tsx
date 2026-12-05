import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { BottomSheet, Button, Input, SelectionIndicator } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';
import { useResolveClassNames } from 'uniwind';

import { useComposerKeyboardInterruption } from '@/frontend/components/Composer';
import { TextChangePreview } from '@/frontend/components/TextChangePreview';

import { type UserQuestionFormProps, useUserQuestionForm } from './useUserQuestionForm';

const ignoreClose = () => undefined;

/** Stacks review decision buttons when a 375px single row would crush labels beside the stepper. */
export function shouldStackReviewFooter(optionCount: number, hasStepper: boolean): boolean {
  return optionCount > 2 || (hasStepper && optionCount > 1);
}

export type UserQuestionSheetProps = UserQuestionFormProps & {
  open: boolean;
  /** User-started forms may be cancelled; pending conversation questions stay non-dismissible. */
  onClose?: () => void;
  onClosed?: () => void;
  presentation?: 'default' | 'overlay';
};

/** Asks one question at a time and retains drafts while its owner hides the request. */
export function UserQuestionSheet({
  onClose,
  onClosed,
  open,
  presentation = 'default',
  ...props
}: UserQuestionSheetProps) {
  const { t } = useTranslation();
  const form = useUserQuestionForm(props);
  useComposerKeyboardInterruption(open);
  const total = form.questions.length;
  const hasTextChanges = Boolean(form.question.textChanges?.length);
  const actionLabel = t(
    form.action === 'submit'
      ? 'chat.question.submit'
      : form.action === 'next'
        ? 'chat.question.next'
        : 'chat.question.skip',
  );
  // Skipping is the quiet way out; an answer turns the action into the filled next step.
  const actionVariant = form.action === 'skip' ? 'tonal' : 'default';
  // The free-text field matches the option cards it continues.
  const fieldStyle = useResolveClassNames('min-h-13 rounded-xl px-4');
  const advance = () => {
    // Submitting ends typing at once rather than when the answered sheet closes.
    if (form.action === 'submit') void KeyboardController.dismiss();
    form.advance();
  };

  const stepperNode =
    total > 1 ? (
      // Browsing moves between questions without skipping; the action answers.
      <View className="min-h-11 shrink-0 flex-row items-center rounded-xl bg-secondary">
        <Button
          accessibilityLabel={t('chat.question.previous')}
          disabled={form.locked || form.index === 0}
          icon={<ChevronLeftIcon />}
          onPress={() => form.navigate(form.index - 1)}
          size="sm"
          testID="user-question-previous"
          variant="ghost"
        />
        <Text
          accessibilityLabel={t('chat.question.progressLabel', {
            current: form.index + 1,
            total,
          })}
          accessibilityLiveRegion="polite"
          className="font-medium text-foreground text-sm tabular-nums"
          numberOfLines={1}
        >
          {t('chat.question.progress', { current: form.index + 1, total })}
        </Text>
        <Button
          accessibilityLabel={t('chat.question.next')}
          disabled={form.locked || form.index === total - 1}
          icon={<ChevronRightIcon />}
          onPress={() => form.navigate(form.index + 1)}
          size="sm"
          testID="user-question-next"
          variant="ghost"
        />
      </View>
    ) : null;

  const stackReviewFooter =
    form.isReview && shouldStackReviewFooter(form.question.options.length, total > 1);

  const reviewOptionButtons = form.question.options.toReversed().map((option) => (
    <View
      key={option.id}
      className={form.question.options.length > 2 ? undefined : 'min-w-0 flex-1'}
    >
      <Button
        disabled={form.locked}
        loading={form.busy && form.answer.selectedOptionIds.includes(option.id)}
        onPress={() => void form.respondOption(option.id)}
        testID={`user-question-decision-${option.id}`}
        variant={option === form.question.options[0] ? 'default' : 'secondary'}
      >
        <Button.Label numberOfLines={1}>{option.label}</Button.Label>
      </Button>
    </View>
  ));

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={onClose ? { accessibilityLabel: t('common.cancel') } : undefined}
      dismissible={Boolean(onClose)}
      footer={
        stackReviewFooter ? (
          <View className="gap-2.5">
            {stepperNode ? <View className="self-start">{stepperNode}</View> : null}
            <View className={form.question.options.length > 2 ? 'gap-2' : 'flex-row gap-3'}>
              {reviewOptionButtons}
            </View>
          </View>
        ) : (
          <View className="flex-row items-center gap-3">
            {stepperNode}
            {form.isReview ? (
              reviewOptionButtons
            ) : (
              <View className="min-w-0 flex-1">
                {/* Remount on a variant change: switching the mounted button from secondary to
                  default in place left its label invisible on iOS. */}
                <Button
                  key={actionVariant}
                  disabled={form.locked || !form.canAct}
                  loading={form.busy}
                  onPress={advance}
                  testID="user-question-action"
                  variant={actionVariant}
                >
                  <Button.Label numberOfLines={1}>{actionLabel}</Button.Label>
                </Button>
              </View>
            )}
          </View>
        )
      }
      onClose={onClose ?? ignoreClose}
      onClosed={onClosed}
      open={open}
      presentation={presentation}
      size={presentation === 'overlay' ? 'full' : hasTextChanges ? 'large' : 'medium'}
      testID="user-question-sheet"
      // The question is the sheet's subject, so it titles the sheet and is never truncated.
      title={form.question.question}
      titleVariant="prompt"
    >
      <ScrollView
        key={form.question.id}
        className="min-h-0 flex-1"
        contentContainerClassName="gap-4 px-5 pb-4"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {presentation === 'overlay' ? (
          <Text accessibilityRole="header" className="font-semibold text-base text-foreground">
            {form.question.question}
          </Text>
        ) : null}
        {form.question.description ? (
          <Text className="text-sm text-muted-foreground" selectable>
            {form.question.description}
          </Text>
        ) : null}
        {!form.isReview && form.question.options.length ? (
          <View className="gap-2">
            {form.question.options.map((option) => {
              const selected = form.answer.selectedOptionIds.includes(option.id);
              return (
                <Pressable
                  key={option.id}
                  accessibilityLabel={option.label}
                  accessibilityHint={option.description}
                  accessibilityRole={form.question.selection === 'multiple' ? 'checkbox' : 'radio'}
                  accessibilityState={{ checked: selected, disabled: form.locked }}
                  className={`min-h-13 flex-row items-center gap-3 rounded-xl border px-4 py-3 active:opacity-70 ${selected ? 'border-border-selected bg-secondary' : 'border-border bg-field'}`}
                  disabled={form.locked}
                  onPress={() => form.select(option.id)}
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="font-medium text-base text-foreground">{option.label}</Text>
                    {option.description ? (
                      <Text className="text-foreground-tertiary text-sm">{option.description}</Text>
                    ) : null}
                  </View>
                  <SelectionIndicator
                    control={form.question.selection === 'multiple' ? 'checkbox' : 'radio'}
                    selected={selected}
                  />
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {form.question.textChanges?.map((change) => (
          <TextChangePreview key={change.before} change={change} t={t} />
        ))}
        {form.answer.skipped ? (
          <Text className="text-foreground-tertiary text-sm">{t('chat.question.skipped')}</Text>
        ) : null}
        {form.failed ? (
          <Text accessibilityRole="alert" className="text-sm text-error">
            {t('chat.question.failed')}
          </Text>
        ) : null}
      </ScrollView>
      {/* Outside the scroll view, so the keyboard shrinks the options instead of hiding it. */}
      {!form.isReview ? (
        <View className="px-5 pb-3">
          <Input
            accessibilityLabel={form.question.input?.label ?? t('chat.question.custom')}
            disabled={form.locked}
            maxLength={form.question.input?.maxLength ?? 4000}
            onChangeText={form.setText}
            onSubmitEditing={advance}
            placeholder={form.question.input?.label ?? t('chat.question.custom')}
            returnKeyType={form.action === 'submit' ? 'done' : 'next'}
            style={fieldStyle}
            testID="user-question-custom"
            value={form.answer.text}
          />
        </View>
      ) : null}
    </BottomSheet>
  );
}
