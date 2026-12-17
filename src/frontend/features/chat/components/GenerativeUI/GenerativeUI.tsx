import { Button, InteractionCard } from '@cherrystudio/ui/components';
import { mergeStatements } from '@openuidev/lang-core';
import {
  createParser,
  Renderer,
  useDataSources,
  useIsStreaming,
  useCreateFormValidation,
  FormValidationContext,
  useRendererQuery,
} from '@openuidev/react-lang';
import {
  type ComponentProps,
  type ReactElement,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import { CardLoading } from './CardLoading';
import { type CardHost, CardActions, ContinueAnswer, useCardActions } from './ContinueAnswer';
import { inputState, savedCard } from './inputState';
import { library } from './library';
import { type Field, MAX_PROGRAM_SOURCE_LENGTH, programStatements, readProgram } from './program';

type Props = {
  host?: CardHost;
  isStreaming?: boolean;
  scope?: string;
  source: string;
  fallback: ReactElement;
};
const parser = createParser(library.toJSONSchema(), library.root);

type ValidatedStatic = {
  program: NonNullable<ReturnType<typeof readProgram>>;
  stateDeclarations: ReturnType<typeof parser.parse>['stateDeclarations'];
};

const MAX_VALIDATED_CACHE = 64;
const validatedCache = new Map<string, ValidatedStatic | null>();

function readValidatedStatic(
  source: string,
  preParsed?: ReturnType<typeof readProgram>,
): ValidatedStatic | null {
  if (source.length > MAX_PROGRAM_SOURCE_LENGTH) return null;
  if (validatedCache.has(source)) {
    const cached = validatedCache.get(source) ?? null;
    validatedCache.delete(source);
    validatedCache.set(source, cached);
    return cached;
  }
  let validated: ValidatedStatic | null = null;
  const program = preParsed === undefined ? readProgram(source, false) : preParsed;
  if (program) {
    try {
      const { root, meta, queryStatements, mutationStatements, stateDeclarations } = parser.parse(
        program.response,
      );
      if (
        root &&
        !meta.incomplete &&
        !meta.unresolved.length &&
        !meta.errors.length &&
        !queryStatements.some(({ toolAST }) => toolAST?.k !== 'Str' || toolAST.v !== 'usage') &&
        !mutationStatements.some(({ toolAST }) => toolAST?.k !== 'Str' || toolAST.v !== 'copyText')
      ) {
        validated = { program, stateDeclarations };
      }
    } catch {
      validated = null;
    }
  }
  if (validatedCache.size >= MAX_VALIDATED_CACHE) {
    const oldest = validatedCache.keys().next().value;
    if (oldest !== undefined) validatedCache.delete(oldest);
  }
  validatedCache.set(source, validated);
  return validated;
}

const loading = <CardLoading />;

// The last chunk may also introduce a new binding. Keep earlier content
// mounted while OpenUI initializes its value, even after the fence closes.
function BoundContent({
  fields,
  title,
  canSubmit,
}: {
  fields: Field[];
  title: string;
  canSubmit: boolean;
}) {
  const { t } = useTranslation();
  const query = useRendererQuery();
  const streaming = useIsStreaming();
  const sources = useDataSources();
  const busy = streaming || fields.some(({ key }) => sources?.state[key] === undefined);
  return (
    <InteractionCard.Inline
      busy={busy}
      title={title}
      footer={
        query.errors.length ? (
          <Button variant="secondary" loading={query.isRetrying} onPress={query.retry}>
            {t('common.retry')}
          </Button>
        ) : canSubmit && !busy ? (
          <ContinueAnswer title={title} />
        ) : null
      }
    >
      <Renderer.DefaultContent />
    </InteractionCard.Inline>
  );
}

function validatedProgram(
  source: string,
  streaming: boolean,
  scope?: string,
  revision?: Parameters<typeof inputState>[4],
  program?: ReturnType<typeof readProgram>,
) {
  if (streaming) {
    const parsed = program === undefined ? readProgram(source, true) : program;
    return parsed ? { ...parsed, inputs: undefined } : null;
  }
  const validated = readValidatedStatic(source, program);
  if (!validated) return null;
  const { program: parsed, stateDeclarations } = validated;
  const inputs =
    scope && (revision || Object.keys(stateDeclarations).length)
      ? inputState(scope, source, parsed.fields, undefined, revision, stateDeclarations)
      : undefined;
  return { ...parsed, inputs };
}

// Merge only finished edits. A complete standalone answer always owns fresh state.
// Cache the merged SDK message under this answer so it can outlive its source page.
function applyEdit(
  source: string,
  scope?: string,
  host?: CardHost,
): { program: ReturnType<typeof validatedProgram>; waitingForBase: boolean } {
  if (!scope || !host) return { program: null, waitingForBase: false };
  try {
    const changes = programStatements(source);
    const stored = savedCard({ scope, source });
    if (stored.saved && stored.content.trim() !== source.trim()) {
      return {
        program: validatedProgram(stored.content, false, scope, { patch: source, inherited: {} }),
        waitingForBase: false,
      };
    }
    if (!host.previous) return { program: null, waitingForBase: false };
    const previous = host.previous();
    if (!previous) return { program: null, waitingForBase: true };
    const base = savedCard(previous);
    const original = readProgram(base.content);
    if (!original) return { program: null, waitingForBase: false };
    if (!changes.some((change) => original.ids.has(change.id))) {
      return { program: null, waitingForBase: false };
    }
    const merged = mergeStatements(base.content, source);
    const next = readProgram(merged);
    if (!next) return { program: null, waitingForBase: false };
    const inherited: Record<string, unknown> = {};
    for (const { key, label, options } of next.fields) {
      if (changes.some((change) => change.id === key)) continue;
      const prior = original.fields.find((f) => f.key === key);
      if (prior?.label === label && JSON.stringify(prior.options) === JSON.stringify(options))
        inherited[key] = base.state[key];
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
  const edit = !standalone && !streaming ? applyEdit(source, scope, host) : null;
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
  const actions = useCardActions(program.fields, host, !!scope && !streaming);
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
  const { inputs } = program;
  return (
    <FormValidationContext value={form}>
      <CardActions value={actions.value}>
        <Renderer
          response={program.response}
          onAction={actions.onAction}
          toolProvider={tools}
          isStreaming={streaming}
          initialState={inputs?.initialState}
          onStateUpdate={inputs?.save}
          onParseResult={inputs?.persistRevision}
          library={library}
          publishObservability={false}
          onError={handleError}
        >
          <BoundContent
            title={program.title}
            fields={program.fields}
            canSubmit={!!inputs && !!program.fields.length && !program.hasContinuation}
          />
        </Renderer>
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

export function GenerativeUI(props: Props) {
  return <CardStream key={props.scope} {...props} />;
}
