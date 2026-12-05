/* oxlint-disable react/no-array-index-key -- Form notices follow immutable server order. */
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import { Button, Input, Switch } from '@cherrystudio/ui/components';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, type ScrollViewInstance, Text, View } from 'react-native';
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
  DockActionPill,
  DockCardSurface,
  DockCompactPill,
  DockHeader,
  DockNoticeLine,
  DockPreviewStrip,
  InlineGuidanceRow,
  NumberedOptionRow,
} from './InteractionDockPrimitives';

const FORM_INPUT_CLASS =
  'min-h-10 rounded-xl border border-border-subtle bg-code-block px-3 py-2 text-sm shadow-none ios:shadow-none android:border-border-subtle android:focus:border-border';
const COMPACT_QUESTION_INPUT_CLASS =
  'min-h-9 border-0 bg-transparent px-0 py-1 text-sm shadow-none ios:shadow-none android:border-0 android:focus:border-0';

const COMPACT_FOOTER_MAX_SINGLE_WEIGHT = 16;
const COMPACT_FOOTER_MAX_TOTAL_WEIGHT = 26;

/** Estimates horizontal character weight, counting CJK / fullwidth glyphs as 2 narrow units. */
export function compactLabelWeight(label: string): number {
  let weight = 0;
  for (const char of label.trim()) {
    const code = char.codePointAt(0) ?? 0;
    const isWide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      code >= 0x20000;
    weight += isWide ? 2 : 1;
  }
  return weight;
}

/** Uses a single compact horizontal footer only for 2 short, undecorated buttons that fit on 375px. */
export function canUseCompactFooter(
  actions: readonly { hasDecoration: boolean; label: string }[],
): boolean {
  if (actions.length !== 2) return false;
  if (actions.some((action) => action.hasDecoration)) return false;
  let totalWeight = 0;
  for (const action of actions) {
    const weight = compactLabelWeight(action.label);
    if (weight > COMPACT_FOOTER_MAX_SINGLE_WEIGHT) return false;
    totalWeight += weight;
  }
  return totalWeight <= COMPACT_FOOTER_MAX_TOTAL_WEIGHT;
}

export type RemoteInteractionDockProps = {
  avoidKeyboard?: boolean;
  collapsed: boolean;
  disabled: boolean;
  form: InteractionForm;
  onCollapse: () => void;
  onDismissedChange?: (dismissed: boolean) => void;
  onHeightChange?: (height: number) => void;
  onRespond: (response: FormSubmission) => Promise<'applied' | 'pending' | 'rejected'>;
  open: boolean;
};

export function RemoteInteractionDock({
  avoidKeyboard = true,
  collapsed,
  disabled,
  form,
  onCollapse,
  onDismissedChange,
  onHeightChange,
  onRespond,
  open,
}: RemoteInteractionDockProps) {
  const state = useRemoteInteractionForm(form);
  const [submitting, setSubmitting] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open && dismissed) {
      setDismissed(false);
    }
  }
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

  if (!visible || collapsed) return null;

  const isQuestion = isQuestionInteractionForm(form);
  const singleVisibleField = state.visibleFields.length === 1 ? state.visibleFields[0] : undefined;
  const activeQuestionField =
    isQuestion && singleVisibleField?.kind === 'select' ? singleVisibleField : undefined;

  const globalNotices = form.notices?.filter(({ actionId }) => actionId === undefined) ?? [];
  const preview = extractDockPreview(form);
  const previewNode = preview ? (
    <DockPreviewStrip
      detail={
        form.blocks?.length ? { blocks: form.blocks, kind: 'blocks', title: form.title } : undefined
      }
      detailKey={form.title}
      preview={preview}
      testID="remote-interaction-preview"
    />
  ) : null;

  if (isQuestion && activeQuestionField) {
    return (
      <QuestionDockView
        avoidKeyboard={avoidKeyboard}
        failed={failed}
        field={activeQuestionField}
        form={form}
        globalNotices={globalNotices}
        locked={locked}
        onCollapse={onCollapse}
        onHeightChange={onHeightChange}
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
        avoidKeyboard={avoidKeyboard}
        failed={failed}
        form={form}
        globalNotices={globalNotices}
        inlineReason={inlineReason}
        locked={locked}
        onCollapse={onCollapse}
        onHeightChange={onHeightChange}
        onSubmit={submit}
        previewNode={previewNode}
        state={state}
        submitting={submitting}
      />
    );
  }

  return (
    <StructuredFormDockView
      avoidKeyboard={avoidKeyboard}
      failed={failed}
      form={form}
      globalNotices={globalNotices}
      locked={locked}
      onCollapse={onCollapse}
      onHeightChange={onHeightChange}
      onSubmit={submit}
      previewNode={previewNode}
      state={state}
      submitting={submitting}
    />
  );
}

