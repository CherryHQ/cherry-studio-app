import { AnalyticsClient } from '@cherrystudio/analytics-client';
import { fetch as expoFetch } from 'expo/fetch';

import { ANALYTICS_ORIGIN, createAnalyticsFetch } from '../analyticsFetch';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const nativeFetch = jest.mocked(expoFetch);
let client: AnalyticsClient;

function response(status: number) {
  return new Response(null, { status }) as unknown as Awaited<ReturnType<typeof expoFetch>>;
}

beforeEach(() => {
  nativeFetch.mockReset();
  client = new AnalyticsClient({
    clientId: '11111111-2222-4333-8444-555555555555',
    channel: 'cherry-studio-ios',
    fetch: createAnalyticsFetch(),
    autoBatch: false,
    retry: { initialDelay: 0 },
  });
});

afterEach(async () => {
  await client.destroy({ flush: false });
});

it('retries an ordinary Expo network Error through the SDK and accepts the original usage', async () => {
  nativeFetch
    .mockRejectedValueOnce(
      new Error('fetch failed: The Internet connection appears to be offline.'),
    )
    .mockResolvedValueOnce(response(204));
  await expect(
    client.sendImmediate('token_usage', {
      provider: 'openai',
      model: 'gpt-4',
      input_tokens: 3,
      output_tokens: 2,
      source: 'agent',
    }),
  ).resolves.toEqual({ success: true, count: 1 });
  expect(nativeFetch).toHaveBeenCalledTimes(2);
  expect(nativeFetch.mock.calls[1]?.[1]?.credentials).toBe('omit');
});

it('honors the existing three-retry budget on persistent mobile network errors', async () => {
  nativeFetch.mockRejectedValue(new Error('fetch failed: The network connection was lost.'));
  await expect(client.trackAppUpdate()).rejects.toThrow('Analytics fetch failed');
  expect(nativeFetch).toHaveBeenCalledTimes(4);
});

it('does not retry a rejected payload or forward anonymous events to another host', async () => {
  nativeFetch.mockResolvedValue(response(400));
  await expect(client.sendImmediate('activated', {})).rejects.toMatchObject({ status: 400 });
  await expect(createAnalyticsFetch()(`${ANALYTICS_ORIGIN}.invalid/api/events`)).rejects.toThrow(
    'Unexpected analytics endpoint',
  );
  expect(nativeFetch).toHaveBeenCalledTimes(1);
});
