import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';

import {
  type UserQuestionFormProps,
  useUserQuestionForm,
} from '../UserQuestionSheet/useUserQuestionForm';
import {
  CollapsedInteractionBar,
  DockActionPill,
  DockCardSurface,
  DockCompactPill,
  DockHeader,
  DockPreviewStrip,
  InlineGuidanceRow,
  type InteractionDetailPayload,
  NumberedOptionRow,
} from './InteractionDockPrimitives';

export type LocalQuestionDockProps = UserQuestionFormProps & {
  collapsed: boolean;
  onCollapse: () => void;
  onExpand: () => void;
  onShowDetail: (detail: InteractionDetailPayload) => void;
  open: boolean;
};

/** Renders local and legacy desktop questions inside the unified floating bottom dock while retaining drafts. */
export function LocalQuestionDock({
  collapsed,
  onCollapse,
  onExpand,
  onShowDetail,
  open,
  ...formProps
}: LocalQuestionDockProps) {
  const { t } = useTranslation();
  const form = useUserQuestionForm(formProps);

  if (!open) return null;

  if (collapsed) {
    return <CollapsedInteractionBar onExpand={onExpand} title={form.question.question} />;
  }

  const total = form.questions.length;
  const hasTextChanges = Boolean(form.question.textChanges?.length);
  const progressText =
    total > 1
      ? t('chat.question.progress', { current: form.index + 1, total })
      : form.question.header;
  const subtitleParts = [
    progressText,
    !form.isReview && form.question.selection === 'multiple'
      ? t('chat.interaction.multiSelect')
      : undefined,
  ].filter(Boolean);
  const subtitle = subtitleParts.length ? subtitleParts.join(' · ') : undefined;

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

  return (
    <DockCardSurface testID="user-question-dock">
      <DockHeader
        disableNext={form.locked || form.index >= total - 1}
        disablePrevious={form.locked || form.index === 0}
        onCollapse={onCollapse}
        onNext={() => form.navigate(form.index + 1)}
        onPrevious={() => form.navigate(form.index - 1)}
        showStepper={total > 1}
        subtitle={subtitle}
        title={form.question.question}
      />
      {form.question.description ? (
        <Text className="text-muted-foreground text-xs" selectable>
          {form.question.description}
        </Text>
      ) : null}
      {!form.isReview && form.question.options.length ? (
        <ScrollView
          className="max-h-60"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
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
        </ScrollView>
      ) : null}
      {hasTextChanges ? (
        <DockPreviewStrip
          onPress={() =>
            onShowDetail({
              changes: form.question.textChanges ?? [],
              kind: 'changes',
              title: form.question.question,
            })
          }
          preview={{
            kind: 'summary',
            text:
              form.question.textChanges?.map((change) => change.reason).find(Boolean) ??
              t('chat.interaction.viewDetails'),
          }}
        />
      ) : null}
      {form.answer.skipped ? (
        <Text className="text-muted-foreground text-xs">{t('chat.question.skipped')}</Text>
      ) : null}
      {form.failed ? (
        <Text accessibilityRole="alert" className="text-error text-xs">
          {t('chat.question.failed')}
        </Text>
      ) : null}
      {form.isReview ? (
        <View className="gap-2.5">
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
        </View>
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
      )}
    </DockCardSurface>
  );
}