type SharedDockProps = {
  avoidKeyboard: boolean;
  failed: boolean;
  form: InteractionForm;
  globalNotices: InteractionNotice[];
  locked: boolean;
  onCollapse: () => void;
  onHeightChange?: (height: number) => void;
  onSubmit: (action: InteractionAction) => void;
  previewNode: ReactNode;
  state: ReturnType<typeof useRemoteInteractionForm>;
  submitting?: string;
};

function ApprovalDockView({
  avoidKeyboard,
  failed,
  form,
  globalNotices,
  inlineReason,
  locked,
  onCollapse,
  onHeightChange,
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
  const hasBody = Boolean(previewNode || globalNotices.length || failed);

  const stackActionItems = stackActions.map((action) => {
    const actionNotices = form.notices?.filter(({ actionId }) => actionId === action.id) ?? [];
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
  });
  const scrollStackActions = stackActions.length > 2;

  return (
    <DockCardSurface
      avoidKeyboard={avoidKeyboard}
      footer={
        <View className="gap-2.5">
          {scrollStackActions ? (
            <ScrollView
              className="max-h-48 shrink"
              contentContainerClassName="gap-2.5"
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            >
              {stackActionItems}
            </ScrollView>
          ) : (
            stackActionItems
          )}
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
        </View>
      }
      header={<DockHeader onCollapse={onCollapse} title={form.title} />}
      onHeightChange={onHeightChange}
      testID="remote-interaction-sheet"
    >
      {hasBody ? (
        <ScrollView
          className="min-h-0 shrink"
          contentContainerClassName="gap-3 px-5 pb-2"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {previewNode}
          {globalNotices.map((notice, index) => (
            <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
          ))}
          {failed ? (
            <Text accessibilityRole="alert" className="text-error text-xs">
              {t('chat.question.failed')}
            </Text>
          ) : null}
        </ScrollView>
      ) : null}
    </DockCardSurface>
  );
}

function QuestionDockView({
  avoidKeyboard,
  failed,
  field,
  form,
  globalNotices,
  locked,
  onCollapse,
  onHeightChange,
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
  const stepLabel = isStepper
    ? t('chat.question.progress', { current: state.stepIndex + 1, total: state.stepCount })
    : undefined;
  const stepAccessibilityLabel = isStepper
    ? t('chat.question.progressLabel', { current: state.stepIndex + 1, total: state.stepCount })
    : undefined;

  const cancelAction = form.actions.find(
    (action) => action.id === form.dismissActionId || action.isDismiss,
  );
  const nonCancelActions = form.actions.filter((action) => action !== cancelAction);
  const submitAction =
    nonCancelActions.find((action) => action.tone === 'primary') ?? nonCancelActions.at(-1);
  const extraActions = nonCancelActions.filter((action) => action !== submitAction);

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

  const footerActionsNode =
    field.customText && cancelAction && submitAction ? (
      <View className="gap-2">
        <View className="min-w-0 flex-row items-center gap-2 pt-0.5">
          <PencilIcon className="size-4 shrink-0 text-foreground-tertiary" />
          <View className="min-w-0 flex-1">
            <Input
              accessibilityLabel={`${field.label} · ${customPlaceholder}`}
              className={COMPACT_QUESTION_INPUT_CLASS}
              disabled={locked}
              onChangeText={(text) => state.setCustomText(field, text)}
              onSubmitEditing={handlePrimary}
              placeholder={customPlaceholder}
              returnKeyType={isLastStep ? 'done' : 'next'}
              value={customText}
            />
          </View>
        </View>
        <View className="flex-row flex-wrap items-center justify-end gap-2">
          <DockCompactPill
            disabled={locked}
            label={remoteInteractionActionLabel(cancelAction, t)}
            loading={submitting === cancelAction.id}
            onPress={() => onSubmit(cancelAction)}
            testID={`remote-interaction-action-${cancelAction.id}`}
            variant="outline"
          />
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
            variant={hasCurrentAnswer ? 'default' : 'outline'}
          />
        </View>
      </View>
    ) : field.customText ? (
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
    ) : cancelAction || submitAction ? (
      <View className="flex-row flex-wrap items-center justify-end gap-2">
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
    ) : null;

  const questionFooter =
    extraActions.length || footerActionsNode ? (
      <View className="gap-2.5">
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
        {footerActionsNode}
      </View>
    ) : undefined;

  const hasBody = Boolean(
    field.description ||
    previewNode ||
    globalNotices.length ||
    field.options.length ||
    error ||
    failed,
  );

  return (
    <DockCardSurface
      avoidKeyboard={avoidKeyboard}
      footer={questionFooter}
      footerBordered={Boolean(questionFooter)}
      header={
        <DockHeader
          disableNext={locked || state.stepIndex >= state.stepCount - 1}
          disablePrevious={locked || state.stepIndex === 0}
          meta={!isStepper && field.multiple ? t('chat.interaction.multiSelect') : undefined}
          onCollapse={onCollapse}
          onNext={() => state.navigate(state.stepIndex + 1)}
          onPrevious={() => state.navigate(state.stepIndex - 1)}
          showStepper={isStepper}
          stepAccessibilityLabel={stepAccessibilityLabel}
          stepLabel={stepLabel}
          title={field.label}
        />
      }
      onHeightChange={onHeightChange}
      testID="remote-interaction-sheet"
    >
      {hasBody ? (
        <ScrollView
          className="min-h-0 shrink"
          contentContainerClassName="gap-3 px-5 pb-3"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {field.description ? (
            <Text className="text-muted-foreground text-xs" selectable>
              {field.description}
            </Text>
          ) : null}
          {previewNode}
          {globalNotices.map((notice, index) => (
            <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
          ))}
          {field.options.length ? (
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
          ) : null}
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
        </ScrollView>
      ) : null}
    </DockCardSurface>
  );
}

function StructuredFormDockView({
  avoidKeyboard,
  failed,
  form,
  globalNotices,
  locked,
  onCollapse,
  onHeightChange,
  onSubmit,
  previewNode,
  state,
  submitting,
}: SharedDockProps) {
  const { t } = useTranslation();
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const fieldsOffsetRef = useRef(0);
  const fieldOffsetsRef = useRef(new Map<string, number>());
  const focusedFieldRef = useRef<string | null>(null);

  const scrollToField = (fieldId: string) => {
    const fieldY = fieldOffsetsRef.current.get(fieldId);
    if (fieldY === undefined) return;
    scrollViewRef.current?.scrollTo({
      animated: true,
      y: Math.max(0, fieldsOffsetRef.current + fieldY - 12),
    });
  };

  const actions = form.actions.map((action) => ({
    action,
    label: remoteInteractionActionLabel(action, t),
    notices: form.notices?.filter(({ actionId }) => actionId === action.id) ?? [],
  }));
  const isStepper = state.stepCount > 1;
  const headerTitle = (isStepper ? state.step?.title : undefined) || form.title;
  const stepLabel = isStepper
    ? t('chat.question.progress', { current: state.stepIndex + 1, total: state.stepCount })
    : undefined;
  const stepAccessibilityLabel = isStepper
    ? t('chat.question.progressLabel', { current: state.stepIndex + 1, total: state.stepCount })
    : undefined;

  const dismissAction = actions.find(
    ({ action }) => action.id === form.dismissActionId || action.isDismiss,
  );
  const footerActions = actions.filter((entry) => entry !== dismissAction);
  const compactFooter = canUseCompactFooter(
    actions.map(({ action, label, notices }) => ({
      hasDecoration: Boolean(action.description) || notices.length > 0,
      label,
    })),
  );

  const stackedFormActions = actions.map(({ action, label, notices }) => (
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
  ));

  const formFooter = actions.length ? (
    compactFooter ? (
      <View className="flex-row flex-wrap items-center justify-between gap-2">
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
        <View className="flex-row flex-wrap items-center justify-end gap-2">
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
    ) : actions.length > 2 ? (
      <ScrollView
        className="max-h-52 shrink"
        contentContainerClassName="gap-2.5"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
      >
        {stackedFormActions}
      </ScrollView>
    ) : (
      <View className="gap-2.5">{stackedFormActions}</View>
    )
  ) : undefined;

  return (
    <DockCardSurface
      avoidKeyboard={avoidKeyboard}
      footer={formFooter}
      footerBordered={Boolean(formFooter)}
      header={
        <DockHeader
          disableNext={locked || state.stepIndex >= state.stepCount - 1}
          disablePrevious={locked || state.stepIndex === 0}
          onCollapse={onCollapse}
          onNext={() => state.navigate(state.stepIndex + 1)}
          onPrevious={() => state.navigate(state.stepIndex - 1)}
          showStepper={isStepper}
          stepAccessibilityLabel={stepAccessibilityLabel}
          stepLabel={stepLabel}
          title={headerTitle}
        />
      }
      onHeightChange={onHeightChange}
      testID="remote-interaction-sheet"
    >
      <ScrollView
        ref={scrollViewRef}
        className="min-h-0 shrink"
        contentContainerClassName="gap-3 px-5 pb-4"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        onLayout={() => {
          if (focusedFieldRef.current) scrollToField(focusedFieldRef.current);
        }}
        showsVerticalScrollIndicator={false}
      >
        {previewNode}
        {globalNotices.map((notice, index) => (
          <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
        ))}
        <View
          className="gap-4"
          onLayout={(event) => {
            fieldsOffsetRef.current = event.nativeEvent.layout.y;
          }}
        >
          {state.visibleFields.map((field) => (
            <View
              key={field.id}
              onLayout={(event) => {
                fieldOffsetsRef.current.set(field.id, event.nativeEvent.layout.y);
              }}
            >
              <StructuredFieldRow
                disabled={locked}
                field={field}
                onFieldBlur={(fieldId) => {
                  if (focusedFieldRef.current === fieldId) focusedFieldRef.current = null;
                }}
                onFieldFocus={(fieldId) => {
                  focusedFieldRef.current = fieldId;
                  scrollToField(fieldId);
                }}
                state={state}
              />
            </View>
          ))}
        </View>
        {failed ? (
          <Text accessibilityRole="alert" className="text-error text-xs">
            {t('chat.question.failed')}
          </Text>
        ) : null}
      </ScrollView>
    </DockCardSurface>
  );
}

function StructuredFieldRow({
  disabled,
  field,
  onFieldBlur,
  onFieldFocus,
  state,
}: {
  disabled: boolean;
  field: InteractionField;
  onFieldBlur: (fieldId: string) => void;
  onFieldFocus: (fieldId: string) => void;
  state: ReturnType<typeof useRemoteInteractionForm>;
}) {
  const { t } = useTranslation();
  const draft = state.drafts.get(field.id);
  const error = state.errors.get(field.id);
  const testID = `remote-interaction-field-${field.id}`;
  const accessibilityLabel = field.required
    ? t('remoteAgent.form.requiredLabel', { label: field.label })
    : field.label;

  if (field.kind === 'boolean') {
    if (field.required && field.defaultValue === undefined) {
      const booleanOptions = [
        { label: t('remoteAgent.form.yes'), value: true },
        { label: t('remoteAgent.form.no'), value: false },
      ] as const;
      return (
        <View className="gap-1.5 py-1" testID={testID}>
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-medium text-foreground text-sm">{field.label}</Text>
              {field.description ? (
                <Text className="text-muted-foreground text-xs">{field.description}</Text>
              ) : null}
            </View>
            <View accessibilityRole="radiogroup" className="flex-row rounded-lg bg-secondary p-0.5">
              {booleanOptions.map((option) => {
                const active = draft === option.value;
                return (
                  <Pressable
                    key={String(option.value)}
                    accessibilityLabel={`${field.label} · ${option.label}`}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active, disabled }}
                    className={`min-h-7 items-center justify-center rounded-md px-2.5 ${active ? 'bg-popover shadow-xs' : ''}`}
                    disabled={disabled}
                    onPress={() => state.setValue(field.id, option.value)}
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

    return (
      <View className="gap-1 py-1" testID={testID}>
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="font-medium text-foreground text-sm">{field.label}</Text>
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
        <View className="gap-1.5 py-1" testID={testID}>
          <View className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-medium text-foreground text-sm">{field.label}</Text>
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
      <View className="gap-1.5" testID={testID}>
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
            className={FORM_INPUT_CLASS}
            disabled={disabled}
            invalid={Boolean(error)}
            onBlur={() => onFieldBlur(field.id)}
            onChangeText={(text) => state.setCustomText(field, text)}
            onFocus={() => onFieldFocus(field.id)}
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
      <View className="gap-2" testID={testID}>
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
              className={FORM_INPUT_CLASS}
              disabled={disabled}
              invalid={Boolean(error)}
              keyboardType={keyboardType}
              multiline={multiline}
              onBlur={() => onFieldBlur(field.id)}
              onChangeText={(value) => state.setValue(field.id, value)}
              onFocus={() => onFieldFocus(field.id)}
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

  return (
    <View className="gap-1.5" testID={testID}>
      <Text className="font-medium text-foreground text-sm">{field.label}</Text>
      {field.description ? (
        <Text className="text-muted-foreground text-xs">{field.description}</Text>
      ) : null}
      <Input
        accessibilityLabel={accessibilityLabel}
        autoCapitalize={format ? 'none' : undefined}
        className={FORM_INPUT_CLASS}
        disabled={disabled}
        invalid={Boolean(error)}
        keyboardType={keyboardType}
        multiline={multiline}
        onBlur={() => onFieldBlur(field.id)}
        onChangeText={(value) => state.setValue(field.id, value)}
        onFocus={() => onFieldFocus(field.id)}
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
