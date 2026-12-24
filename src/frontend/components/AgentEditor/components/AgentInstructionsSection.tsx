import {
  BottomSheet,
  Button,
  Section,
  TactilePressable,
  Typography,
  LongText,
} from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

type AgentInstructionsFieldProps = {
  onBlur: () => void;
  onChangeText: (value: string) => void;
  value: string;
};

/** Both entries edit the same draft in the existing instructions sheet. */
export function AgentInstructionsSection({
  entry,
  onBlur,
  onChangeText,
  value,
}: AgentInstructionsFieldProps & {
  entry: 'preview' | 'button';
}) {
  const { t } = useTranslation();
  const [isPresented, setIsPresented] = useState(false);
  const open = () => {
    Keyboard.dismiss();
    setIsPresented(true);
  };

  const preview = (
    <LongText.Preview
      testID="agent-instructions-preview"
      value={value}
      placeholder={t('agent.form.instructionsPlaceholder')}
    />
  );
  return (
    <>
      <Section>
        <Section.Header title={t('agent.form.instructions')}>
          {entry === 'button' ? (
            <Button
              touchTarget="compact"
              onPress={open}
              size="inline"
              testID="agent-instructions-edit"
              variant="ghost"
            >
              <Typography.Compact emphasis="medium" tone="primary">
                {t('common.edit')}
              </Typography.Compact>
            </Button>
          ) : null}
        </Section.Header>
        {entry === 'preview' ? (
          <TactilePressable
            accessibilityLabel={t('agent.form.instructions')}
            accessibilityRole="button"
            accessibilityValue={{ text: value || t('agent.form.instructionsPlaceholder') }}
            onPress={open}
            testID="agent-instructions-edit"
          >
            {preview}
          </TactilePressable>
        ) : (
          preview
        )}
      </Section>
      {isPresented ? (
        <AgentInstructionsSheet
          onBlur={onBlur}
          onChangeText={onChangeText}
          onClosed={() => setIsPresented(false)}
          value={value}
        />
      ) : null}
    </>
  );
}

function AgentInstructionsSheet({
  onBlur,
  onChangeText,
  onClosed,
  value,
}: AgentInstructionsFieldProps & {
  onClosed: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const close = () => {
    Keyboard.dismiss();
    onBlur();
    setOpen(false);
  };

  return (
    <BottomSheet
      avoidKeyboard
      dismissible={false}
      headerAction={
        <Button
          touchTarget="body"
          onPress={close}
          size="inline"
          testID="agent-instructions-done"
          variant="ghost"
        >
          <Typography.Body emphasis="medium" tone="primary">
            {t('common.done')}
          </Typography.Body>
        </Button>
      }
      onBack={close}
      onClose={close}
      onClosed={onClosed}
      open={open}
      presentation="default"
      size="full"
      testID="agent-instructions-sheet"
      title={t('agent.form.instructions')}
    >
      <LongText.Editor
        accessibilityLabel={t('agent.form.instructions')}
        onBlur={onBlur}
        onChangeText={onChangeText}
        placeholder={t('agent.form.instructionsPlaceholder')}
        testID="agent-instructions-input"
        value={value}
      />
    </BottomSheet>
  );
}
