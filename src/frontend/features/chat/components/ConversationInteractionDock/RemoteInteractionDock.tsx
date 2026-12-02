/* oxlint-disable react/no-array-index-key -- Form notices follow immutable server order. */
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Button, Input, Switch } from '@cherrystudio/ui/components';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';

import type {
  InteractionAction,
  InteractionField,
  InteractionForm,
  InteractionNotice,
} from '@/shared/contracts/interaction';

import { remoteInteractionActionLabel } from '../RemoteInteractionSheet/remoteInteractionActionLabel';
import {
  type FormSubmission,
  useRemoteInteractionForm,
} from '../RemoteInteractionSheet/useRemoteInteractionForm';
import {
  extractDockPreview,
  isCompactSegmentedSelect,
  isQuestionInteractionForm,
  partitionApprovalActions,
  shouldUseInlineReasonRow,
} from './dockPresentation';
import {
  CollapsedInteractionBar,
  DockActionPill,
  DockCardSurface,
  DockCompactPill,
  DockHeader,
  DockNoticeLine,
  DockPreviewStrip,
  InlineGuidanceRow,
  type InteractionDetailPayload,
  NumberedOptionRow,
} from './InteractionDockPrimitives';

const INLINE_INPUT_CLASS =
  'min-h-8 border-0 bg-transparent px-0 py-0 text-sm shadow-none ios:shadow-none android:border-0 android:focus:border-0';
const MULTILINE_INPUT_CLASS =
  'min-h-10 rounded-xl border-0 bg-code-block px-3 py-2 text-sm shadow-none ios:shadow-none android:border-0 android:focus:border-0';
const INLINE_RIGHT_ALIGN_STYLE = { textAlign: 'right' as const };

export type RemoteInteractionDockProps = {
  collapsed: boolean;
  disabled: boolean;
  form: InteractionForm;
  onCollapse: () => void;
  onClosed?: () => void;
  onDismissedChange?: (dismissed: boolean) => void;
  onExpand: () => void;
  onRespond: (response: FormSubmission) => Promise<'applied' | 'pending' | 'rejected'>;
  onShowDetail: (detail: InteractionDetailPayload) => void;
  open: boolean;
};

