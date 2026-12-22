import { InteractionCard, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { KeyboardController } from 'react-native-keyboard-controller';

import {
  type UserQuestionFormProps,
  useUserQuestionForm,
} from '../UserQuestionSheet/useUserQuestionForm';
import { DockHeader, DockPreviewStrip } from './InteractionDockContent';
import { QuestionControl } from './QuestionControl';

export type LocalQuestionDockProps = UserQuestionFormProps & {
  avoidKeyboard?: boolean;
  collapsed: boolean;
  onCollapse: () => void;
  onHeightChange?: (height: number) => void;
  open: boolean;
  subtitle?: string;
};

/** Renders local and legacy desktop questions inside the unified bottom-sheet dock while retaining drafts. */
export function LocalQuestionDock({
  avoidKeyboard = true,
  collapsed,
  onCollapse,
  onHeightChange,
  open,
  subtitle,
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
    <InteractionCard
      avoidKeyboard={avoidKeyboard}
      footer={
        form.isReview ? (
          <ContentStack gap="control">
            {form.question.options.map((option, index) => (
              <InteractionCard.Action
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
        ) : form.question.control ? (
          <QuestionControl
            key={form.question.id}
            control={form.question.control}
            form={form}
            advance={advance}
            actionLabel={actionLabel}
          />
        ) : (
          <InteractionCard.Guidance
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
            <InteractionCard.Action
              compact
              disabled={form.locked || !form.canAct}
              label={actionLabel}
              loading={form.busy}
              onPress={advance}
              testID="user-question-action"
              tone={form.action === 'skip' ? 'secondary' : 'primary'}
            />
          </InteractionCard.Guidance>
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
          subtitle={subtitle}
          title={form.question.question}
        />
      }
      onHeightChange={onHeightChange}
      testID="user-question-dock"
    >
      {hasBody ? (
        <InteractionCard.Body>
          {form.question.description ? (
            <Typography.Caption selectable>{form.question.description}</Typography.Caption>
          ) : null}
          {hasOptions ? (
            <ContentStack>
              {form.question.options.map((option, index) => (
                <InteractionCard.Option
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
            </ContentStack>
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
          {form.answer.skipped && !form.question.control ? (
            <Typography.Caption>{t('chat.question.skipped')}</Typography.Caption>
          ) : null}
          {form.failed ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t('chat.question.failed')}
            </Typography.Caption>
          ) : null}
        </InteractionCard.Body>
      ) : null}
    </InteractionCard>
  );
}
