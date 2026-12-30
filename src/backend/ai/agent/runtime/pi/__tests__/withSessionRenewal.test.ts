import { withSessionRenewal } from '../withSessionRenewal';

const url = 'https://gateway.home.test/v1/chat/completions';
const init = {
  method: 'POST',
  body: '{}',
  headers: { Authorization: 'Bearer old', 'X-Custom': 'a' },
};
const respond = (status: number) => new Response(null, { status });

it('retries a rejected request once with the renewed token and the same body', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(respond(401)).mockResolvedValueOnce(respond(401));
  const renew = jest.fn(async () => 'new');

  const response = await withSessionRenewal(fetch, 'old', renew)(url, init);

  expect(response.status).toBe(401);
  expect(renew).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  const [retryUrl, retry] = fetch.mock.calls[1];
  expect(retryUrl).toBe(url);
  expect(retry).toMatchObject({ method: 'POST', body: '{}' });
  expect(Object.fromEntries(new Headers(retry.headers))).toEqual({
    authorization: 'Bearer new',
    'x-custom': 'a',
  });
});

it.each([
  ['the token could not be renewed', async () => 'old'],
  ['the renewal fails', async () => Promise.reject(new Error('offline'))],
])('returns the first answer when %s', async (_case, renew) => {
  const rejected = respond(401);
  const fetch = jest.fn().mockResolvedValue(rejected);
  await expect(withSessionRenewal(fetch, 'old', renew)(url, init)).resolves.toBe(rejected);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('leaves every other answer alone', async () => {
  const renew = jest.fn();
  const fetch = jest.fn().mockResolvedValue(respond(403));
  await withSessionRenewal(fetch, 'old', renew)(url, init);
  expect(renew).not.toHaveBeenCalled();
});
