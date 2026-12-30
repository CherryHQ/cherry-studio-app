import { mergeStatements } from '@openuidev/lang-core';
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
  isTextDraft,
  cachedCard,
  type CardRevision,
  type FieldValue,
  readValidatedStatic,
  programStatements,
  readProgram,
} from '@/frontend/components/Message/interactive';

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
  program?: ReturnType<typeof readProgram>,
) {
  if (streaming) {
    const parsed = program === undefined ? readProgram(source, true) : program;
    return parsed ? { ...parsed, inputs: undefined } : null;
  }
  const validated = readValidatedStatic(source, program);
  if (!validated) return null;
  const {
    program: parsed,
    result: { stateDeclarations },
  } = validated;
  const inputs =
    scope && (revision || Object.keys(stateDeclarations).length)
      ? inputState(scope, source, parsed.fields, { revision, defaults: stateDeclarations })
      : undefined;
  return { ...parsed, inputs };
}

// Compatibility for older replies containing only changed assignments.
// Standalone cards never consult earlier answers or inherit their drafts.
function applyLegacyEdit(
  source: string,
  scope?: string,
  host?: CardHost,
): { program: ReturnType<typeof validatedProgram>; waitingForBase: boolean } {
  if (!scope || !host) return { program: null, waitingForBase: false };
  try {
    const changes = programStatements(source);
    const stored = cachedCard({ scope, source });
    if (stored?.content) {
      return {
        program: validatedProgram(stored.content, false, scope, { patch: source, inherited: {} }),
        waitingForBase: false,
      };
    }
    if (!host.previous) return { program: null, waitingForBase: false };
    const previous = host.previous();
    if (!previous) return { program: null, waitingForBase: true };
    const base = cachedCard(previous);
    const content = base?.content ?? previous.source;
    const original = readProgram(content);
    if (!original) return { program: null, waitingForBase: false };
    if (!changes.some((change) => original.ids.has(change.id))) {
      return { program: null, waitingForBase: false };
    }
    const merged = mergeStatements(content, source);
    const next = readProgram(merged);
    if (!next) return { program: null, waitingForBase: false };
    // A legacy reply can replace a rows declaration while retaining the old
    // buttons. Only a standalone card can reassign those positions to new records.
    if (
      original.tableActionRows.length &&
      next.tableActionRows.length &&
      JSON.stringify(next.tableActionRows) !== JSON.stringify(original.tableActionRows)
    )
      return { program: null, waitingForBase: false };
    const inherited: Record<string, unknown> = {};
    for (const { key, label, options, inspection } of next.fields) {
      if (changes.some((change) => change.id === key)) continue;
      const prior = original.fields.find((f) => f.key === key);
      if (
        prior?.label === label &&
        !isTextDraft(prior) &&
        prior.inspection === inspection &&
        JSON.stringify(prior.options) === JSON.stringify(options)
      )
        inherited[key] = base?.state[key];
    }
    return {
      program: validatedProgram(merged, false, scope, { patch: source, inherited }, next),
      waitingForBase: false,
    };
  } catch {
    return { program: null, waitingForBase: false };
  }
}

type Frame = {
  source: string;
  streaming: boolean;
  revision: number;
  program: ReturnType<typeof validatedProgram>;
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
  const standalone = validatedProgram(source, streaming, scope);
  const edit =
    !standalone && !streaming && host?.confirmed !== false
      ? applyLegacyEdit(source, scope, host)
      : null;
  const program = standalone ?? edit?.program ?? null;
  return {
    source,
    streaming,
    revision: previous ? previous.revision + (append ? 0 : 1) : 0,
    program: program ?? (append && streaming ? previous.program : null),
    checkedHost: !streaming && !program ? host : undefined,
    waitingForBase: !streaming && !program && !!edit?.waitingForBase,
  };
}

const Program = memo(function Program({
  scope,
  host,
  program,
  streaming,
  onFail,
}: {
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
      </CardActions>
    </FormValidationContext>
  );
});

function CardStream({ host, scope, source, isStreaming = false, fallback }: Props) {
  // One assignment per line. A chunk can cut through a number or an expression.
  const complete = isStreaming ? source.slice(0, source.lastIndexOf('\n') + 1) : source;
  const [frame, setFrame] = useState(() => nextFrame(complete, isStreaming, scope, host));
  const [failedRevision, setFailedRevision] = useState<number>();
  const handleFail = useCallback(() => setFailedRevision(frame.revision), [frame.revision]);
  const needsFrameUpdate =
    frame.source !== complete ||
    frame.streaming !== isStreaming ||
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
  if (!frame.program || failedRevision === frame.revision) return unavailable;
  return (
    <ErrorBoundary
      key={frame.revision}
      resetKeys={[complete, isStreaming]}
      operation="chat.generativeUI"
      fallback={() => unavailable}
    >
      <Program
        program={frame.program}
        host={host}
        scope={scope}
        streaming={isStreaming}
        onFail={handleFail}
      />
    </ErrorBoundary>
  );
}

export function GenerativeUI({ scope, host, source, isStreaming, fallback }: Props) {
  return (
    <CardStream
      key={scope}
      scope={scope}
      host={host}
      source={source}
      isStreaming={isStreaming}
      fallback={fallback}
    />
  );
}

export type { CardHost } from './cardActions';
