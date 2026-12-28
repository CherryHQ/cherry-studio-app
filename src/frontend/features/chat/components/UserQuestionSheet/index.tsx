import {
  BottomSheet,
  Button,
  Typography,
  InteractionCard,
  PageControls,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { KeyboardController } from 'react-native-keyboard-controller';

import { useComposerKeyboardInterruption } from '@/frontend/components/Composer';
import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import { useI18n } from '@/frontend/i18n';

import { type UserQuestionFormProps, useUserQuestionForm } from './useUserQuestionForm';

const ignoreClose = () => undefined;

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
  const { t } = useI18n();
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
  const actionVariant = form.action === 'skip' ? 'secondary' : 'default';
  const advance = () => {
    // Submitting ends typing at once rather than when the answered sheet closes.
    if (form.action === 'submit') void KeyboardController.dismiss();
    form.advance();
  };

  return (
    <BottomSheet
      avoidKeyboard
      closeAction={onClose ? { accessibilityLabel: t('common.cancel') } : undefined}
      dismissible={Boolean(onClose)}
      footer={
        <Inline gap="item">
          {total > 1 ? (
            // Browsing moves between questions without skipping; the action answers.
            <PageControls
              placement="footer"
              previousTestID="user-question-previous"
              nextTestID="user-question-next"
              previousLabel={t('chat.question.previous')}
              nextLabel={t('chat.question.next')}
              onPrevious={
                form.locked || form.index === 0 ? undefined : () => form.navigate(form.index - 1)
              }
              onNext={
                form.locked || form.index === total - 1
                  ? undefined
                  : () => form.navigate(form.index + 1)
              }
              pageLabel={t('chat.question.progressLabel', { current: form.index + 1, total })}
              countLabel={t('chat.question.progress', { current: form.index + 1, total })}
            />
          ) : null}
          {form.isReview ? (
            form.question.options.toReversed().map((option) => (
              <ContentStack key={option.id} size="fill">
                <Button
                  disabled={form.locked}
                  loading={form.busy && form.answer.selectedOptionIds.includes(option.id)}
                  onPress={() => void form.respondOption(option.id)}
                  testID={`user-question-decision-${option.id}`}
                  variant={option === form.question.options[0] ? 'default' : 'secondary'}
                >
                  <Button.Label>{option.label}</Button.Label>
                </Button>
              </ContentStack>
            ))
          ) : (
            <ContentStack size="fill">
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
                <Button.Label>{actionLabel}</Button.Label>
              </Button>
            </ContentStack>
          )}
        </Inline>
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
      <InteractionCard.SheetBody key={form.question.id}>
        {presentation === 'overlay' ? (
          <Typography.Body accessibilityRole="header" emphasis="strong">
            {form.question.question}
          </Typography.Body>
        ) : null}
        {form.question.description ? (
          <Typography.Description selectable>{form.question.description}</Typography.Description>
        ) : null}
        {!form.isReview && form.question.options.length ? (
          <ContentStack gap="compact">
            {form.question.options.map((option) => (
              <InteractionCard.Answer
                key={option.id}
                label={option.label}
                description={option.description}
                control={form.question.selection === 'multiple' ? 'checkbox' : 'radio'}
                selected={form.answer.selectedOptionIds.includes(option.id)}
                disabled={form.locked}
                onPress={() => form.select(option.id)}
              />
            ))}
          </ContentStack>
        ) : null}
        {form.question.textChanges?.map((change) => (
          <TextChangePreview key={change.before} change={change} t={t} />
        ))}
        {form.answer.skipped ? (
          <Typography.Compact tone="subtle">{t('chat.question.skipped')}</Typography.Compact>
        ) : null}
        {form.failed ? (
          <Typography.Compact accessibilityRole="alert" tone="error">
            {t('chat.question.failed')}
          </Typography.Compact>
        ) : null}
      </InteractionCard.SheetBody>
      {/* Outside the scroll view, so the keyboard shrinks the options instead of hiding it. */}
      {!form.isReview ? (
        <InteractionCard.Response
          accessibilityLabel={form.question.input?.label ?? t('chat.question.custom')}
          disabled={form.locked}
          maxLength={form.question.input?.maxLength ?? 4000}
          onChangeText={form.setText}
          onSubmitEditing={advance}
          placeholder={form.question.input?.label ?? t('chat.question.custom')}
          returnKeyType={form.action === 'submit' ? 'done' : 'next'}
          testID="user-question-custom"
          value={form.answer.text}
        />
      ) : null}
    </BottomSheet>
  );
}

export type {
  QuestionFormAnswer,
  QuestionFormOption,
  QuestionFormQuestion,
  UserQuestionFormProps,
} from './useUserQuestionForm';
