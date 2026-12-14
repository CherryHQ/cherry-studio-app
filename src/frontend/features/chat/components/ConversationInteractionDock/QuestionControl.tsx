import { Input, InteractionCard, Slider, Switch, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import type { AgentUserQuestion } from '@/shared/contracts/agent';

import type { useUserQuestionForm } from '../UserQuestionSheet/useUserQuestionForm';

type Props = {
  control: NonNullable<AgentUserQuestion['control']>;
  form: ReturnType<typeof useUserQuestionForm>;
  actionLabel: string;
  advance: () => void;
};

export function QuestionControl({ control, form, actionLabel, advance }: Props) {
  const { t } = useTranslation();
  const { answer, locked, question, proposed, setText } = form;
  const value = proposed ?? answer.text;
  const display =
    control.kind === 'switch'
      ? t(value === 'true' ? 'chat.interactive.on' : 'chat.interactive.off')
      : value;
  return (
    <ContentStack gap="item">
      {control.kind === 'switch' ? (
        <Inline align="center" justify="between">
          <Typography.Body>{answer.skipped ? t('chat.question.skipped') : display}</Typography.Body>
          <Switch
            disabled={locked}
            accessibilityLabel={question.question}
            value={value === 'true'}
            onValueChange={(next) => setText(String(next))}
          />
        </Inline>
      ) : control.kind === 'slider' ? (
        <ContentStack gap="compact">
          <Typography.Heading format="numeric">
            {answer.skipped ? t('chat.question.skipped') : value}
          </Typography.Heading>
          <Slider
            accessibilityLabel={question.question}
            disabled={locked}
            min={control.min}
            max={control.max}
            step={1}
            minimumValueLabel={String(control.min)}
            maximumValueLabel={String(control.max)}
            value={Number(value || control.min)}
            onValueChange={(next) => setText(String(next))}
          />
        </ContentStack>
      ) : (
        <ContentStack gap="tight">
          <Typography.Caption tone={form.invalid ? 'error' : undefined}>
            {answer.skipped ? t('chat.question.skipped') : `${control.min} – ${control.max}`}
          </Typography.Caption>
          <Input
            accessibilityLabel={question.question}
            keyboardType="number-pad"
            disabled={locked}
            invalid={form.invalid}
            maxLength={7}
            value={value}
            onChangeText={setText}
            onSubmitEditing={advance}
          />
        </ContentStack>
      )}
      <Inline gap="compact" align="center">
        {form.allowSkip && !answer.skipped && form.action !== 'skip' ? (
          <InteractionCard.Action
            disabled={locked}
            label={t('chat.question.skip')}
            onPress={form.skip}
            tone="secondary"
          />
        ) : null}
        <ContentStack size="fill">
          <InteractionCard.Action
            disabled={locked || !form.canAct}
            loading={form.busy}
            onPress={advance}
            label={proposed !== undefined ? `${actionLabel} · ${display}` : actionLabel}
            testID="user-question-action"
            tone={form.action === 'skip' ? 'secondary' : 'primary'}
          />
        </ContentStack>
      </Inline>
    </ContentStack>
  );
}
