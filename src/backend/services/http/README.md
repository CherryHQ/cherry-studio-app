# External Service HTTP Transport

This directory owns non-streaming HTTP(S) request/response infrastructure for external services.
It supports future cloud account and remote Agent control-plane clients as well as desktop LAN
pairing and configuration import.

## Contract

- Domain code depends on the app-owned `HttpClient`, `HttpRequest`, `HttpResponse`,
  `HttpInterceptor`, and `HttpError` contracts. Axios types and errors are not exported from the
  module boundary.
- `createHttpClient()` binds one immutable route to one backend service or security domain. The
  route owns its base URL, default headers, timeout, error decoder, and interceptor chain.
- All clients use one module-private Axios transport configured with the fetch adapter and
  `expo/fetch`. Every request carries its client route internally, so the global dispatcher runs
  only that route's interceptors. The single global transport is deliberate: the engine (adapter,
  `expo/fetch`, and future transport-wide policy such as telemetry or network gating) is configured
  in exactly one place. Do not split it into per-client Axios instances; add clients by adding
  routes.
- A request cannot supply or replace its base URL. Paths must begin with one `/`, which prevents an
  absolute URL from redirecting credentials to another authority.
- The wire format for queries is owned here, not by the Axios version: values serialize as repeated
  keys (`tag=a&tag=b`) and `null` or `undefined` values are omitted.
- `GET` and `HEAD` requests carry no body; `DELETE` and `OPTIONS` may carry one when required by an
  API, such as GitHub token revocation. Timeouts must be positive milliseconds. These rules
  are enforced at the type level and revalidated after interceptors run.
- Domains that download artifacts can request `responseType: 'text'` or `'arraybuffer'` for binary
  bytes and impose a positive
  `maxResponseBytes` cap. Bounded binary requests reject an oversized declared `Content-Length`
  before reading and count bytes from Expo's native stream when the server omits or misreports
  that header. The shared fetch boundary enforces the cap even when the global `Response` lacks
  stream support.
- Bounded text callers can opt into `truncateResponse: true` to retain a prefix rather than reject
  a large response. The shared fetch boundary reads Expo's actual native body incrementally before
  giving Axios a finite text response, independent of the global `Response`'s stream support.
  It returns `truncated` and explicitly aborts its native task after reading, truncation, or failure;
  cancelling only the stream reader does not reliably stop native I/O on every platform. One
  deadline and the caller's cancellation cover headers and body reading, and completion does not
  abort the caller's signal. The cap bounds retained body bytes, not bytes already buffered by the
  native network stack. Other callers keep the existing reject-on-overflow default. Serialized
  string request bodies are sent unchanged, including their whitespace and invalid JSON.
- `credentials: 'omit'` is passed directly to Expo's fetch options as well as Axios's credential
  setting. This prevents RN's global `Request` capability detection from restoring native cookies.
  Callers that omit this policy keep the existing native credential defaults.
- Requests whose path contains a capability can provide `logPath` with a redacted route. It changes
  only transport logging, suppresses the raw transport message, and never changes the wire path.
- Responses expose app-owned `data`, `status`, and lowercase `headers`. Cancellation, timeout,
  network, HTTP status, unreadable response, and invalid input leave the module as `HttpError`.
  Raw Axios errors, configs, credentials, and unvalidated error bodies do not escape through
  `HttpError`.
- Routes default to `statusPolicy: 'success'`, rejecting non-2xx responses. Protocol bridges may
  explicitly use `statusPolicy: 'all'` to receive every HTTP response through the response
  interceptor chain. They own status/body interpretation; transport failures still produce
  `HttpError`. Provider account OAuth uses this to preserve pending/slow-down responses for Pi;
  those protocol bodies remain internal to the account binding.
- Neither the transport nor its interceptors retry or replay by default. In particular, a `401`
  remains one failed request unless a domain explicitly owns a safe refresh-and-retry policy.
- Secret-bearing exchanges can specify `redirect: 'error'`. The fetch adapter rejects redirects
  instead of forwarding credentials to a new endpoint; Feishu application authorization uses this.

The routing model is:

```text
Cloud domain client ── cloud HttpClient route ─┐
Desktop LAN client ─ desktop HttpClient route ─┼─ shared Axios transport ─ expo/fetch
Other service client ─ other HttpClient route ─┘
```

The shared transport is not a shared credential store. Static and interceptor-added headers are
materialized on each request from its own route. Cloud authentication interceptors therefore do
not run for desktop LAN requests, and desktop device credentials do not become cloud defaults.

Desktop pairing, provider export, and remote Agent discovery use credential-scoped routes through
`desktopConnectionClient`; encrypted Agent WebSocket traffic remains outside HTTP.

Current production consumers include the provider-registry updater's separate GitCode and GitHub
routes, plus `mobileWebSearchTransport` for the shared Web Search protocols. The
`@cherrystudio/web-search` package owns provider request/response schemas and protocol error
decoding; Mobile supplies credentials and the transport. The transport preserves serialized bodies
and encoded paths/queries, returning all HTTP statuses and text bodies for package parsing.
Hosted Exa MCP uses the same route for its finite JSON or buffered event-stream responses.

