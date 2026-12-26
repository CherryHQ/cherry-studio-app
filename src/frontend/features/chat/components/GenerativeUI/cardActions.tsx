import { Button, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import {
  type ActionEvent,
  type ActionPlan,
  useDataSources,
  useFormValidation,
  useGetFieldValue,
  useIsStreaming,
  useRendererQuery,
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

import {
  canShareValues,
  type Field,
  type CardSource,
} from '@/frontend/components/Message/interactive';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useI18n } from '@/frontend/i18n';
import type { PhotoMarker } from '@/shared/data/types/generativeUI';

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
type ActiveControl = Field['label'] | { query: string };
type Actions = {
  fields: Field[];
  active?: ReadonlySet<ActiveControl>;
  mount?: (control: ActiveControl) => () => void;
  enabled: boolean;
  media?: Pick<CardHost, 'photo' | 'source'>;
  result?: Submission;
  submit?: (text: string) => void;
};

export const CardActions = createContext<Actions>({ fields: [], enabled: false });

export function useCardQuery() {
  const { t } = useI18n();
  const query = useRendererQuery();
  const streaming = useIsStreaming();
  const sources = useDataSources();
  const { fields, active } = use(CardActions);
  const busy = streaming || fields.some(({ key }) => sources?.state[key] === undefined);
  if (query.errors.length) {
    return {
      busy,
      action: { label: t('common.retry'), loading: query.isRetrying, onPress: query.retry },
    };
  }
  if (!streaming && query.refresh) {
    // A page can hide a refresh button. Keep the footer for any uncovered query.
    const refreshes = new Set<string>();
    for (const control of active ?? []) {
      if (typeof control !== 'string') refreshes.add(control.query);
    }
    if (!sources || Object.keys(sources.queries).some((id) => !refreshes.has(id))) {
      return {
        busy,
        action: {
          label: t('chat.interactive.refresh'),
          loading: query.isLoading,
          onPress: query.refresh,
        },
      };
    }
  }
  return { busy };
}

function contextText(value: unknown) {
  if (value == null) return '';
  return plainLabel(typeof value === 'string' ? value : JSON.stringify(value));
}

function useSubmission(message: string | undefined, context: unknown) {
  const { t } = useI18n();
  const { fields, active } = use(CardActions);
  const getValue = useGetFieldValue();
  const visible = fields.filter((field) => !field.inspection && active?.has(field.label));
  const lines: string[] = [];
  for (const { key, label, options, accepts } of visible) {
    const value = getValue(undefined, key);
    if (!accepts(value)) return { incomplete: true };
    if (!message) continue;
    const choices = options?.map(plainLabel);
    let display: string;
    if (typeof value === 'boolean')
      display = t(value ? 'chat.interactive.on' : 'chat.interactive.off');
    else if (Array.isArray(value))
      display = value.map((i) => choices?.[i]).join(', ') || t('chat.interactive.empty');
    else if (typeof value === 'string') display = plainLabel(value);
    else display = choices?.[value] ?? String(value);
    lines.push(`• ${plainLabel(label)} = ${display}`);
  }
  if (!message) return { incomplete: false };
  // A context expression may depend on a field from an earlier step.
  const detail = visible.length === fields.length ? contextText(context) : '';
  return {
    incomplete: false,
    text: [plainLabel(message), detail, ...lines].filter(Boolean).join('\n'),
  };
}

export function useCardActions(fields: Field[], host: CardHost | undefined, enabled: boolean) {
  const continuation = use(ChatContinuationContext);
  const inFlight = useRef(false);
  const [result, setResult] = useState<Submission>();
  const [active, setActive] = useState<ReadonlySet<ActiveControl>>(() => new Set());
  const mount = useCallback((control: ActiveControl) => {
    setActive((previous) => new Set(previous).add(control));
    return () =>
      setActive((previous) => {
        const next = new Set(previous);
        next.delete(control);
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

type CardButtonProps = { label: string; action?: unknown; variant?: 'primary' | 'secondary' };

export function useCardButton({ label, action }: CardButtonProps) {
  // The shared OpenUI renderer evaluates the wire action to a plan.
  const plan = action as ActionPlan | undefined;
  const { t } = useI18n();
  const form = useFormValidation();
  const streaming = useIsStreaming();
  const trigger = useTriggerAction();
  const { enabled, result, submit, mount } = use(CardActions);
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  const onlyStep = steps.length === 1 ? steps[0] : undefined;
  const query =
    onlyStep?.type === 'run' && onlyStep.refType === 'query' ? onlyStep.statementId : undefined;
  useLayoutEffect(() => (query ? mount?.({ query }) : undefined), [mount, query]);
  const locked = useRef(false);
  const [running, setRunning] = useState(false);
  const outbound = steps.filter(
    (step) =>
      step.type === 'continue_conversation' ||
      step.type === 'open_url' ||
      step.type === 'custom_action' ||
      (step.type === 'run' && step.refType === 'mutation'),
  );
  const intent = outbound[0];
  const continuation = intent?.type === 'continue_conversation' ? intent : undefined;
  const request = continuation?.message ?? (plan ? undefined : label);
  const { text, incomplete } = useSubmission(request, continuation?.context);
  const sent = !!text && text === result?.text && result.status === 'sent';
  const failed = !!text && text === result?.text && result.status === 'failed';
  const submitting = !!request || intent?.type === 'run';
  const invalid = incomplete || Object.values(form?.errors ?? {}).some(Boolean);
  const disabled =
    streaming ||
    !enabled ||
    running ||
    result?.status === 'sending' ||
    sent ||
    (submitting && invalid) ||
    (!!request && !text);
  if (outbound.length > 1 || (action !== undefined && !steps.length)) return null;
  let caption = request ?? label;
  let detail = !invalid && text !== caption ? text : undefined;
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
        // Local steps may change fields. Send the exact preview the user tapped.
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
  return {
    detail,
    error: failed ? t('chat.input.sendFailed') : undefined,
    disabled,
    loading: running || (text === result?.text && result?.status === 'sending'),
    onPress: press,
    label: sent ? t('chat.interactive.submitted') : failed ? t('common.retry') : caption,
  };
}

export function CardButton({ props }: { props: CardButtonProps }) {
  const button = useCardButton(props);
  if (!button) return null;
  const { detail, error, label, ...controls } = button;
  return (
    <>
      {detail ? <Typography.Description>{detail}</Typography.Description> : null}
      {error ? <Typography.Description>{error}</Typography.Description> : null}
      <Button
        variant={
          props.action !== undefined && props.variant === 'primary' ? 'default' : 'secondary'
        }
        {...controls}
      >
        {label}
      </Button>
    </>
  );
}