export function RemoteInteractionDock({
  collapsed,
  disabled,
  form,
  onCollapse,
  onClosed,
  onDismissedChange,
  onExpand,
  onRespond,
  onShowDetail,
  open,
}: RemoteInteractionDockProps) {
  const state = useRemoteInteractionForm(form);
  const [submitting, setSubmitting] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const inFlight = useRef(false);
  const locked = disabled || submitting !== undefined;
  const visible = open && !dismissed;

  async function respond(response: FormSubmission, isDismissAction = false) {
    if (locked || !open || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(response.actionId);
    setFailed(false);
    if (isDismissAction) {
      setDismissed(true);
      onDismissedChange?.(true);
    } else {
      void KeyboardController.dismiss();
    }
    let outcome: Awaited<ReturnType<typeof onRespond>> = 'rejected';
    try {
      outcome = await onRespond(response);
    } catch {
      outcome = 'rejected';
    } finally {
      setFailed(outcome === 'rejected');
      if (isDismissAction && outcome === 'rejected') {
        setDismissed(false);
        onDismissedChange?.(false);
      } else if (!open && !isDismissAction) {
        onClosed?.();
      }
      if (isDismissAction && !open && outcome !== 'rejected') {
        onClosed?.();
      }
      setSubmitting(undefined);
      inFlight.current = false;
    }
  }

  function submit(action: InteractionAction) {
    if (locked || inFlight.current || !open) return;
    const response = state.submission(action);
    if (response)
      void respond(response, Boolean(action.isDismiss || action.id === form.dismissActionId));
  }

  if (!visible) return null;

  const isQuestion = isQuestionInteractionForm(form);
  const singleVisibleField = state.visibleFields.length === 1 ? state.visibleFields[0] : undefined;
  const activeQuestionField =
    isQuestion && singleVisibleField?.kind === 'select' ? singleVisibleField : undefined;
  const collapsedTitle = activeQuestionField?.label ?? form.title;

  if (collapsed) {
    return <CollapsedInteractionBar onExpand={onExpand} title={collapsedTitle} />;
  }

  const globalNotices = form.notices?.filter(({ actionId }) => actionId === undefined) ?? [];
  const preview = extractDockPreview(form);
  const previewNode = preview ? (
    <DockPreviewStrip
      onPress={
        form.blocks?.length
          ? () => onShowDetail({ kind: 'blocks', blocks: form.blocks ?? [], title: form.title })
          : undefined
      }
      preview={preview}
      testID="remote-interaction-preview"
    />
  ) : null;

  if (isQuestion && activeQuestionField) {
    return (
      <QuestionDockView
        failed={failed}
        field={activeQuestionField}
        form={form}
        globalNotices={globalNotices}
        locked={locked}
        onCollapse={onCollapse}
        onSubmit={submit}
        previewNode={previewNode}
        state={state}
        submitting={submitting}
      />
    );
  }

  const inlineReason = shouldUseInlineReasonRow(form);
  const useApprovalStack = inlineReason || (form.fields?.length ?? 0) === 0;

  if (useApprovalStack) {
    return (
      <ApprovalDockView
        failed={failed}
        form={form}
        globalNotices={globalNotices}
        inlineReason={inlineReason}
        locked={locked}
        onCollapse={onCollapse}
        onSubmit={submit}
        previewNode={previewNode}
        state={state}
        submitting={submitting}
      />
    );
  }

  return (
    <StructuredFormDockView
      failed={failed}
      form={form}
      globalNotices={globalNotices}
      locked={locked}
      onCollapse={onCollapse}
      onSubmit={submit}
      previewNode={previewNode}
      state={state}
      submitting={submitting}
    />
  );
}

type SharedDockProps = {
  failed: boolean;
  form: InteractionForm;
  globalNotices: InteractionNotice[];
  locked: boolean;
  onCollapse: () => void;
  onSubmit: (action: InteractionAction) => void;
  previewNode: ReactNode;
  state: ReturnType<typeof useRemoteInteractionForm>;
  submitting?: string;
};

function ApprovalDockView({
  failed,
  form,
  globalNotices,
  inlineReason,
  locked,
  onCollapse,
  onSubmit,
  previewNode,
  state,
  submitting,
}: SharedDockProps & { inlineReason: boolean }) {
  const { t } = useTranslation();
  const { dismissAction, stackActions } = partitionApprovalActions(form, inlineReason);
  const reasonDraft = state.drafts.get('reason');
  const reasonText = typeof reasonDraft === 'string' ? reasonDraft : '';
  const hasReason = reasonText.trim().length > 0;

  return (
    <DockCardSurface testID="remote-interaction-sheet">
      <DockHeader onCollapse={onCollapse} subtitle={form.subtitle} title={form.title} />
      {previewNode}
      {globalNotices.map((notice, index) => (
        <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
      ))}
      {failed ? (
        <Text accessibilityRole="alert" className="text-error text-xs">
          {t('chat.question.failed')}
        </Text>
      ) : null}
      <View className="gap-2.5">
        {stackActions.map((action) => {
          const actionNotices =
            form.notices?.filter(({ actionId }) => actionId === action.id) ?? [];
          const label = remoteInteractionActionLabel(action, t);
          return (
            <View key={action.id} className="gap-1">
              <DockActionPill
                accessibilityHint={action.description}
                disabled={locked}
                label={label}
                loading={submitting === action.id}
                onPress={() => onSubmit(action)}
                testID={`remote-interaction-action-${action.id}`}
                tone={action.tone}
              />
              {action.description ? (
                <Text className="px-2 text-muted-foreground text-xs">{action.description}</Text>
              ) : null}
              {actionNotices.map((notice, index) => (
                <View key={index} className="px-2">
                  <DockNoticeLine notice={notice} />
                </View>
              ))}
            </View>
          );
        })}
      </View>
      {inlineReason && dismissAction ? (
        <InlineGuidanceRow
          accessibilityLabel={t('chat.interaction.reasonPlaceholder')}
          disabled={locked}
          maxLength={4096}
          onChangeText={(text) => state.setValue('reason', text)}
          onSubmitEditing={() => onSubmit(dismissAction)}
          placeholder={t('chat.interaction.reasonPlaceholder')}
          returnKeyType="send"
          testID="remote-interaction-field-reason"
          value={reasonText}
        >
          <DockCompactPill
            disabled={locked}
            label={
              hasReason
                ? t('chat.interaction.send')
                : remoteInteractionActionLabel(dismissAction, t)
            }
            loading={submitting === dismissAction.id}
            onPress={() => onSubmit(dismissAction)}
            testID={`remote-interaction-action-${dismissAction.id}`}
            variant={hasReason ? 'default' : 'outline'}
          />
        </InlineGuidanceRow>
      ) : null}
    </DockCardSurface>
  );
}

function QuestionDockView({
  failed,
  field,
  form,
  globalNotices,
  locked,
  onCollapse,
  onSubmit,
  previewNode,
  state,
  submitting,
}: SharedDockProps & { field: Extract<InteractionField, { kind: 'select' }> }) {
  const { t } = useTranslation();
  const draft = state.drafts.get(field.id);
  const selected = typeof draft === 'object' ? draft.selected : [];
  const customText = typeof draft === 'object' ? draft.text : '';
  const error = state.errors.get(field.id);
  const isStepper = state.stepCount > 1;
  const isLastStep = !isStepper || state.stepIndex === state.stepCount - 1;

  const progressText = isStepper
    ? t('chat.question.progress', {
        current: state.stepIndex + 1,
        total: state.stepCount,
      })
    : undefined;
  const subtitleParts = [
    progressText ?? form.subtitle,
    field.multiple ? t('chat.interaction.multiSelect') : undefined,
  ].filter(Boolean);
  const subtitle = subtitleParts.length ? subtitleParts.join(' · ') : undefined;

  const cancelAction = form.actions.find(
    (action) => action.id === form.dismissActionId || action.isDismiss,
  );
  const submitAction =
    form.actions.find((action) => action.tone === 'primary') ?? form.actions.at(-1);
  const extraActions = form.actions.filter(
    (action) => action !== cancelAction && action !== submitAction,
  );

  const customPlaceholder = t(
    field.customText?.mode === 'note' ? 'chat.question.custom' : 'remoteAgent.form.custom',
  );
  const hasCurrentAnswer = selected.length > 0 || customText.trim().length > 0;
  const primaryLabel = isLastStep
    ? submitAction
      ? remoteInteractionActionLabel(submitAction, t)
      : t('chat.question.submit')
    : t('chat.question.next');

  function handlePrimary() {
    if (!isLastStep) {
      state.navigate(state.stepIndex + 1);
      return;
    }
    if (submitAction) onSubmit(submitAction);
  }

  return (
    <DockCardSurface testID="remote-interaction-sheet">
      <DockHeader
        disableNext={locked || state.stepIndex >= state.stepCount - 1}
        disablePrevious={locked || state.stepIndex === 0}
        onCollapse={onCollapse}
        onNext={() => state.navigate(state.stepIndex + 1)}
        onPrevious={() => state.navigate(state.stepIndex - 1)}
        showStepper={isStepper}
        subtitle={subtitle}
        title={field.label}
      />
      {previewNode}
      {globalNotices.map((notice, index) => (
        <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
      ))}
      <ScrollView
        className="max-h-60"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View testID={`remote-interaction-field-${field.id}`}>
          {field.options.map((option, index) => (
            <NumberedOptionRow
              key={option.value}
              description={option.description}
              disabled={locked}
              index={index}
              label={option.label}
              multiple={field.multiple}
              onPress={() => state.select(field, option.value)}
              selected={selected.includes(option.value)}
            />
          ))}
        </View>
      </ScrollView>
      {error ? (
        <Text accessibilityRole="alert" className="text-error text-xs">
          {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
        </Text>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" className="text-error text-xs">
          {t('chat.question.failed')}
        </Text>
      ) : null}
      {extraActions.length ? (
        <View className="flex-row flex-wrap gap-2">
          {extraActions.map((action) => (
            <DockCompactPill
              key={action.id}
              disabled={locked}
              label={remoteInteractionActionLabel(action, t)}
              loading={submitting === action.id}
              onPress={() => onSubmit(action)}
              testID={`remote-interaction-action-${action.id}`}
              variant={action.tone === 'destructive' ? 'destructive' : 'outline'}
            />
          ))}
        </View>
      ) : null}
      {field.customText ? (
        <InlineGuidanceRow
          accessibilityLabel={`${field.label} · ${customPlaceholder}`}
          disabled={locked}
          onChangeText={(text) => state.setCustomText(field, text)}
          onSubmitEditing={handlePrimary}
          placeholder={customPlaceholder}
          returnKeyType={isLastStep ? 'done' : 'next'}
          value={customText}
        >
          {cancelAction ? (
            <DockCompactPill
              disabled={locked}
              label={remoteInteractionActionLabel(cancelAction, t)}
              loading={submitting === cancelAction.id}
              onPress={() => onSubmit(cancelAction)}
              testID={`remote-interaction-action-${cancelAction.id}`}
              variant="outline"
            />
          ) : null}
          {submitAction ? (
            <DockCompactPill
              disabled={locked}
              label={primaryLabel}
              loading={isLastStep && submitting === submitAction.id}
              onPress={handlePrimary}
              testID={
                isLastStep
                  ? `remote-interaction-action-${submitAction.id}`
                  : 'remote-interaction-step-advance'
              }
              variant={hasCurrentAnswer || !cancelAction ? 'default' : 'outline'}
            />
          ) : null}
        </InlineGuidanceRow>
      ) : (
        <View className="flex-row items-center justify-end gap-2">
          {cancelAction ? (
            <DockCompactPill
              disabled={locked}
              label={remoteInteractionActionLabel(cancelAction, t)}
              loading={submitting === cancelAction.id}
              onPress={() => onSubmit(cancelAction)}
              testID={`remote-interaction-action-${cancelAction.id}`}
              variant="outline"
            />
          ) : null}
          {submitAction ? (
            <DockCompactPill
              disabled={locked}
              label={primaryLabel}
              loading={isLastStep && submitting === submitAction.id}
              onPress={handlePrimary}
              testID={
                isLastStep
                  ? `remote-interaction-action-${submitAction.id}`
                  : 'remote-interaction-step-advance'
              }
              variant="default"
            />
          ) : null}
        </View>
      )}
    </DockCardSurface>
  );
}

function StructuredFormDockView({
  failed,
  form,
  globalNotices,
  locked,
  onCollapse,
  onSubmit,
  previewNode,
  state,
  submitting,
}: SharedDockProps) {
  const { t } = useTranslation();
  const actions = form.actions.map((action) => ({
    action,
    label: remoteInteractionActionLabel(action, t),
    notices: form.notices?.filter(({ actionId }) => actionId === action.id) ?? [],
  }));
  const isStepper = state.stepCount > 1;
  const stepSubtitle = isStepper
    ? [
        t('chat.question.progress', { current: state.stepIndex + 1, total: state.stepCount }),
        state.step?.title,
      ]
        .filter(Boolean)
        .join(' · ')
    : form.subtitle;

  const hasDecoratedAction = actions.some(
    ({ action, notices }) => Boolean(action.description) || notices.length > 0,
  );
  const dismissAction = actions.find(
    ({ action }) => action.id === form.dismissActionId || action.isDismiss,
  );
  const footerActions = actions.filter((entry) => entry !== dismissAction);
  const compactFooter =
    !hasDecoratedAction &&
    actions.length >= 2 &&
    actions.length <= 3 &&
    actions.every(({ label }) => label.length <= 16);

  return (
    <DockCardSurface testID="remote-interaction-sheet">
      <DockHeader
        disableNext={locked || state.stepIndex >= state.stepCount - 1}
        disablePrevious={locked || state.stepIndex === 0}
        onCollapse={onCollapse}
        onNext={() => state.navigate(state.stepIndex + 1)}
        onPrevious={() => state.navigate(state.stepIndex - 1)}
        showStepper={isStepper}
        subtitle={stepSubtitle}
        title={form.title}
      />
      {previewNode}
      {globalNotices.map((notice, index) => (
        <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
      ))}
      <ScrollView
        className="max-h-72"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View>
          {state.visibleFields.map((field, index) => (
            <StructuredFieldRow
              key={field.id}
              disabled={locked}
              field={field}
              index={index}
              state={state}
            />
          ))}
        </View>
      </ScrollView>
      {failed ? (
        <Text accessibilityRole="alert" className="text-error text-xs">
          {t('chat.question.failed')}
        </Text>
      ) : null}
      {compactFooter ? (
        <View className="flex-row items-center justify-between gap-2 pt-1">
          {dismissAction ? (
            <DockCompactPill
              disabled={locked}
              label={dismissAction.label}
              loading={submitting === dismissAction.action.id}
              onPress={() => onSubmit(dismissAction.action)}
              testID={`remote-interaction-action-${dismissAction.action.id}`}
              variant="quiet"
            />
          ) : (
            <View />
          )}
          <View className="flex-row items-center gap-2">
            {footerActions.map(({ action, label }) => (
              <DockCompactPill
                key={action.id}
                disabled={locked}
                label={label}
                loading={submitting === action.id}
                onPress={() => onSubmit(action)}
                testID={`remote-interaction-action-${action.id}`}
                variant={
                  action.tone === 'primary'
                    ? 'default'
                    : action.tone === 'destructive'
                      ? 'destructive'
                      : 'outline'
                }
              />
            ))}
          </View>
        </View>
      ) : (
        <View className="gap-2.5">
          {actions.map(({ action, label, notices }) => (
            <View key={action.id} className="gap-1">
              <DockActionPill
                accessibilityHint={action.description}
                disabled={locked}
                label={label}
                loading={submitting === action.id}
                onPress={() => onSubmit(action)}
                testID={`remote-interaction-action-${action.id}`}
                tone={action.tone}
              />
              {action.description ? (
                <Text className="px-2 text-muted-foreground text-xs">{action.description}</Text>
              ) : null}
              {notices.map((notice, index) => (
                <View key={index} className="px-2">
                  <DockNoticeLine notice={notice} />
                </View>
              ))}
            </View>
          ))}
        </View>
      )}
    </DockCardSurface>
  );
}

function StructuredFieldRow({
  disabled,
  field,
  index,
  state,
}: {
  disabled: boolean;
  field: InteractionField;
  index: number;
  state: ReturnType<typeof useRemoteInteractionForm>;
}) {
  const { t } = useTranslation();
  const draft = state.drafts.get(field.id);
  const error = state.errors.get(field.id);
  const dividerClass = index > 0 ? 'border-t border-border-subtle' : '';
  const testID = `remote-interaction-field-${field.id}`;
  const accessibilityLabel = field.required
    ? t('remoteAgent.form.requiredLabel', { label: field.label })
    : field.label;

  if (field.kind === 'boolean') {
    return (
      <View className={`gap-1 py-2.5 ${dividerClass}`} testID={testID}>
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-foreground text-sm">{field.label}</Text>
            {field.description ? (
              <Text className="text-muted-foreground text-xs">{field.description}</Text>
            ) : null}
          </View>
          <Switch
            accessibilityLabel={accessibilityLabel}
            disabled={disabled}
            onValueChange={(value) => state.setValue(field.id, value)}
            value={draft === true}
          />
        </View>
        {error ? (
          <Text accessibilityRole="alert" className="text-right text-error text-xs">
            {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
          </Text>
        ) : null}
      </View>
    );
  }

  if (field.kind === 'select') {
    const selected = typeof draft === 'object' ? draft.selected : [];
    if (isCompactSegmentedSelect(field)) {
      return (
        <View className={`gap-1.5 py-2.5 ${dividerClass}`} testID={testID}>
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="text-foreground text-sm">{field.label}</Text>
              {field.description ? (
                <Text className="text-muted-foreground text-xs">{field.description}</Text>
              ) : null}
            </View>
            <View className="flex-row rounded-lg bg-secondary p-0.5">
              {field.options.map((option) => {
                const active = selected.includes(option.value);
                return (
                  <Pressable
                    key={option.value}
                    accessibilityLabel={option.label}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active, disabled }}
                    className={`min-h-7 items-center justify-center rounded-md px-2.5 ${active ? 'bg-popover shadow-xs' : ''}`}
                    disabled={disabled}
                    onPress={() => state.select(field, option.value)}
                  >
                    <Text
                      className={`text-xs ${active ? 'font-medium text-foreground' : 'text-muted-foreground'}`}
                      numberOfLines={1}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {error ? (
            <Text accessibilityRole="alert" className="text-right text-error text-xs">
              {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
            </Text>
          ) : null}
        </View>
      );
    }

    const customLabel = t(
      field.customText?.mode === 'note' ? 'chat.question.custom' : 'remoteAgent.form.custom',
    );
    return (
      <View className={`gap-1.5 py-2.5 ${dividerClass}`} testID={testID}>
        <Text className="font-medium text-foreground text-sm">{field.label}</Text>
        {field.description ? (
          <Text className="text-muted-foreground text-xs">{field.description}</Text>
        ) : null}
        <View>
          {field.options.map((option, optIndex) => (
            <NumberedOptionRow
              key={option.value}
              description={option.description}
              disabled={disabled}
              index={optIndex}
              label={option.label}
              multiple={field.multiple}
              onPress={() => state.select(field, option.value)}
              selected={selected.includes(option.value)}
            />
          ))}
        </View>
        {field.customText ? (
          <Input
            accessibilityLabel={`${field.label} · ${customLabel}`}
            className={MULTILINE_INPUT_CLASS}
            disabled={disabled}
            invalid={Boolean(error)}
            onChangeText={(text) => state.setCustomText(field, text)}
            placeholder={customLabel}
            value={typeof draft === 'object' ? draft.text : ''}
          />
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" className="text-error text-xs">
            {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
          </Text>
        ) : null}
      </View>
    );
  }

  const collapsible = field.kind === 'text' && field.collapsible;
  const expanded = state.expanded.has(field.id);
  const format = field.kind === 'text' ? field.format : undefined;
  const keyboardType =
    field.kind !== 'text'
      ? 'numbers-and-punctuation'
      : format === 'email'
        ? 'email-address'
        : format === 'uri'
          ? 'url'
          : 'default';
  const multiline = field.kind === 'text' && Boolean(field.multiline);
  const stringValue = typeof draft === 'string' ? draft : '';

  if (collapsible) {
    return (
      <View className={`gap-2 py-2.5 ${dividerClass}`} testID={testID}>
        <View className="items-start">
          <Button
            accessibilityState={{ expanded }}
            disabled={disabled}
            icon={expanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
            onPress={() => state.toggle(field.id)}
            size="inline"
            variant="ghost"
          >
            <Button.Label>{field.label}</Button.Label>
          </Button>
        </View>
        {expanded ? (
          <>
            {field.description ? (
              <Text className="text-muted-foreground text-xs">{field.description}</Text>
            ) : null}
            <Input
              accessibilityLabel={accessibilityLabel}
              autoCapitalize={format ? 'none' : undefined}
              className={multiline ? MULTILINE_INPUT_CLASS : INLINE_INPUT_CLASS}
              disabled={disabled}
              invalid={Boolean(error)}
              keyboardType={keyboardType}
              multiline={multiline}
              onChangeText={(value) => state.setValue(field.id, value)}
              value={stringValue}
            />
            {error ? (
              <Text accessibilityRole="alert" className="text-error text-xs">
                {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
              </Text>
            ) : null}
          </>
        ) : null}
      </View>
    );
  }

  if (multiline || field.description) {
    return (
      <View className={`gap-1.5 py-2.5 ${dividerClass}`} testID={testID}>
        <Text className="text-foreground text-sm">{field.label}</Text>
        {field.description ? (
          <Text className="text-muted-foreground text-xs">{field.description}</Text>
        ) : null}
        <Input
          accessibilityLabel={accessibilityLabel}
          autoCapitalize={format ? 'none' : undefined}
          className={MULTILINE_INPUT_CLASS}
          disabled={disabled}
          invalid={Boolean(error)}
          keyboardType={keyboardType}
          multiline={multiline}
          onChangeText={(value) => state.setValue(field.id, value)}
          value={stringValue}
        />
        {error ? (
          <Text accessibilityRole="alert" className="text-error text-xs">
            {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View className={`gap-1 py-2.5 ${dividerClass}`} testID={testID}>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="shrink-0 text-foreground text-sm">{field.label}</Text>
        <View className="min-w-0 flex-1">
          <Input
            accessibilityLabel={accessibilityLabel}
            autoCapitalize={format ? 'none' : undefined}
            className={INLINE_INPUT_CLASS}
            disabled={disabled}
            invalid={Boolean(error)}
            keyboardType={keyboardType}
            onChangeText={(value) => state.setValue(field.id, value)}
            style={INLINE_RIGHT_ALIGN_STYLE}
            value={stringValue}
          />
        </View>
      </View>
      {error ? (
        <Text accessibilityRole="alert" className="text-right text-error text-xs">
          {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
        </Text>
      ) : null}
    </View>
  );
}
