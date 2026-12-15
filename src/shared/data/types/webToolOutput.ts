import * as z from 'zod';

/** Both web tools return these sources for the chat citation reader. */
const webSearchOutputItemSchema = z.object({
  // Citation id the model echoes back as `[cite:id]`. New results use a per-call
  // random-prefixed string ("3f2a1b9c-2") so ids stay unique across multiple lookup
  // calls in one message; number is kept so older persisted results still parse.
  id: z.union([z.string(), z.number().int().positive()]),
  title: z.string(),
  url: z.string(),
  content: z.string(),
  // Optional so existing stored tool results remain valid.
  truncated: z.boolean().optional(),
});

export const webSearchOutputSchema = z.array(webSearchOutputItemSchema);
export type WebSearchOutput = z.infer<typeof webSearchOutputSchema>;
