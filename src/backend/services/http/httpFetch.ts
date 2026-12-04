import { AxiosError, type CreateAxiosDefaults, type InternalAxiosRequestConfig } from 'axios';
import { fetch as expoFetch } from 'expo/fetch';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { raceAbort } from '@/backend/utils/raceAbort';

import { readHttpBytes, readHttpText } from './readHttpBody';

type AxiosFetch = NonNullable<NonNullable<CreateAxiosDefaults['env']>['fetch']>;
const nativeFetch = expoFetch as unknown as AxiosFetch;

export const HTTP_CREDENTIALS = Symbol('httpCredentials');
export const HTTP_RESPONSE_LIMIT = Symbol('httpResponseLimit');

/** Axios deep-merges plain options; an instance preserves this request's result across that merge. */
export class HttpResponseLimit {
  truncated?: boolean;

  constructor(
    readonly mode: 'arraybuffer' | 'truncate-text',
    readonly maxBytes: number,
    readonly timeoutMs: number,
    readonly errorConfig: InternalAxiosRequestConfig,
  ) {}
}

export type HttpFetchOptions = RequestInit & {
  [HTTP_CREDENTIALS]?: RequestCredentials;
  [HTTP_RESPONSE_LIMIT]?: HttpResponseLimit;
};

/** The shared transport's fetch boundary, including native body consumption when it is bounded. */
export const httpFetch: AxiosFetch = async (input, init) => {
  const {
    [HTTP_CREDENTIALS]: credentials,
    [HTTP_RESPONSE_LIMIT]: limit,
    ...rest
  } = (init ?? {}) as HttpFetchOptions;
  const options: RequestInit = credentials === undefined ? rest : { ...rest, credentials };
  if (!limit) return nativeFetch(input, options);

  const controller = new AbortController();
  const parent =
    options.signal ?? (typeof input === 'object' && 'signal' in input ? input.signal : undefined);
  const linked = linkAbortSignals(parent ? [parent, controller.signal] : [controller.signal]);
  const timer = setTimeout(
    () =>
      controller.abort(
        new AxiosError('HTTP request timed out.', AxiosError.ETIMEDOUT, limit.errorConfig),
      ),
    limit.timeoutMs,
  );

  try {
    linked.signal.throwIfAborted();
    const response = await raceAbort(
      nativeFetch(input, { ...options, signal: linked.signal }),
      linked.signal,
    );
    const headers = response.headers;
    let body: BodyInit;
    if (limit.mode === 'arraybuffer') {
      if (Number(headers.get('content-length')) > limit.maxBytes) throw oversizedResponse(limit);
      const bounded = await readHttpBytes(response.body, limit.maxBytes, linked.signal);
      if (bounded.truncated) throw oversizedResponse(limit);
      body = bounded.bytes.buffer;
    } else {
      const bounded = await readHttpText(response.body, limit.maxBytes, linked.signal);
      limit.truncated = bounded.truncated;
      body = bounded.text;
    }
    // Consume Expo's native stream before returning a finite body to Axios. RN's global Response
    // does not reliably expose a stream, so Axios may otherwise enforce its limit after buffering.
    const boundedResponse = new Response([204, 205, 304].includes(response.status) ? null : body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
    if (!headers.has('content-type')) boundedResponse.headers.delete('content-type');
    return boundedResponse;
  } finally {
    clearTimeout(timer);
    // Expo's reader.cancel() can stop JS events without cancelling the native URLSession task.
    // This child signal owns native I/O only, so stopping it does not cancel the caller's result.
    controller.abort();
    linked.dispose();
  }
};

function oversizedResponse(limit: HttpResponseLimit): AxiosError {
  return new AxiosError(
    `maxContentLength size of ${limit.maxBytes} exceeded`,
    AxiosError.ERR_BAD_RESPONSE,
    limit.errorConfig,
  );
}
