import { ContentStack } from '@cherrystudio/ui/layout';
import { createParser, Renderer, useGetFieldValue } from '@openuidev/react-lang';
import { type ReactElement, use, useCallback, useState } from 'react';

import { ErrorBoundary } from '@/frontend/components/ErrorBoundary';

import { ChatDraftAvailableContext } from '../../context/ChatDraftContext';
import { AddToDraft } from './AddToDraft';
import { InputValidityContext } from './controls';
import { inputState } from './inputState';
import { library } from './library';
import { readProgram } from './program';

type Props = { scope?: string; source: string; fallback: ReactElement };
const parser = createParser(library.toJSONSchema(), library.root);

// Renderer initializes all bindings together after mounting. A direct reference is
// undefined until that snapshot, which would otherwise trip the render error boundary.
function BoundContent({ firstKey }: { firstKey?: string }) {
  const getValue = useGetFieldValue();
  if (firstKey && getValue(undefined, firstKey) === undefined) return null;
  return <Renderer.DefaultContent />;
}

function Program({ scope, source, fallback }: Props) {
  const canDraft = use(ChatDraftAvailableContext);
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const reportValidity = useCallback((label: string, valid: boolean) => {
    setInvalidFields((fields) => {
      if (fields.includes(label) === !valid) return fields;
      return valid ? fields.filter((item) => item !== label) : [...fields, label];
    });
  }, []);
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
      <InputValidityContext value={reportValidity}>
        <Renderer
          response={source}
          initialState={program.inputs?.initialState}
          onStateUpdate={program.inputs?.save}
          library={library}
          publishObservability={false}
          onError={(errors) => {
            if (errors.some((error) => error.severity !== 'warning')) setFailed(true);
          }}
        >
          <BoundContent firstKey={program.fields[0]?.key} />
        </Renderer>
      </InputValidityContext>
      {canDraft && program.inputs ? (
        <AddToDraft
          invalid={invalidFields.length > 0}
          title={program.title}
          inputs={program.inputs}
        />
      ) : null}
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
