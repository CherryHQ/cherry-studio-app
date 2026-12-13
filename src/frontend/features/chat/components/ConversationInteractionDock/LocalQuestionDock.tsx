import { Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';

import {
  type UserQuestionFormProps,
  useUserQuestionForm,
} from '../UserQuestionSheet/useUserQuestionForm';
import {
  DockActionPill,
  DockCardSurface,
  DockCompactPill,
  DockHeader,
  DockPreviewStrip,
  InlineGuidanceRow,
  NumberedOptionRow,
} from './InteractionDockPrimitives';

export type LocalQuestionDockProps = UserQuestionFormProps & {
  avoidKeyboard?: boolean;
  collapsed: boolean;
  onCollapse: () => void;
  onHeightChange?: (height: number) => void;
  open: boolean;
};

/** Renders local and legacy desktop questions inside the unified bottom-sheet dock while retaining drafts. */
export function LocalQuestionDock({
  avoidKeyboard = true,
  collapsed,
  onCollapse,
  onHeightChange,
  open,
  ...formProps
}: LocalQuestionDockProps) {
  const { t } = useTranslation();
  const form = useUserQuestionForm(formProps);

  if (!open || collapsed) return null;

  const total = form.questions.length;
  const isStepper = total > 1;
  const hasTextChanges = Boolean(form.question.textChanges?.length);
  const stepLabel = isStepper
    ? t('chat.question.progress', { current: form.index + 1, total })
    : undefined;
  const stepAccessibilityLabel = isStepper
    ? t('chat.question.progressLabel', { current: form.index + 1, total })
    : undefined;
  const meta =
    !isStepper && !form.isReview && form.question.selection === 'multiple'
      ? t('chat.interaction.multiSelect')
      : undefined;

  const actionLabel = t(
    form.action === 'submit'
      ? 'chat.question.submit'
      : form.action === 'next'
        ? 'chat.question.next'
        : 'chat.question.skip',
  );

  const advance = () => {
    if (form.action === 'submit') void KeyboardController.dismiss();
    form.advance();
  };

  const hasOptions = !form.isReview && form.question.options.length > 0;
  const hasBody = Boolean(
    form.question.description || hasOptions || hasTextChanges || form.answer.skipped || form.failed,
  );

  return (
    <DockCardSurface
      avoidKeyboard={avoidKeyboard}
      footer={
        form.isReview ? (
          <ContentStack gap="control">
            {form.question.options.map((option, index) => (
              <DockActionPill
                key={option.id}
                disabled={form.locked}
                label={option.label}
                loading={form.busy && form.answer.selectedOptionIds.includes(option.id)}
                onPress={() => void form.respondOption(option.id)}
                testID={`user-question-decision-${option.id}`}
                tone={index === 0 ? 'primary' : 'secondary'}
              />
            ))}
          </ContentStack>
        ) : (
          <InlineGuidanceRow
            accessibilityLabel={form.question.input?.label ?? t('chat.question.custom')}
            disabled={form.locked}
            maxLength={form.question.input?.maxLength ?? 4000}
            onChangeText={form.setText}
            onSubmitEditing={advance}
            placeholder={form.question.input?.label ?? t('chat.question.custom')}
            returnKeyType={form.action === 'submit' ? 'done' : 'next'}
            testID="user-question-custom"
            value={form.answer.text}
          >
            <DockCompactPill
              disabled={form.locked || !form.canAct}
              label={actionLabel}
              loading={form.busy}
              onPress={advance}
              testID="user-question-action"
              variant={form.action === 'skip' ? 'outline' : 'default'}
            />
          </InlineGuidanceRow>
        )
      }
      footerBordered={!form.isReview}
      header={
        <DockHeader
          disableNext={form.locked || form.index >= total - 1}
          disablePrevious={form.locked || form.index === 0}
          meta={meta}
          onCollapse={onCollapse}
          onNext={() => form.navigate(form.index + 1)}
          onPrevious={() => form.navigate(form.index - 1)}
          showStepper={isStepper}
          stepAccessibilityLabel={stepAccessibilityLabel}
          stepLabel={stepLabel}
          title={form.question.question}
        />
      }
      onHeightChange={onHeightChange}
      testID="user-question-dock"
    >
      {hasBody ? (
        <ScrollView
          className="min-h-0 shrink"
          contentContainerClassName="gap-3 px-5 pb-3"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {form.question.description ? (
            <Typography.Caption selectable>{form.question.description}</Typography.Caption>
          ) : null}
          {hasOptions ? (
            <View>
              {form.question.options.map((option, index) => (
                <NumberedOptionRow
                  key={option.id}
                  description={option.description}
                  disabled={form.locked}
                  index={index}
                  label={option.label}
                  multiple={form.question.selection === 'multiple'}
                  onPress={() => form.select(option.id)}
                  selected={form.answer.selectedOptionIds.includes(option.id)}
                />
              ))}
            </View>
          ) : null}
          {hasTextChanges ? (
            <DockPreviewStrip
              detail={{
                changes: form.question.textChanges ?? [],
                kind: 'changes',
                title: form.question.question,
              }}
              detailKey={form.question.id}
              preview={{
                kind: 'summary',
                text:
                  form.question.textChanges?.map((change) => change.reason).find(Boolean) ??
                  t('chat.interaction.viewDetails'),
              }}
              testID="user-question-changes-preview"
            />
          ) : null}
          {form.answer.skipped ? (
            <Typography.Caption>{t('chat.question.skipped')}</Typography.Caption>
          ) : null}
          {form.failed ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t('chat.question.failed')}
            </Typography.Caption>
          ) : null}
        </ScrollView>
      ) : null}
    </DockCardSurface>
  );
}
