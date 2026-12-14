import { ContentStack } from '@cherrystudio/ui/layout';
import { createParser, Renderer } from '@openuidev/react-lang';
import { type ReactElement, useState } from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import { AddToDraft } from './AddToDraft';
import { inputState } from './inputState';
import { library } from './library';
import { readProgram } from './program';

type Props = { scope?: string; source: string; fallback: ReactElement };
const parser = createParser(library.toJSONSchema(), library.root);

function Program({ scope, source, fallback }: Props) {
  const [failed, setFailed] = useState(false);
  const [program] = useState(() => {
    const parsed = readProgram(source);
    if (!parsed) return null;
    const { root, meta, queryStatements, mutationStatements } = parser.parse(source);
    const valid =
      root &&
      !meta.incomplete &&
      !meta.unresolved.length &&
      !meta.errors.length &&
      !queryStatements.length &&
      !mutationStatements.length;
    if (!valid) return null;
    return {
      ...parsed,
      inputs: scope && parsed.fields.length ? inputState(scope, source, parsed.fields) : undefined,
    };
  });
  if (!program || failed) return fallback;
  return (
    <ContentStack gap="compact">
      <Renderer
        response={source}
        initialState={program.inputs?.initialState}
        onStateUpdate={program.inputs?.save}
        library={library}
        publishObservability={false}
        onError={(errors) => {
          if (errors.some((error) => error.severity !== 'warning')) setFailed(true);
        }}
      />
      {program.inputs ? <AddToDraft title={program.title} inputs={program.inputs} /> : null}
    </ContentStack>
  );
}

export function GenerativeUI(props: Props) {
  return (
    <ErrorBoundary
      key={JSON.stringify([props.scope, props.source])}
      operation="chat.generativeUI"
      fallback={() => props.fallback}
    >
      <Program {...props} />
    </ErrorBoundary>
  );
}
