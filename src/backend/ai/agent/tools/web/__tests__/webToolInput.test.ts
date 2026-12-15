import { isHttpUrl } from '@cherrystudio/universal/utils/url';
import * as z from 'zod';

import { WEB_SEARCH_TOOL_NAME } from '@/shared/data/types/builtInToolNames';

import { webFetchInputSchema } from '../webToolInput';

describe('web tool inputs', () => {
  it('references the public web search tool name from fetch input metadata', () => {
    const description = webFetchInputSchema.shape.urls.description;

    expect(description).toContain(WEB_SEARCH_TOOL_NAME);
    expect(description).not.toContain('web__search');
  });

  it('keeps `format` out of the web_fetch schema so strict providers accept it', () => {
    // WebFetchTool runs with `strict: true`. Zod's `.url()` emits `format: "uri"`, which strict
    // OpenAI-compatible providers reject with a 400 that kills the whole request, not just this
    // tool ("Invalid schema for function 'web_fetch': ... 'uri' is not a valid format").
    // The http(s) contract is carried by a refinement, which `toJSONSchema` cannot express.
    // Whole-document rather than a `properties.urls.items.format` chain: an optional chain that
    // stops matching after a shape change would pass while `format` reappeared elsewhere.
    expect(JSON.stringify(z.toJSONSchema(webFetchInputSchema))).not.toContain('"format"');
    expect(webFetchInputSchema.safeParse({ urls: ['https://example.com'] }).success).toBe(true);
  });

  // Dropping `format` must not drop validation: the same schema is what the AI SDK checks a model
  // tool call against. Without this, `example.com` reaches `normalizeWebSearchUrls`, throws, and
  // `classifyWebLookupError` reports it as a *retryable network* error — so the model retries the
  // same bad input instead of being handed a repairable input error.
  it.each([
    ['a bare host', 'example.com'],
    ['a scheme-relative URL', '//example.com'],
    ['a non-http scheme', 'file:///etc/passwd'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['prose', 'not a url'],
  ])('rejects %s in web_fetch input so the error stays an input error', (_label, url) => {
    expect(webFetchInputSchema.safeParse({ urls: [url] }).success).toBe(false);
  });

  it('still accepts the http(s) forms the model legitimately sends', () => {
    const urls = [
      'http://example.com',
      'https://example.com/a?b=1#c',
      '  https://example.com/pad  ',
    ];

    expect(webFetchInputSchema.safeParse({ urls }).success).toBe(true);
  });

  it('validates web_fetch urls with the same predicate the web search service enforces', () => {
    // The regression this guards against is the schema and the service disagreeing: whatever the
    // schema lets through must also survive `normalizeWebSearchUrls`, or the input error resurfaces
    // downstream as a fetch failure.
    for (const url of ['example.com', 'file:///etc/passwd', 'https://example.com']) {
      expect(webFetchInputSchema.safeParse({ urls: [url] }).success).toBe(isHttpUrl(url));
    }
  });
});
