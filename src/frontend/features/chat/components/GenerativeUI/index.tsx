import { Button, Typography, Accordion, Switch } from '@cherrystudio/ui/components';
import { ContentStack, Inline, useMessageListDisclosureToggle } from '@cherrystudio/ui/layout';
import { Renderer, useCreateFormValidation, FormValidationContext } from '@openuidev/react-lang';
import {
  type ComponentProps,
  type ReactElement,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';
import {
  inputState,
  cachedCard,
  type CardRevision,
} from '@/frontend/components/Message/interactive';
import { useI18n } from '@/frontend/i18n';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import {
  type FieldValue,
  mergeCard,
  readProgram,
  readValidatedStatic,
  revisionForBlock,
} from '@/shared/utils/interactive';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { type CardHost, CardActions, useCardActions } from './cardActions';
import { CardLoading } from './CardLoading';
import { library } from './library';

type Props = {
  host?: CardHost;
  isStreaming?: boolean;
  scope?: string;
  source: string;
  fallback: ReactElement;
};
const loading = <CardLoading />;

function validatedProgram(
  source: string,
  streaming: boolean,
  scope?: string,
  revision?: CardRevision,
  host?: CardHost,
) {
  if (streaming) {
    const parsed = readProgram(source, true);
    return parsed ? { ...parsed, inputs: undefined, content: source } : null;
  }
  const validated = readValidatedStatic(source);
  if (!validated) return null;
  const {
    program: parsed,
    result: { stateDeclarations },
  } = validated;
  const inputs =
    scope && (revision || Object.keys(stateDeclarations).length)
      ? inputState(scope, source, parsed.fields, {
          identity: host?.identity,
          snapshots: host?.snapshots,
          revision,
          defaults: stateDeclarations,
        })
      : undefined;
  return { ...parsed, inputs, content: source };
}

// Merge only finished edits. A complete standalone answer always owns fresh state.
// Keep a merged revision in memory while the original answer is offscreen.
function applyEdit(
  source: string,
  scope?: string,
  host?: CardHost,
): { program: ReturnType<typeof validatedProgram>; waitingForBase: boolean } {
  if (!scope || !host) return { program: null, waitingForBase: false };
  const failed = { program: null, waitingForBase: false };
  const identity = host.identity;
  if (identity && identity.revision !== undefined) {
    const saved = revisionForBlock(identity.revision ?? undefined, {
      ...identity,
      digest: sha256HexOfText(source),
    });
    return saved
      ? {
          program: validatedProgram(
            saved.content,
            false,
            scope,
            { patch: source, inherited: {} },
            host,
          ),
          waitingForBase: false,
        }
      : failed;
  }
  const stored = cachedCard({ scope, source });
  if (stored?.content)
    return {
      program: validatedProgram(
        stored.content,
        false,
        scope,
        { patch: source, inherited: {} },
        host,
      ),
      waitingForBase: false,
    };
  if (!host.previous) return failed;
  const previous = host.previous();
  if (!previous) return { ...failed, waitingForBase: true };
  const base = cachedCard(previous);
  const merged = mergeCard(base?.content ?? previous.source, source);
  if (!merged) return failed;
  const inherited = Object.fromEntries(merged.inherit.map((key) => [key, base?.state[key]]));
  return {
    program: validatedProgram(merged.content, false, scope, { patch: source, inherited }, host),
    waitingForBase: false,
  };
}

type Frame = {
  source: string;
  streaming: boolean;
  revision: number;
  program: ReturnType<typeof validatedProgram>;
  identity?: CardHost['identity'];
  checkedHost?: CardHost;
  waitingForBase: boolean;
};

// Keep the renderer and the last safe preview while more declarations arrive.
// A replacement answer must start with a fresh renderer and input state.
function nextFrame(
  source: string,
  streaming: boolean,
  scope?: string,
  host?: CardHost,
  previous?: Frame,
): Frame {
  const append = previous?.streaming && source.startsWith(previous.source);
  const standalone = validatedProgram(source, streaming, scope, undefined, host);
  const edit =
    !standalone && !streaming && host?.confirmed !== false ? applyEdit(source, scope, host) : null;
  const program = standalone ?? edit?.program ?? null;
  return {
    source,
    streaming,
    revision: previous ? previous.revision + (append ? 0 : 1) : 0,
    program: program ?? (append && streaming ? previous.program : null),
    identity: host?.identity,
    checkedHost: !streaming && !program ? host : undefined,
    waitingForBase: !streaming && !program && !!edit?.waitingForBase,
  };
}

function CardOptions({
  host,
  inputs,
  title,
  content,
  reset,
}: {
  host: CardHost;
  inputs?: ReturnType<typeof inputState>;
  title: string;
  content: string;
  reset: () => void;
}) {
  const { t } = useI18n();
  const preserve = useMessageListDisclosureToggle();
  const [memory, setMemory] = useState(!!inputs?.device?.memoryOnly);
  const [failed, setFailed] = useState(!!inputs?.device?.failed);
  const [saved, setSaved] = useState(false);
  useLayoutEffect(() => {
    if (!inputs) return;
    inputs.listen(
      (ok) => setFailed(!ok),
      () => setSaved(false),
    );
    return () => inputs.listen();
  }, [inputs]);
  return (
    <ContentStack gap="compact">
      {failed ? (
        <Typography.Description>{t('chat.interactive.notSaved')}</Typography.Description>
      ) : null}
      {inputs?.device?.dropped ? (
        <Typography.Description>{t('chat.interactive.changedFields')}</Typography.Description>
      ) : null}
      <Accordion type="single" variant="inline" onValueChange={preserve}>
        <Accordion.Item value="card">
          <Accordion.Trigger>{t('chat.interactive.options')}</Accordion.Trigger>
          <Accordion.Content>
            <ContentStack gap="compact">
              {host.edit ? (
                <Button
                  variant="secondary"
                  onPress={() => host.edit?.(content, title || t('chat.interactive.edit'))}
                >
                  {t('chat.interactive.edit')}
                </Button>
              ) : null}
              {inputs?.device ? (
                <>
                  <Inline align="center" justify="between">
                    <Typography.Body fit="compress">
                      {t('chat.interactive.memoryOnly')}
                    </Typography.Body>
                    <Switch
                      accessibilityLabel={t('chat.interactive.memoryOnly')}
                      value={memory}
                      onValueChange={(next) => {
                        setFailed(!inputs.change(next ? 'memory' : 'device'));
                        setSaved(false);
                        setMemory(next);
                      }}
                    />
                  </Inline>
                  {inputs.device.hasText && !memory ? (
                    <Button
                      variant="secondary"
                      onPress={() => {
                        const ok = inputs.change('text');
                        setFailed(!ok);
                        setSaved(ok);
                      }}
                    >
                      {saved ? t('chat.interactive.textSaved') : t('chat.interactive.saveText')}
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    onPress={() => {
                      if (inputs.change('reset')) reset();
                      else setFailed(true);
                    }}
                  >
                    {t('chat.interactive.reset')}
                  </Button>
                </>
              ) : null}
            </ContentStack>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion>
    </ContentStack>
  );
}

const Program = memo(function Program({
  scope,
  host,
  program,
  streaming,
  onFail,
  reset,
}: {
  reset: () => void;
  scope?: string;
  host?: CardHost;
  program: NonNullable<Frame['program']>;
  streaming: boolean;
  onFail: () => void;
}) {
  const form = useCreateFormValidation();
  const actions = useCardActions(
    program.fields,
    host,
    !!scope && !streaming && host?.confirmed !== false,
  );
  const tools = useMemo(
    () =>
      host
        ? {
            usage: async ({ limit = 5 }: Record<string, unknown>) => {
              if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 8)
                throw new Error('Invalid window');
              return { totals: host.usage(limit) };
            },
            copyText: async ({ text }: Record<string, unknown>) => {
              if (
                !actions.value.enabled ||
                typeof text !== 'string' ||
                !text.length ||
                text.length > 2048
              )
                throw new Error('Copy unavailable');
              await host.copy(text);
              return { copied: true };
            },
          }
        : undefined,
    [host, actions.value.enabled],
  );
  const handleError = useCallback<NonNullable<ComponentProps<typeof Renderer>['onError']>>(
    (errors) => {
      if (
        !streaming &&
        errors.some(
          (error) =>
            error.severity !== 'warning' && error.source !== 'query' && error.source !== 'mutation',
        )
      )
        onFail();
    },
    [onFail, streaming],
  );
  // A streaming renderer may be discarded. Remember only edits made in this
  // renderer, in memory, until the same program passes complete validation.
  const [draft, setDraft] = useState<Record<string, FieldValue>>({});
  const remember = useCallback(
    (snapshot: Record<string, unknown>) => {
      setDraft((last) => {
        const next = { ...last };
        for (const field of program.fields) {
          const value = snapshot[field.key];
          if (
            field.accepts(value) &&
            (Object.hasOwn(last, field.key) ||
              JSON.stringify(value) !== JSON.stringify(field.initial))
          )
            next[field.key] = value;
        }
        return next;
      });
    },
    [program.fields],
  );
  const { inputs } = program;
  const settled = useMemo(() => {
    if (!inputs || !Object.keys(draft).length) return inputs;
    const initialState = { ...inputs.initialState };
    for (const { key, accepts } of program.fields) {
      const value = draft[key];
      if (accepts(value)) initialState[key] = value;
    }
    let saved = false;
    return {
      ...inputs,
      initialState,
      rememberRevision: () => {
        if (saved) return;
        saved = true;
        inputs.save(initialState);
      },
    };
  }, [draft, inputs, program.fields]);
  useLayoutEffect(() => {
    settled?.rememberRevision?.();
    if (!settled?.device || !program.fields.some((field) => field.control === 'Slider')) return;
    const listener = observeAppLifecycle({ onInactive: settled.flush });
    return () => {
      listener.remove();
      settled.flush();
    };
  }, [settled, program.fields]);
  return (
    <FormValidationContext value={form}>
      <CardActions value={actions.value}>
        <Renderer
          response={program.response}
          onAction={actions.onAction}
          toolProvider={tools}
          isStreaming={streaming}
          initialState={settled?.initialState}
          onStateUpdate={streaming ? remember : settled?.save}
          onParseResult={settled?.rememberRevision}
          library={library}
          publishObservability={false}
          onError={handleError}
        />
        {!streaming && host?.identity && (host.edit || settled?.device) ? (
          <CardOptions
            host={host}
            inputs={settled}
            title={program.title}
            content={program.content}
            reset={reset}
          />
        ) : null}
      </CardActions>
    </FormValidationContext>
  );
});

function CardStream({ host, scope, source, isStreaming = false, fallback }: Props) {
  const { t } = useI18n();
  // One assignment per line. A chunk can cut through a number or an expression.
  const complete = isStreaming ? source.slice(0, source.lastIndexOf('\n') + 1) : source;
  const [frame, setFrame] = useState(() => nextFrame(complete, isStreaming, scope, host));
  const [reset, setReset] = useState(0);
  const [failedRevision, setFailedRevision] = useState<number>();
  const handleFail = useCallback(() => setFailedRevision(frame.revision), [frame.revision]);
  const needsFrameUpdate =
    frame.source !== complete ||
    frame.streaming !== isStreaming ||
    (!isStreaming && frame.identity !== host?.identity) ||
    (!frame.program && !isStreaming && frame.checkedHost !== host);
  const waitingForBase = !needsFrameUpdate && frame.waitingForBase;
  useLayoutEffect(() => {
    if (!waitingForBase || !host?.subscribeHistory) return;
    return host.subscribeHistory(() => {
      setFrame((current) => {
        if (!current.waitingForBase) return current;
        const next = nextFrame(current.source, false, scope, host, current);
        return next.program || !next.waitingForBase ? next : current;
      });
    });
  }, [host, scope, waitingForBase]);
  if (needsFrameUpdate) {
    setFrame(nextFrame(complete, isStreaming, scope, host, frame));
    return null;
  }
  const unavailable = isStreaming ? loading : fallback;
  if (!frame.program || failedRevision === frame.revision) {
    if (isStreaming && complete && !/^\s*root\s*=/m.test(complete) && host?.previous)
      return <Typography.Description>{t('chat.interactive.updating')}</Typography.Description>;
    return unavailable;
  }
  return (
    <ErrorBoundary
      key={frame.revision}
      resetKeys={[complete, isStreaming]}
      operation="chat.generativeUI"
      fallback={() => unavailable}
    >
      <Program
        key={reset}
        reset={() => {
          setFrame(nextFrame(complete, isStreaming, scope, host, frame));
          setReset((value) => value + 1);
        }}
        program={frame.program}
        host={host}
        scope={scope}
        streaming={isStreaming}
        onFail={handleFail}
      />
    </ErrorBoundary>
  );
}

export function GenerativeUI(props: Props) {
  return <CardStream key={props.scope} {...props} />;
}

export type { CardHost } from './cardActions';
