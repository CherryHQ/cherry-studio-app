import { createParser, Renderer } from '@openuidev/react-lang';
import { type ReactElement, useState } from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import { library } from './library';
import { readProgram } from './program';

type Props = { source: string; fallback: ReactElement };
const parser = createParser(library.toJSONSchema(), library.root);

function Program({ source, fallback }: Props) {
  const [failed, setFailed] = useState(false);
  const [valid] = useState(() => {
    if (!readProgram(source)) return false;
    const { root, meta, queryStatements, mutationStatements } = parser.parse(source);
    return (
      root &&
      !meta.incomplete &&
      !meta.unresolved.length &&
      !meta.errors.length &&
      !queryStatements.length &&
      !mutationStatements.length
    );
  });
  if (!valid || failed) return fallback;
  return (
    <Renderer
      response={source}
      library={library}
      publishObservability={false}
      onError={(errors) => {
        if (errors.some((error) => error.severity !== 'warning')) setFailed(true);
      }}
    />
  );
}

export function GenerativeUI(props: Props) {
  return (
    <ErrorBoundary key={props.source} operation="chat.generativeUI" fallback={() => props.fallback}>
      <Program {...props} />
    </ErrorBoundary>
  );
}
