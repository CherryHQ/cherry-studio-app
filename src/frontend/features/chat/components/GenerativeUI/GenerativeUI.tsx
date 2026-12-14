import { createParser, Renderer, useGetFieldValue } from '@openuidev/react-lang';
import { type ReactElement, useState } from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import { library } from './library';
import { readProgram } from './program';

type Props = { source: string; fallback: ReactElement };
const parser = createParser(library.toJSONSchema(), library.root);

// Renderer initializes all bindings together after mounting. A direct reference is
// undefined until that snapshot, which would otherwise trip the render error boundary.
function BoundContent({ firstKey }: { firstKey?: string }) {
  const getValue = useGetFieldValue();
  if (firstKey && getValue(undefined, firstKey) === undefined) return null;
  return <Renderer.DefaultContent />;
}

function Program({ source, fallback }: Props) {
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
    return valid ? parsed : null;
  });
  if (!program || failed) return fallback;
  return (
    <Renderer
      response={source}
      library={library}
      publishObservability={false}
      onError={(errors) => {
        if (errors.some((error) => error.severity !== 'warning')) setFailed(true);
      }}
    >
      <BoundContent firstKey={program.fields[0]?.key} />
    </Renderer>
  );
}

export function GenerativeUI(props: Props) {
  return (
    <ErrorBoundary key={props.source} operation="chat.generativeUI" fallback={() => props.fallback}>
      <Program {...props} />
    </ErrorBoundary>
  );
}
