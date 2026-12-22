import { isHttpUrl } from '@cherrystudio/universal/utils/url';
import * as z from 'zod';

const searchQueryDescription =
  'Self-contained web search query. MUST NOT use pronouns ("it", "their") or context-dependent ' +
  'references; expand the topic from earlier messages when the user asks a follow-up. ' +
  'Examples: ✓ "Anthropic Claude 4.5 release date", ✗ "when did it ship".';

const queriesDescription = 'Use instead of query for up to five independent searches in parallel.';

const searchQuery = z
  .string()
  .trim()
  .min(2, 'Query must be at least 2 characters')
  .max(200, 'Query should be concise — break long questions into multiple searches')
  .describe(searchQueryDescription);

export const webSearchInputSchema = z
  .object({
    query: searchQuery.optional(),
    queries: z.array(searchQuery).min(1).max(5).optional().describe(queriesDescription),
  })
  .refine(
    ({ query, queries }) => (query === undefined) !== (queries === undefined),
    'Provide either query or queries.',
  );

/**
 * Model-facing JSON Schema contract for `web_search`. Omits `minLength` / `minItems`
 * so empty sibling fields (e.g. `{ query: "", queries: [...] }` or `{ query: "...", queries: [] }`)
 * pass Pi's pre-execution AJV check and are normalized + strictly validated in `parseWebSearchInput`.
 */
export const webSearchToolInputSchema = z.object({
  query: z.string().max(200).optional().describe(searchQueryDescription),
  queries: z.array(z.string().max(200)).max(5).optional().describe(queriesDescription),
});

/**
 * Normalizes model-serialized web_search arguments (e.g. empty/null sibling fields
 * or both `query` and `queries` supplied together) before enforcing `webSearchInputSchema`.
 */
export function parseWebSearchInput(input: unknown) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return webSearchInputSchema.safeParse(input);
  }

  const record = input as Record<string, unknown>;
  const hasQueryProp = Object.hasOwn(record, 'query');
  const hasQueriesProp = Object.hasOwn(record, 'queries');
  if (!hasQueryProp && !hasQueriesProp) {
    return webSearchInputSchema.safeParse(input);
  }

  const rawQuery = record.query;
  const rawQueries = record.queries;
  const queryEmpty =
    rawQuery === undefined ||
    rawQuery === null ||
    (typeof rawQuery === 'string' && rawQuery.trim() === '');
  const queriesEmpty =
    rawQueries === undefined ||
    rawQueries === null ||
    (Array.isArray(rawQueries) && rawQueries.length === 0);

  const normalized: Record<string, unknown> = { ...record };

  if (!queryEmpty && !queriesEmpty && typeof rawQuery === 'string' && Array.isArray(rawQueries)) {
    const merged: unknown[] = [rawQuery, ...rawQueries];
    const seen = new Set<string>();
    const deduped: unknown[] = [];
    for (const item of merged) {
      if (typeof item === 'string') {
        const key = item.trim().replace(/\s+/gu, ' ');
        if (seen.has(key)) continue;
        seen.add(key);
      }
      deduped.push(item);
    }
    delete normalized.query;
    normalized.queries = deduped;
  } else {
    if (queryEmpty && !queriesEmpty) {
      delete normalized.query;
    } else if (queriesEmpty && !queryEmpty) {
      delete normalized.queries;
    }
  }

  return webSearchInputSchema.safeParse(normalized);
}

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