`createFetchBridge()` adapts SDKs that expect a non-streaming `fetch` to this transport. It accepts
only `GET` and `POST`, serializes `URLSearchParams` bodies, creates one `statusPolicy: 'all'` route
per origin, requests bounded text responses with rejected redirects, and returns every status to
the SDK without replay. Credentials remain on individual requests and never become route defaults.
Each domain supplies its destination validation, its unsupported-method error, its response cap,
an optional timeout, and optionally `credentials: 'omit'` to send its requests without cookies.
Config Service region lookups use it through `resolveConfigServiceRegion`, which accepts only the
resolve URL, caps responses at 32 KiB and omits cookies.

Provider account OAuth uses the bridge through `providerAccountFetch` with HTTPS-only destinations
and a 1 MiB cap; Pi retains account protocol polling and refresh. Remote MCP OAuth metadata,
registration, token exchange, and refresh use it through `mcpOAuthFetch`, which also allows
loopback HTTP, caps responses at 512 KiB, and times out after 30 seconds. The MCP runtime owns
refresh and cancellation. Only the initial challenge probe against the MCP endpoint uses streaming
fetch: it reads the response headers and cancels a potentially open event stream. The Notion
plugin runs the same SDK metadata, registration, and token functions through its own bridge, limited
to `https://mcp.notion.com` with a 64 KiB cap and a 15-second timeout.

## Interceptors

Interceptors use the app-owned contract and are installed when a client is created. The global
dispatcher executes that client's interceptors in declaration order for request, response, and
safe mapped error handling.

```ts
import { createHttpClient, type HttpInterceptor } from '@/backend/services/http';

const cloudAuthInterceptor: HttpInterceptor = {
  async onRequest(request) {
    const token = await getAccessToken();
    return {
      ...request,
      headers: { ...request.headers, Authorization: `Bearer ${token}` },
    };
  },
};

const cloudHttp = createHttpClient({
  baseUrl: CLOUD_API_BASE_URL,
  interceptors: [cloudAuthInterceptor],
});

const desktopLanHttp = createHttpClient({
  baseUrl: selectedDesktopBaseUrl,
  headers: { 'X-Device-Token': selectedDeviceToken },
});
```

Create separate `HttpClient` values for separate authority boundaries even though the Axios
transport underneath is shared. Domain callers never select an interceptor name or transport
route on individual requests; using the correct client selects the route.

## Error boundary

An optional decoder receives only the error response's `status`, lowercase `headers`, and unknown
`data`. After schema validation, it may return a safe message, code, request id, retry hint, and
explicitly desensitized details. If decoding fails, the transport falls back to generic metadata.

```ts
import { z } from 'zod';

import { createHttpClient } from '@/backend/services/http';

const CloudErrorSchema = z.object({
  code: z.string(),
});

const cloudHttp = createHttpClient({
  baseUrl: CLOUD_API_BASE_URL,
});

async function getAccount(signal?: AbortSignal) {
  const response = await cloudHttp.request<unknown>({
    errorDecoder: ({ data, headers }) => {
      const parsed = CloudErrorSchema.parse(data);
      return {
        code: parsed.code,
        message: 'Account request failed.',
        requestId: headers['x-request-id'],
      };
    },
    method: 'GET',
    path: '/account',
    signal,
  });

  return AccountSchema.parse(response.data);
}
```

The decoder must not copy unknown response values, tokens, cookies, or other secrets into the
public error. `HttpError` safely expresses `kind`, `status`, `code`, `requestId`, `retryAfter`,
`message`, and app-owned `details`.

The public error stays stable while the real failure stays diagnosable: the transport logs the
underlying transport code, message, method, URL, and HTTP status through `loggerService` under the
`HttpTransport` context. Headers, bodies, and query values are never logged, and cancellation is
not logged. Clients and requests may supply static `serviceName` and `operation` identifiers;
request tags override client defaults. These tags stay out of HTTP headers and pass through the
existing diagnostic identifier allowlist, so diagnostics can attribute failures without retaining
URLs, queries, headers, tokens, or user text.

## Boundaries

- Local SQLite Data API access remains an in-process interface under `src/backend/data`; it does
  not use this client.
- TanStack Query remains the frontend owner of asynchronous state, caching, invalidation, and query
  retry. This transport does not recreate that layer or add a second retry policy.
- AI model generation, Pi, MCP, and remote Agent SSE, NDJSON, WebSocket, or `ReadableStream`
  data-plane traffic continue to use `expo/fetch` or a specialized streaming client. Ordinary
  non-streaming Web Search provider APIs and provider account OAuth use this transport through
  their domain adapters.
- APK and offline-model transfers use `downloadFile` in `src/backend/services/download`, over Expo
  FileSystem's native streaming downloader for bounded memory, progress, cancellation and integrity.
  Release metadata and checksum text still use this HTTP client.
- Device discovery such as mDNS or UDP, raw TCP, platform local-network permissions, cleartext HTTP
  policy, and certificate trust remain outside this module.

Community Cloud inference uses `CloudRuntime.createModelFetch` as a streaming exception. Its
account-scoped boundary restricts origin/path/model, signs the exact request bytes, strips caller
credentials, rejects redirects, and retains cancellation until the response body ends. Cloud
product entry, refresh, revocation, account and catalog reads use `createHttpClient`.
