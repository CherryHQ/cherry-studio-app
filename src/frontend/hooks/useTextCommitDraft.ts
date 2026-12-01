import { useCallback, useEffect, useRef, useState } from 'react';

import { useCommittedCallback } from './useCommittedCallback';

/**
 * Text that saves at the end of editing, including when the field unmounts.
 * A local draft waits for its owner's confirmation. A controlled field adopts
 * replacements from its owner and submits each edit once.
 */
export function useTextCommitDraft(
  source: string,
  save: (text: string) => void,
  mode: 'controlled' | 'local' = 'controlled',
) {
  const [state, setState] = useState(() => ({ source, draft: source }));
  const draft = useRef(source);
  const confirmed = useRef(source);
  if (state.source !== source) {
    setState({ source, draft: mode === 'controlled' ? source : state.draft });
  }
  useEffect(() => {
    confirmed.current = source;
    if (mode === 'controlled') draft.current = source;
  }, [mode, source]);

  const change = useCallback((text: string) => {
    draft.current = text;
    setState((previous) => ({ ...previous, draft: text }));
  }, []);

  const commit = useCommittedCallback((text: string = draft.current) => {
    draft.current = text;
    if (text === confirmed.current) return;
    save(text);
    if (mode === 'controlled') confirmed.current = text;
  });

  useEffect(() => () => commit(), [commit]);
  return { value: state.draft, change, commit };
}
