import { isHttpUrl } from '@shared/utils/url';
import * as z from 'zod';

/**
 * Wire contracts for builtin agent tools.
 *
 * Single source of truth for input/output shapes the model sees and the
 * renderer renders, so a shape change in one place is a compile error in the
 * other.
 */

// ── web_search ───────────────────────────────────────────────────

export const WEB_SEARCH_TOOL_NAME = 'web_search';
export const WEB_FETCH_TOOL_NAME = 'web_fetch';

const searchQuery = z
  .string()
  .trim()
  .min(2, 'Query must be at least 2 characters')
  .max(200, 'Query should be concise — break long questions into multiple searches')
  .describe(
    'Self-contained web search query. MUST NOT use pronouns ("it", "their") or context-dependent ' +
      'references; expand the topic from earlier messages when the user asks a follow-up. ' +
      'Examples: ✓ "Anthropic Claude 4.5 release date", ✗ "when did it ship".',
  );

export const webSearchInputSchema = z
  .object({
    query: searchQuery.optional(),
    queries: z
      .array(searchQuery)
      .min(1)
      .max(5)
      .optional()
      .describe('Use instead of query for up to five independent searches in parallel.'),
  })
  .refine(
    ({ query, queries }) => (query === undefined) !== (queries === undefined),
    'Provide either query or queries.',
  );

export const webSearchOutputItemSchema = z.object({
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

export const webFetchInputSchema = z.object({
  // `.refine()` rather than `.url()`: WebFetchTool runs with `strict: true`, and `.url()` emits
  // `format: "uri"`, which strict OpenAI-compatible providers reject outright — the whole request
  // 400s ("Invalid schema for function 'web_fetch': ... 'uri' is not a valid format"), taking every
  // other tool in the turn down with it. A refinement is invisible to `toJSONSchema` (no `format`
  // keyword) yet still runs locally, so the model's tool call is validated before `execute` and a
  // malformed URL surfaces as a repairable input error instead of a bogus network failure.
  //
  // `isHttpUrl` is literally the predicate `normalizeWebSearchUrls` enforces service-side, so the
  // schema and the service agree by construction instead of via two copies of one rule that drift.
  //
  // It is only a syntax gate, though. Of the two providers serving `web_fetch`, `fetch` retrieves
  // the target in this process and so runs it through `remoteUrlSafety`, which additionally rejects
  // credentials and loopback/private hosts that `isHttpUrl` accepts; `jina` hands the target to
  // r.jina.ai and never retrieves it here. Passing this schema therefore does not imply a URL is
  // safe or fetchable.
  urls: z
    .array(z.string().trim().min(1).refine(isHttpUrl, 'must be an absolute http(s) URL'))
    .min(1)
    .max(20, 'Fetch at most 20 URLs per call')
    .describe(
      'Absolute http(s) web page URLs to fetch and summarize. Use web_search first when you do not know the URL.',
    ),
});

export const webFetchOutputSchema = webSearchOutputSchema;

export type WebSearchInput = z.infer<typeof webSearchInputSchema>;
export type WebSearchOutputItem = z.infer<typeof webSearchOutputItemSchema>;
export type WebSearchOutput = z.infer<typeof webSearchOutputSchema>;
export type WebFetchInput = z.infer<typeof webFetchInputSchema>;
export type WebFetchOutput = z.infer<typeof webFetchOutputSchema>;

// ── generate_image ───────────────────────────────────────────────

export type { GenerateImageOutput, GenerateImageOutputItem } from './generateImageTool';
export {
  GENERATE_IMAGE_TOOL_NAME,
  generateImageOutputItemSchema,
  generateImageOutputSchema,
} from './generateImageTool';
