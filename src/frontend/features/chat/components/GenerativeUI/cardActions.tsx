import { Button, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import {
  type ActionEvent,
  type ActionPlan,
  useDataSources,
  useFormValidation,
  useGetFieldValue,
  useIsStreaming,
  useTriggerAction,
} from '@openuidev/react-lang';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import type { CardSource } from '@/frontend/components/Message/interactive';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import type { CardTextSnapshots } from '@/shared/contracts/storage';
import type { PhotoMarker } from '@/shared/data/types/generativeUI';
import { canShareValues, type Field } from '@/shared/utils/interactive';

import { ChatContinuationContext } from '../../context/ChatContinuationContext';

// Treat model-authored labels as data, even when the user later edits the message.
function plainLabel(value: string) {
  return value
    .replaceAll('[', '［')
    .replaceAll(']', '］')
    .replace(/:(?=\/\/)/g, '：')
    .replace(/&(?=#|\w+;)/g, '＆');
}

export type CardHost = {
  confirmed?: boolean;
  identity?: import('@/frontend/data/cardDrafts').CardIdentity;
  snapshots?: CardTextSnapshots;
  edit?: (source: string, title: string) => void;
  photo?: (index: number, caption: string, marks: PhotoMarker[]) => ReactNode;
  source?: (id: string, note: string) => ReactNode;
  previous?: () => CardSource | undefined;
  subscribeHistory?: (listener: () => void) => () => void;
  usage: (limit: number) => number[];
  copy: (text: string) => Promise<void>;
  share: () => void;
  open: (url: string) => void;
};

type Submission = { text: string; status: 'sending' | 'sent' | 'failed' };
type Actions = {
  fields: Field[];
  active?: ReadonlySet<string>;
  mount?: (label: string) => () => void;
  enabled: boolean;
  media?: Pick<CardHost, 'photo' | 'source'>;
  result?: Submission;
  submit?: (text: string) => void;
};

export const CardActions = createContext<Actions>({ fields: [], enabled: false });

export function useActiveField(label: string) {
  const { mount } = use(CardActions);
  useLayoutEffect(() => mount?.(label), [mount, label]);
}

function contextText(value: unknown) {
  if (value == null) return '';
  return plainLabel(typeof value === 'string' ? value : JSON.stringify(value));
}

function useSubmissionText() {
  const { t } = useI18n();
  return (fields: Field[], get: (key: string) => unknown, message: string, context?: unknown) => {
    const rows = fields
      .filter((field) => !field.inspection)
      .map(({ key, label, options, accepts }) => {
        const value = get(key);
        if (!accepts(value)) return undefined;
        const choices = options?.map(plainLabel);
        let display: string;
        if (typeof value === 'boolean')
          display = t(value ? 'chat.interactive.on' : 'chat.interactive.off');
        else if (Array.isArray(value))
          display =
            value
              .map((i) =>
                typeof i === 'number' ? choices?.[i] : String(i.id) + ' = ' + String(i.amount),
              )
              .join(', ') || t('chat.interactive.empty');
        else if (typeof value === 'string') display = plainLabel(value);
        else display = choices?.[value] ?? String(value);
        return `• ${plainLabel(label)} = ${display}`;
      });
    if (rows.includes(undefined)) return;
    return [plainLabel(message), contextText(context), ...rows].filter(Boolean).join('\n');
  };
}

export function useCardActions(fields: Field[], host: CardHost | undefined, enabled: boolean) {
  const continuation = use(ChatContinuationContext);
  const inFlight = useRef(false);
  const [result, setResult] = useState<Submission>();
  const [active, setActive] = useState<ReadonlySet<string>>(new Set());
  const mount = useCallback((label: string) => {
    setActive((previous) => new Set(previous).add(label));
    return () =>
      setActive((previous) => {
        const next = new Set(previous);
        next.delete(label);
        return next;
      });
  }, []);
  const available = enabled && !!continuation && !continuation.busy;
  const submit = useCommittedCallback((text: string) => {
    if (!available || !continuation || inFlight.current) return;
    if (!text || (result?.status === 'sent' && result.text === text)) return;
    inFlight.current = true;
    setResult({ text, status: 'sending' });
    void continuation
      .send(text)
      .then(
        () => setResult({ text, status: 'sent' }),
        () => setResult({ text, status: 'failed' }),
      )
      .finally(() => {
        inFlight.current = false;
      });
  });
  const onAction = useCommittedCallback((event: ActionEvent) => {
    if (!available || !continuation || inFlight.current) return;
    if (event.type === 'ShareAnswer') return host?.share();
    if (event.type === 'open_url') {
      const url = event.params.url;
      if (typeof url === 'string' && /^https:\/\//i.test(url)) host?.open(url);
      return;
    }
    // Continuations use the exact displayed preview, never a later form snapshot.
  });
  const value = useMemo(
    () => ({
      fields,
      active,
      mount,
      enabled: available,
      result,
      submit,
      media: enabled ? host : undefined,
    }),
    [available, enabled, fields, host, result, submit, active, mount],
  );
  return { onAction, value };
}

// The inspected record is the whole request. Never walk the other form fields.
export function SelectionAction({
  label,
  summary,
  componentId,
  missing,
}: {
  label: string;
  summary: string;
  missing: boolean;
  componentId?: string;
}) {
  const { t } = useI18n();
  const { enabled, result, submit, fields } = use(CardActions);
  const sources = useDataSources();
  if (!componentId || !canShareValues(sources?.components[componentId], fields)) return null;
  const text = plainLabel(label + '\n' + summary);
  const status = result?.text === text ? result.status : undefined;
  const disabled = !enabled || missing || result?.status === 'sending' || status === 'sent';
  return (
    <ContentStack gap="tight">
      {status === 'failed' ? (
        <Typography.Description>{t('chat.input.sendFailed')}</Typography.Description>
      ) : null}
      <Button
        variant="secondary"
        disabled={disabled}
        loading={status === 'sending'}
        onPress={() => {
          if (!disabled) submit?.(text);
        }}
      >
        {status === 'sent'
          ? t('chat.interactive.submitted')
          : status === 'failed'
            ? t('common.retry')
            : plainLabel(label)}
      </Button>
    </ContentStack>
  );
}

function ActionButton({
  label,
  plan,
  variant,
}: {
  label: string;
  plan?: ActionPlan;
  variant?: 'primary' | 'secondary';
}) {
  const { t } = useI18n();
  const form = useFormValidation();
  const streaming = useIsStreaming();
  const trigger = useTriggerAction();
  const getValue = useGetFieldValue();
  const { fields, active, enabled, result, submit } = use(CardActions);
  const locked = useRef(false);
  const [running, setRunning] = useState(false);
  const submissionText = useSubmissionText();
  const outbound =
    plan?.steps.filter(
      (step) =>
        step.type === 'continue_conversation' ||
        step.type === 'open_url' ||
        step.type === 'custom_action' ||
        (step.type === 'run' && step.refType === 'mutation'),
    ) ?? [];
  const intent = outbound[0];
  const continuation = intent?.type === 'continue_conversation' ? intent : undefined;
  const request = continuation?.message ?? (plan ? undefined : label);
  const visible = fields.filter((field) => !field.inspection && active?.has(field.label));
  // A context expression can refer to a now-hidden field. Omit the whole
  // expression in that case rather than attempting to redact derived strings.
  const context = fields.some((field) => field.inspection || !active?.has(field.label))
    ? undefined
    : continuation?.context;
  const text =
    request && submissionText(visible, (key) => getValue(undefined, key), request, context);
  const sent = !!text && text === result?.text && result.status === 'sent';
  const failed = !!text && text === result?.text && result.status === 'failed';
  const submitting = !!request || intent?.type === 'run';
  const invalid = Object.values(form?.errors ?? {}).some(Boolean);
  const disabled =
    streaming ||
    !enabled ||
    running ||
    result?.status === 'sending' ||
    sent ||
    (submitting && invalid) ||
    (!!request && !text);
  if (outbound.length > 1 || (plan && !plan.steps.length)) return null;
  let caption = request ?? label;
  let detail = contextText(context);
  if (intent?.type === 'open_url') {
    if (!/^https:\/\//i.test(intent.url)) return null;
    detail = intent.url;
  }
  if (intent?.type === 'custom_action') caption = t('common.share');
  if (intent?.type === 'run') caption = t('common.copy');
  async function press() {
    if (disabled || locked.current || (submitting && form && !form.validateForm())) return;
    locked.current = true;
    setRunning(true);
    try {
      if (text) {
        if (plan) {
          const steps = plan.steps.filter((step) => step.type !== 'continue_conversation');
          if (steps.length) await trigger(label, undefined, { ...plan, steps });
        }
        submit?.(text);
      } else await trigger(label, undefined, plan);
    } finally {
      locked.current = false;
      setRunning(false);
    }
  }
  return (
    <>
      {text && text !== caption ? (
        <Typography.Description>{text}</Typography.Description>
      ) : detail ? (
        <Typography.Description>{detail}</Typography.Description>
      ) : null}
      {failed ? (
        <Typography.Description>{t('chat.input.sendFailed')}</Typography.Description>
      ) : null}
      <Button
        variant={variant === 'primary' ? 'default' : 'secondary'}
        disabled={disabled}
        loading={running || (text === result?.text && result?.status === 'sending')}
        onPress={press}
      >
        {sent ? t('chat.interactive.submitted') : failed ? t('common.retry') : caption}
      </Button>
    </>
  );
}

export function CardButton({
  props,
}: {
  props: { label: string; action?: unknown; variant?: 'primary' | 'secondary' };
}) {
  // The action schema describes the wire value. Renderer evaluates it to a plan.
  if (props.action === undefined) return <ActionButton label={props.label} />;
  const plan = props.action as ActionPlan | null;
  if (!Array.isArray(plan?.steps)) return null;
  return <ActionButton label={props.label} plan={plan} variant={props.variant} />;
}
