import { Button, InteractionCard } from '@cherrystudio/ui/components';
import {
  createParser,
  Renderer,
  useDataSources,
  useIsStreaming,
  useCreateFormValidation,
  FormValidationContext,
  useRendererQuery,
} from '@openuidev/react-lang';
import { type ReactElement, memo, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import { CardLoading } from './CardLoading';
import { type CardHost, CardActions, ContinueAnswer, useCardActions } from './ContinueAnswer';
import { library } from './library';
import { type Field, readProgram } from './program';

type Props = {
  host?: CardHost;
  isStreaming?: boolean;
  scope?: string;
  source: string;
  fallback: ReactElement;
};
const parser = createParser(library.toJSONSchema(), library.root);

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
          <Button variant="tonal" loading={query.isRetrying} onPress={query.retry}>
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

function validatedProgram(source: string, streaming: boolean) {
  const program = readProgram(source, streaming);
  if (!program) return null;
  if (streaming) return program;
  try {
    const { root, meta, queryStatements, mutationStatements } = parser.parse(program.response);
    if (
      !root ||
      meta.incomplete ||
      meta.unresolved.length ||
      meta.errors.length ||
      queryStatements.some(({ toolAST }) => toolAST?.k !== 'Str' || toolAST.v !== 'usage') ||
      mutationStatements.some(({ toolAST }) => toolAST?.k !== 'Str' || toolAST.v !== 'copyText')
    )
      return null;
    return program;
  } catch {
    return null;
  }
}

type Frame = {
  source: string;
  streaming: boolean;
  revision: number;
  program: ReturnType<typeof validatedProgram>;
};

// Keep the renderer and the last safe preview while more declarations arrive.
// A replacement answer must start with a fresh renderer and input state.
function nextFrame(source: string, streaming: boolean, previous?: Frame): Frame {
  const append = previous?.streaming && source.startsWith(previous.source);
  const program = validatedProgram(source, streaming);
  return {
    source,
    streaming,
    revision: previous ? previous.revision + (append ? 0 : 1) : 0,
    program: program ?? (append && streaming ? previous.program : null),
  };
}

const Program = memo(function Program({
  scope,
  host,
  program,
  streaming,
  fallback,
}: {
  scope?: string;
  host?: CardHost;
  program: NonNullable<Frame['program']>;
  streaming: boolean;
  fallback: ReactElement;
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
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  return (
    <FormValidationContext value={form}>
      <CardActions value={actions.value}>
        <Renderer
          response={program.response}
          onAction={actions.onAction}
          toolProvider={tools}
          isStreaming={streaming}
          library={library}
          publishObservability={false}
          onError={(errors) => {
            if (
              !streaming &&
              errors.some(
                (error) =>
                  error.severity !== 'warning' &&
                  error.source !== 'query' &&
                  error.source !== 'mutation',
              )
            )
              setFailed(true);
          }}
        >
          <BoundContent
            title={program.title}
            fields={program.fields}
            canSubmit={!!scope && !!program.fields.length && !program.hasContinuation}
          />
        </Renderer>
      </CardActions>
    </FormValidationContext>
  );
});

function CardStream({ host, scope, source, isStreaming = false, fallback }: Props) {
  // One assignment per line. A chunk can cut through a number or an expression.
  const complete = isStreaming ? source.slice(0, source.lastIndexOf('\n') + 1) : source;
  const [frame, setFrame] = useState(() => nextFrame(complete, isStreaming));
  if (frame.source !== complete || frame.streaming !== isStreaming) {
    setFrame(nextFrame(complete, isStreaming, frame));
    return null;
  }
  const unavailable = isStreaming ? loading : fallback;
  if (!frame.program) return unavailable;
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
        fallback={unavailable}
      />
    </ErrorBoundary>
  );
}

export function GenerativeUI(props: Props) {
  return <CardStream key={props.scope} {...props} />;
}
