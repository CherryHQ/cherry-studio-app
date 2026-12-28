import { MessageQuote } from '@cherrystudio/ui/components';

import { useIsChatQuoteHighlighted } from '../ChatQuoteContext';

export function MessageQuoteHighlight({ messageId }: { messageId: string }) {
  return useIsChatQuoteHighlighted(messageId) ? <MessageQuote.Highlight /> : null;
}
