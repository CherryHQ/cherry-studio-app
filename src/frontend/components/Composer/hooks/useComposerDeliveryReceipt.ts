import { useEffect } from 'react';

/** Retires a send's placeholder after its entire batch has reached the committed transcript. */
export function useComposerDeliveryReceipt(
  pending: { messages: readonly { id: string }[] } | undefined,
  visible: readonly { key: string }[],
  onDelivered: (firstMessageId: string) => void,
) {
  useEffect(() => {
    const first = pending?.messages[0];
    if (
      first &&
      pending?.messages.every((message) => visible.some(({ key }) => key === message.id))
    ) {
      onDelivered(first.id);
    }
  }, [onDelivered, pending, visible]);
}
