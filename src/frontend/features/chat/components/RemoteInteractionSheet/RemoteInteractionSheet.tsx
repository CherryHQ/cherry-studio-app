/* oxlint-disable react/no-array-index-key -- Desktop's immutable blocks, entries, and notices do not have IDs. */
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { BottomSheet, Button, Input, SelectionIndicator } from '@cherrystudio/ui/components';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';

import { useComposerKeyboardInterruption } from '@/frontend/components/Composer';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import type {
  InteractionAction,
  InteractionBlock,
  InteractionField,
  InteractionForm,
  InteractionNotice,
} from '@/shared/contracts/interaction';

import { remoteInteractionActionLabel } from './remoteInteractionActionLabel';
import { type FormSubmission, useRemoteInteractionForm } from './useRemoteInteractionForm';

const actionVariants = {
  primary: 'default',
  secondary: 'secondary',
  destructive: 'destructive',
} as const;

type RemoteInteractionSheetProps = {
  form: InteractionForm;
  open: boolean;
  disabled: boolean;
  onClosed?: () => void;
  onRespond(response: FormSubmission): Promise<'applied' | 'pending' | 'rejected'>;
};

export function RemoteInteractionSheet({
  form,
  open,
  disabled,
  onClosed,
  onRespond,
}: RemoteInteractionSheetProps) {
  const { t } = useTranslation();
  const state = useRemoteInteractionForm(form);
  const [submitting, setSubmitting] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const inFlight = useRef(false);
  const locked = disabled || submitting !== undefined;
  const visible = open && !dismissed;
  useComposerKeyboardInterruption(visible);

  async function respond(response: FormSubmission, dismiss = false) {
    if (locked || !open || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(response.actionId);
    setFailed(false);
    if (dismiss) setDismissed(true);
    else void KeyboardController.dismiss();
    let outcome: Awaited<ReturnType<typeof onRespond>> = 'rejected';
    try {
      outcome = await onRespond(response);
    } catch {
      outcome = 'rejected';
    } finally {
      setFailed(outcome === 'rejected');
      if (dismiss && outcome === 'rejected') {
        setSheetKey((key) => key + 1);
        setDismissed(false);
      }
      setSubmitting(undefined);
      inFlight.current = false;
    }
  }

  function submit(action: InteractionAction) {
    if (locked || inFlight.current || !open) return;
    const response = state.submission(action);
    if (response) void respond(response);
  }

  const actions = form.actions.map((action) => ({
    action,
    label: remoteInteractionActionLabel(action, t),
    notices: form.notices?.filter(({ actionId }) => actionId === action.id) ?? [],
  }));
  const inline =
    actions.length <= 2 &&
    actions.every(
      ({ action, label, notices }) =>
        !action.description && !action.labelParams && !notices.length && label.length <= 24,
    );
  const dismissActionId = form.dismissActionId;
  const dismissible = Boolean(dismissActionId) && !locked;

  return (
    <BottomSheet
      key={sheetKey}
      avoidKeyboard
      closeAction={dismissActionId ? { accessibilityLabel: t('common.close') } : undefined}
      dismissible={dismissible}
      onClose={() => {
        if (dismissActionId) void respond({ kind: 'submit', actionId: dismissActionId }, true);
      }}
      onClosed={onClosed}
      open={visible}
      size={form.fields?.length || form.blocks?.length ? 'large' : 'medium'}
      testID="remote-interaction-sheet"
      title={form.title}
      titleVariant="prompt"
    >
      <ScrollView
        className="min-h-0 flex-1"
        contentContainerClassName="gap-4 px-5 pt-2 pb-4"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
      >
        {form.subtitle ? <Detail>{form.subtitle}</Detail> : null}
        {form.notices?.map((notice, index) =>
          notice.actionId === undefined ? (
            <Notice key={index} notice={notice} testID="remote-interaction-notice" />
          ) : null,
        )}
        {form.blocks?.map((block, index) => (
          <FormBlock key={index} block={block} />
        ))}
        {state.step ? (
          <View className="flex-row items-center justify-between gap-3">
            <Button
              disabled={locked || state.stepIndex === 0}
              onPress={() => state.navigate(state.stepIndex - 1)}
              size="sm"
              testID="remote-interaction-step-prev"
              variant="ghost"
            >
              <Button.Label>{t('remoteAgent.form.previous')}</Button.Label>
            </Button>
            <Text
              accessibilityLabel={t('remoteAgent.form.stepProgress', {
                current: state.stepIndex + 1,
                total: state.stepCount,
              })}
              accessibilityLiveRegion="polite"
              className="text-sm text-muted-foreground tabular-nums"
            >
              {t('chat.question.progress', {
                current: state.stepIndex + 1,
                total: state.stepCount,
              })}
            </Text>
            <Button
              disabled={locked || state.stepIndex === state.stepCount - 1}
              onPress={() => state.navigate(state.stepIndex + 1)}
              size="sm"
              testID="remote-interaction-step-next"
              variant="ghost"
            >
              <Button.Label>{t('remoteAgent.form.next')}</Button.Label>
            </Button>
          </View>
        ) : null}
        {state.step?.title ? <Heading>{state.step.title}</Heading> : null}
        {state.visibleFields.map((field) => (
          <FormField key={field.id} disabled={locked} field={field} state={state} />
        ))}
        {failed ? (
          <Text accessibilityRole="alert" className="text-sm text-error">
            {t('chat.question.failed')}
          </Text>
        ) : null}
        <View className={inline ? 'flex-row gap-3' : 'gap-3'}>
          {actions.map(({ action, label, notices }) => (
            <View key={action.id} className={inline ? 'min-w-0 flex-1' : 'gap-2'}>
              {notices.map((notice, index) => (
                <Notice key={index} notice={notice} />
              ))}
              <Button
                accessibilityHint={action.description}
                disabled={locked}
                loading={submitting === action.id}
                onPress={() => submit(action)}
                testID={`remote-interaction-action-${action.id}`}
                variant={actionVariants[action.tone]}
              >
                <Button.Label>{label}</Button.Label>
              </Button>
              {action.description ? <Detail>{action.description}</Detail> : null}
            </View>
          ))}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

function Heading({ children }: { children: string }) {
  return <Text className="font-medium text-base text-foreground">{children}</Text>;
}

function Detail({ children }: { children: string }) {
  return (
    <Text className="text-sm text-muted-foreground" selectable>
      {children}
    </Text>
  );
}

const noticeColors = {
  info: 'text-foreground',
  warning: 'text-warning',
  danger: 'text-error',
} as const;

function Notice({ notice, testID }: { notice: InteractionNotice; testID?: string }) {
  const Icon = notice.tone === 'info' ? InfoIcon : TriangleAlertIcon;
  return (
    <View className="flex-row items-start gap-2 rounded-xl bg-secondary px-3 py-2" testID={testID}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${noticeColors[notice.tone]}`} />
      <Text
        accessibilityRole={notice.tone === 'info' ? undefined : 'alert'}
        className="min-w-0 flex-1 text-sm text-foreground"
        selectable
      >
        {notice.text}
      </Text>
    </View>
  );
}

function FormBlock({ block }: { block: InteractionBlock }) {
  let content: ReactNode;
  switch (block.kind) {
    case 'markdown':
      content = <MarkdownText markdown={block.text} />;
      break;
    case 'text':
      content = (
        <Text className="text-base text-foreground" selectable>
          {block.text}
        </Text>
      );
      break;
    case 'code':
    case 'json':
      content = (
        <Text className="rounded-xl bg-secondary p-3 font-mono text-sm text-foreground" selectable>
          {block.kind === 'code' ? block.text : JSON.stringify(block.value, null, 2)}
        </Text>
      );
      break;
    case 'kv':
      content = block.entries.map(({ label, value }, index) => (
        <View key={index} className="gap-0.5">
          <Detail>{label}</Detail>
          <Text className="text-base text-foreground" selectable>
            {value}
          </Text>
        </View>
      ));
      break;
  }
  return (
    <View className="gap-2">
      {block.title ? <Heading>{block.title}</Heading> : null}
      {content}
    </View>
  );
}

type FormFieldProps = {
  disabled: boolean;
  field: InteractionField;
  state: ReturnType<typeof useRemoteInteractionForm>;
};

function FormField({ disabled, field, state }: FormFieldProps) {
  const { t } = useTranslation();
  const draft = state.drafts.get(field.id);
  const error = state.errors.get(field.id);
  const collapsible = field.kind === 'text' && field.collapsible;
  const expanded = state.expanded.has(field.id);
  const label = field.required
    ? t('remoteAgent.form.requiredLabel', { label: field.label })
    : field.label;
  const testID = `remote-interaction-field-${field.id}`;
  let input: ReactNode;
  if (field.kind === 'select') {
    const selected = typeof draft === 'object' ? draft.selected : [];
    const customLabel = t(
      field.customText?.mode === 'note' ? 'remoteAgent.form.note' : 'remoteAgent.form.custom',
    );
    input = (
      <>
        {field.options.map((option) => (
          <Choice
            key={option.value}
            description={option.description}
            disabled={disabled}
            label={option.label}
            multiple={field.multiple}
            selected={selected.includes(option.value)}
            onPress={() => state.select(field, option.value)}
          />
        ))}
        {field.customText ? (
          <Input
            accessibilityLabel={`${field.label} · ${customLabel}`}
            disabled={disabled}
            invalid={Boolean(error)}
            onChangeText={(text) => state.setCustomText(field, text)}
            placeholder={customLabel}
            value={typeof draft === 'object' ? draft.text : ''}
          />
        ) : null}
      </>
    );
  } else if (field.kind === 'boolean') {
    input = (
      <View className="gap-2">
        <Choice
          disabled={disabled}
          label={t('remoteAgent.form.yes')}
          selected={draft === true}
          onPress={() => state.setValue(field.id, true)}
        />
        <Choice
          disabled={disabled}
          label={t('remoteAgent.form.no')}
          selected={draft === false}
          onPress={() => state.setValue(field.id, false)}
        />
      </View>
    );
  } else {
    const format = field.kind === 'text' ? field.format : undefined;
    const keyboardType =
      field.kind !== 'text'
        ? 'numbers-and-punctuation'
        : format === 'email'
          ? 'email-address'
          : format === 'uri'
            ? 'url'
            : 'default';
    input = (
      <Input
        accessibilityLabel={label}
        autoCapitalize={format ? 'none' : undefined}
        disabled={disabled}
        invalid={Boolean(error)}
        keyboardType={keyboardType}
        multiline={field.kind === 'text' && field.multiline}
        onChangeText={(value) => state.setValue(field.id, value)}
        value={typeof draft === 'string' ? draft : ''}
      />
    );
  }
  return (
    <View className="gap-2" testID={testID}>
      {collapsible ? (
        <View className="items-start">
          <Button
            accessibilityState={{ expanded }}
            disabled={disabled}
            icon={expanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
            onPress={() => state.toggle(field.id)}
            size="inline"
            variant="ghost"
          >
            <Button.Label>{label}</Button.Label>
          </Button>
        </View>
      ) : (
        <Heading>{label}</Heading>
      )}
      {!collapsible || expanded ? (
        <>
          {field.description ? <Detail>{field.description}</Detail> : null}
          {input}
          {error ? (
            <Text accessibilityRole="alert" className="text-sm text-error">
              {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function Choice({
  description,
  disabled,
  label,
  multiple = false,
  onPress,
  selected,
}: {
  description?: string;
  disabled: boolean;
  label: string;
  multiple?: boolean;
  onPress(): void;
  selected: boolean;
}) {
  return (
    <Pressable
      accessibilityHint={description}
      accessibilityLabel={label}
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected, disabled }}
      className={`min-h-13 flex-row items-center gap-3 rounded-xl border px-4 py-3 active:opacity-70 ${selected ? 'border-border-selected bg-secondary' : 'border-border bg-field'}`}
      disabled={disabled}
      onPress={onPress}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Heading>{label}</Heading>
        {description ? <Text className="text-sm text-muted-foreground">{description}</Text> : null}
      </View>
      <SelectionIndicator control={multiple ? 'checkbox' : 'radio'} selected={selected} />
    </Pressable>
  );
}
