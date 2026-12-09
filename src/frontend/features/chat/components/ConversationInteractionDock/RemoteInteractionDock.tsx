/* oxlint-disable react/no-array-index-key -- Form notices follow immutable server order. */
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import {
  InteractionCard,
  Button,
  RadioGroup,
  Switch,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { type ReactNode, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
import { DockHeader, DockNoticeLine, DockPreviewStrip } from './InteractionDockContent';

export type RemoteInteractionDockProps = {
  avoidKeyboard?: boolean;
  collapsed: boolean;
  disabled: boolean;
  dismissed?: boolean;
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
  dismissed: controlledDismissed,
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
  const [localDismissed, setLocalDismissed] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open && localDismissed) {
      setLocalDismissed(false);
    }
  }
  const inFlight = useRef(false);
  const locked = disabled || submitting !== undefined;
  const dismissed = controlledDismissed ?? localDismissed;
  const visible = open && !dismissed;

  async function respond(response: FormSubmission, isDismissAction = false) {
    if (locked || !open || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(response.actionId);
    setFailed(false);
    if (isDismissAction) {
      setLocalDismissed(true);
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
        setLocalDismissed(false);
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
      <ContentStack key={action.id} gap="tight">
        <InteractionCard.Action
          accessibilityHint={action.description}
          disabled={locked}
          label={label}
          loading={submitting === action.id}
          onPress={() => onSubmit(action)}
          testID={`remote-interaction-action-${action.id}`}
          tone={action.tone}
        />
        {action.description ? (
          <InteractionCard.ActionNote>
            <Typography.Caption>{action.description}</Typography.Caption>
          </InteractionCard.ActionNote>
        ) : null}
        {actionNotices.map((notice, index) => (
          <InteractionCard.ActionNote key={index}>
            <DockNoticeLine notice={notice} />
          </InteractionCard.ActionNote>
        ))}
      </ContentStack>
    );
  });
  const scrollStackActions = stackActions.length > 2;

  return (
    <InteractionCard
      attentionVariant="approval"
      avoidKeyboard={avoidKeyboard}
      isSubmitting={Boolean(submitting)}
      footer={
        <ContentStack gap="control">
          {scrollStackActions ? (
            <InteractionCard.ActionScroll layout="approval">
              {stackActionItems}
            </InteractionCard.ActionScroll>
          ) : (
            stackActionItems
          )}
          {inlineReason && dismissAction ? (
            <InteractionCard.Guidance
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
              <InteractionCard.Action
                compact
                disabled={locked}
                label={
                  hasReason
                    ? t('chat.interaction.send')
                    : remoteInteractionActionLabel(dismissAction, t)
                }
                loading={submitting === dismissAction.id}
                onPress={() => onSubmit(dismissAction)}
                testID={`remote-interaction-action-${dismissAction.id}`}
                tone={hasReason ? 'primary' : 'secondary'}
              />
            </InteractionCard.Guidance>
          ) : null}
        </ContentStack>
      }
      header={<DockHeader onCollapse={onCollapse} title={form.title} />}
      onHeightChange={onHeightChange}
      testID="remote-interaction-sheet"
    >
      {hasBody ? (
        <InteractionCard.Body layout="approval">
          {previewNode}
          {globalNotices.map((notice, index) => (
            <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
          ))}
          {failed ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t('chat.question.failed')}
            </Typography.Caption>
          ) : null}
        </InteractionCard.Body>
      ) : null}
    </InteractionCard>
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
      <ContentStack gap="compact">
        <InteractionCard.Guidance
          accessibilityLabel={`${field.label} · ${customPlaceholder}`}
          disabled={locked}
          onChangeText={(text) => state.setCustomText(field, text)}
          onSubmitEditing={handlePrimary}
          placeholder={customPlaceholder}
          returnKeyType={isLastStep ? 'done' : 'next'}
          value={customText}
        />
        <Inline gap="compact" justify="end" wrap>
          <InteractionCard.Action
            compact
            disabled={locked}
            label={remoteInteractionActionLabel(cancelAction, t)}
            loading={submitting === cancelAction.id}
            onPress={() => onSubmit(cancelAction)}
            testID={`remote-interaction-action-${cancelAction.id}`}
            tone="secondary"
          />
          <InteractionCard.Action
            compact
            disabled={locked}
            label={primaryLabel}
            loading={isLastStep && submitting === submitAction.id}
            onPress={handlePrimary}
            testID={
              isLastStep
                ? `remote-interaction-action-${submitAction.id}`
                : 'remote-interaction-step-advance'
            }
            tone={hasCurrentAnswer ? 'primary' : 'secondary'}
          />
        </Inline>
      </ContentStack>
    ) : field.customText ? (
      <InteractionCard.Guidance
        accessibilityLabel={`${field.label} · ${customPlaceholder}`}
        disabled={locked}
        onChangeText={(text) => state.setCustomText(field, text)}
        onSubmitEditing={handlePrimary}
        placeholder={customPlaceholder}
        returnKeyType={isLastStep ? 'done' : 'next'}
        value={customText}
      >
        {cancelAction ? (
          <InteractionCard.Action
            compact
            disabled={locked}
            label={remoteInteractionActionLabel(cancelAction, t)}
            loading={submitting === cancelAction.id}
            onPress={() => onSubmit(cancelAction)}
            testID={`remote-interaction-action-${cancelAction.id}`}
            tone="secondary"
          />
        ) : null}
        {submitAction ? (
          <InteractionCard.Action
            compact
            disabled={locked}
            label={primaryLabel}
            loading={isLastStep && submitting === submitAction.id}
            onPress={handlePrimary}
            testID={
              isLastStep
                ? `remote-interaction-action-${submitAction.id}`
                : 'remote-interaction-step-advance'
            }
            tone={hasCurrentAnswer || !cancelAction ? 'primary' : 'secondary'}
          />
        ) : null}
      </InteractionCard.Guidance>
    ) : cancelAction || submitAction ? (
      <Inline gap="compact" justify="end" wrap>
        {cancelAction ? (
          <InteractionCard.Action
            compact
            disabled={locked}
            label={remoteInteractionActionLabel(cancelAction, t)}
            loading={submitting === cancelAction.id}
            onPress={() => onSubmit(cancelAction)}
            testID={`remote-interaction-action-${cancelAction.id}`}
            tone="secondary"
          />
        ) : null}
        {submitAction ? (
          <InteractionCard.Action
            compact
            disabled={locked}
            label={primaryLabel}
            loading={isLastStep && submitting === submitAction.id}
            onPress={handlePrimary}
            testID={
              isLastStep
                ? `remote-interaction-action-${submitAction.id}`
                : 'remote-interaction-step-advance'
            }
            tone="primary"
          />
        ) : null}
      </Inline>
    ) : null;

  const questionFooter =
    extraActions.length || footerActionsNode ? (
      <ContentStack gap="control">
        {extraActions.length ? (
          <Inline align="stretch" gap="compact" wrap>
            {extraActions.map((action) => (
              <InteractionCard.Action
                compact
                key={action.id}
                disabled={locked}
                label={remoteInteractionActionLabel(action, t)}
                loading={submitting === action.id}
                onPress={() => onSubmit(action)}
                testID={`remote-interaction-action-${action.id}`}
                tone={action.tone === 'destructive' ? 'destructive' : 'secondary'}
              />
            ))}
          </Inline>
        ) : null}
        {footerActionsNode}
      </ContentStack>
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
    <InteractionCard
      attentionVariant="question"
      avoidKeyboard={avoidKeyboard}
      isSubmitting={Boolean(submitting)}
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
        <InteractionCard.Body layout="question">
          {field.description ? (
            <Typography.Caption selectable>{field.description}</Typography.Caption>
          ) : null}
          {previewNode}
          {globalNotices.map((notice, index) => (
            <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
          ))}
          {field.options.length ? (
            <ContentStack testID={`remote-interaction-field-${field.id}`}>
              {field.options.map((option, index) => (
                <InteractionCard.Option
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
            </ContentStack>
          ) : null}
          {error ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')}
            </Typography.Caption>
          ) : null}
          {failed ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t('chat.question.failed')}
            </Typography.Caption>
          ) : null}
        </InteractionCard.Body>
      ) : null}
    </InteractionCard>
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
  const compactFooter =
    actions.length > 0 &&
    actions.length <= 2 &&
    actions.every(({ action, notices }) => !action.description && notices.length === 0);

  const stackedFormActions = actions.map(({ action, label, notices }) => (
    <ContentStack key={action.id} gap="tight">
      <InteractionCard.Action
        accessibilityHint={action.description}
        disabled={locked}
        label={label}
        loading={submitting === action.id}
        onPress={() => onSubmit(action)}
        testID={`remote-interaction-action-${action.id}`}
        tone={action.tone}
      />
      {action.description ? (
        <InteractionCard.ActionNote>
          <Typography.Caption>{action.description}</Typography.Caption>
        </InteractionCard.ActionNote>
      ) : null}
      {notices.map((notice, index) => (
        <InteractionCard.ActionNote key={index}>
          <DockNoticeLine notice={notice} />
        </InteractionCard.ActionNote>
      ))}
    </ContentStack>
  ));

  const formFooter = actions.length ? (
    compactFooter ? (
      <Inline gap="compact" justify="between" wrap>
        {dismissAction ? (
          <InteractionCard.Action
            compact
            disabled={locked}
            label={dismissAction.label}
            loading={submitting === dismissAction.action.id}
            onPress={() => onSubmit(dismissAction.action)}
            testID={`remote-interaction-action-${dismissAction.action.id}`}
            tone="quiet"
          />
        ) : (
          <ContentStack />
        )}
        <Inline gap="compact" justify="end" wrap>
          {footerActions.map(({ action, label }) => (
            <InteractionCard.Action
              compact
              key={action.id}
              disabled={locked}
              label={label}
              loading={submitting === action.id}
              onPress={() => onSubmit(action)}
              testID={`remote-interaction-action-${action.id}`}
              tone={action.tone}
            />
          ))}
        </Inline>
      </Inline>
    ) : actions.length > 2 ? (
      <InteractionCard.ActionScroll layout="form">
        {stackedFormActions}
      </InteractionCard.ActionScroll>
    ) : (
      <ContentStack gap="control">{stackedFormActions}</ContentStack>
    )
  ) : undefined;

  return (
    <InteractionCard
      attentionVariant={isQuestionInteractionForm(form) ? 'question' : 'approval'}
      avoidKeyboard={avoidKeyboard}
      isSubmitting={Boolean(submitting)}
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
      <InteractionCard.Form
        header={
          <>
            {previewNode}
            {globalNotices.map((notice, index) => (
              <DockNoticeLine key={index} notice={notice} testID="remote-interaction-notice" />
            ))}
          </>
        }
        fields={state.visibleFields.map((field) => ({
          id: field.id,
          content: <StructuredFieldRow disabled={locked} field={field} state={state} />,
        }))}
        footer={
          failed ? (
            <Typography.Caption accessibilityRole="alert" tone="error">
              {t('chat.question.failed')}
            </Typography.Caption>
          ) : null
        }
      />
    </InteractionCard>
  );
}

