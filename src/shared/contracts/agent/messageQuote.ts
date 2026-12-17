export {
  hasQuotePair,
  MessageQuoteSchema,
  QuoteAuthorSchema,
  quoteFields,
  type MessageQuote,
  type QuoteAuthor,
  type QuoteFields,
} from '@/shared/data/types/message';

/** Also used by display recovery: invalidate every ambiguous carrier, never choose a winner. */
export function invalidQuoteCarriers(parts: readonly unknown[], role = 'user'): number[] {
  const carriers: number[] = [];
  let firstText = -1;
  let hasAttachment = false;
  parts.forEach((part, index) => {
    if (!part || typeof part !== 'object') return;
    if ('type' in part && part.type === 'text' && firstText < 0) firstText = index;
    if ('type' in part && part.type === 'file') hasAttachment = true;
    if ('quotes' in part || 'quoteAuthor' in part) carriers.push(index);
  });
  return carriers.filter((index) => {
    const part = parts[index] as { type?: string; text?: string };
    return (
      role !== 'user' ||
      carriers.length !== 1 ||
      index !== firstText ||
      part.type !== 'text' ||
      (!part.text?.trim() && !hasAttachment)
    );
  });
}
