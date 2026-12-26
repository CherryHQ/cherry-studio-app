import type { NshPartBinding } from '@cherrystudio/ui/components';
import { useMemo } from 'react';

import { GenerativeUI } from '../../../GenerativeUI';
import { createNshPresentation } from '../../../GenerativeUI/nsh';
import { useCardHost } from '../../context/ChatMessageBlocks';
import type { NshCardSource } from '../../utils/nshRows';

export function NshCard({
  card,
  id,
  messageId,
  bind,
}: {
  card: NshCardSource;
  id: string;
  messageId: string;
  bind: NshPartBinding;
}) {
  const host = useCardHost(card.sessionId, messageId, card.scope, card.source);
  const components = useMemo(
    () => createNshPresentation({ id, name: card.key, bind }),
    [id, card.key, bind],
  );
  return (
    <GenerativeUI
      components={components}
      scope={card.scope}
      source={card.source}
      host={host}
      fallback={null}
    />
  );
}