function StructuredFieldRow({
  disabled,
  field,
  state,
}: {
  disabled: boolean;
  field: InteractionField;
  state: ReturnType<typeof useRemoteInteractionForm>;
}) {
  const { t } = useTranslation();
  const draft = state.drafts.get(field.id);
  const error = state.errors.get(field.id);
  const errorLabel = error
    ? t(error === 'required' ? 'remoteAgent.form.required' : 'remoteAgent.form.invalid')
    : undefined;
  const testID = `remote-interaction-field-${field.id}`;
  const accessibilityLabel = field.required
    ? t('remoteAgent.form.requiredLabel', { label: field.label })
    : field.label;

  if (
    (field.kind === 'boolean' && field.required && field.defaultValue === undefined) ||
    (field.kind === 'select' && isCompactSegmentedSelect(field))
  ) {
    const isBoolean = field.kind === 'boolean';
    const options = isBoolean
      ? [
          { label: t('remoteAgent.form.yes'), value: 'yes' },
          { label: t('remoteAgent.form.no'), value: 'no' },
        ]
      : field.options;
    const value =
      typeof draft === 'boolean'
        ? draft
          ? 'yes'
          : 'no'
        : typeof draft === 'object'
          ? draft.selected[0]
          : undefined;

    return (
      <InteractionCard.Control
        control="segments"
        label={field.label}
        description={field.description}
        error={errorLabel}
        testID={testID}
      >
        <RadioGroup.Segments
          accessibilityLabel={accessibilityLabel}
          allowDeselect={!isBoolean}
          disabled={disabled}
          options={options.map(({ value, label }) => ({
            value,
            label,
            accessibilityLabel: isBoolean ? `${field.label} · ${label}` : label,
          }))}
          value={value}
          onValueChange={(next: string | undefined) => {
            // The form toggles the tapped option, including the one being cleared.
            const tapped = next ?? value;
            if (tapped === undefined) return;
            if (isBoolean) state.setValue(field.id, tapped === 'yes');
            else state.select(field, tapped);
          }}
        />
      </InteractionCard.Control>
    );
  }

  if (field.kind === 'boolean') {
    return (
      <InteractionCard.Control
        control="switch"
        label={field.label}
        description={field.description}
        error={errorLabel}
        testID={testID}
      >
        <Switch
          accessibilityLabel={accessibilityLabel}
          disabled={disabled}
          onValueChange={(value) => state.setValue(field.id, value)}
          value={draft === true}
        />
      </InteractionCard.Control>
    );
  }

  if (field.kind === 'select') {
    const selected = typeof draft === 'object' ? draft.selected : [];
    const customLabel = t(
      field.customText?.mode === 'note' ? 'chat.question.custom' : 'remoteAgent.form.custom',
    );
    return (
      <ContentStack gap="snug" testID={testID}>
        <Typography.Compact emphasis="medium">{field.label}</Typography.Compact>
        {field.description ? <Typography.Caption>{field.description}</Typography.Caption> : null}
        <ContentStack>
          {field.options.map((option, optIndex) => (
            <InteractionCard.Option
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
        </ContentStack>
        {field.customText ? (
          <InteractionCard.Input
            accessibilityLabel={`${field.label} · ${customLabel}`}
            disabled={disabled}
            invalid={Boolean(error)}
            onChangeText={(text) => state.setCustomText(field, text)}
            placeholder={customLabel}
            value={typeof draft === 'object' ? draft.text : ''}
          />
        ) : null}
        {error ? (
          <Typography.Caption accessibilityRole="alert" tone="error">
            {errorLabel}
          </Typography.Caption>
        ) : null}
      </ContentStack>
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
      <ContentStack gap="compact" testID={testID}>
        <ContentStack align="start">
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
        </ContentStack>
        {expanded ? (
          <>
            {field.description ? (
              <Typography.Caption>{field.description}</Typography.Caption>
            ) : null}
            <InteractionCard.Input
              accessibilityLabel={accessibilityLabel}
              autoCapitalize={format ? 'none' : undefined}
              disabled={disabled}
              invalid={Boolean(error)}
              keyboardType={keyboardType}
              multiline={multiline}
              onChangeText={(value) => state.setValue(field.id, value)}
              value={stringValue}
            />
            {error ? (
              <Typography.Caption accessibilityRole="alert" tone="error">
                {errorLabel}
              </Typography.Caption>
            ) : null}
          </>
        ) : null}
      </ContentStack>
    );
  }

  return (
    <ContentStack gap="snug" testID={testID}>
      <Typography.Compact emphasis="medium">{field.label}</Typography.Compact>
      {field.description ? <Typography.Caption>{field.description}</Typography.Caption> : null}
      <InteractionCard.Input
        accessibilityLabel={accessibilityLabel}
        autoCapitalize={format ? 'none' : undefined}
        disabled={disabled}
        invalid={Boolean(error)}
        keyboardType={keyboardType}
        multiline={multiline}
        onChangeText={(value) => state.setValue(field.id, value)}
        value={stringValue}
      />
      {error ? (
        <Typography.Caption accessibilityRole="alert" tone="error">
          {errorLabel}
        </Typography.Caption>
      ) : null}
    </ContentStack>
  );
}
