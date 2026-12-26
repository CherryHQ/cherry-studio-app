import { createHttpClient } from '@/backend/services/http';

import { selectRegistry } from '..';

jest.mock('@/backend/services/http', () => ({ createHttpClient: jest.fn() }));

const request = jest.fn();
const client = jest.mocked(createHttpClient);
const signal = new AbortController().signal;

beforeEach(() => {
  jest.resetAllMocks();
  client.mockReturnValue({ request });
  request.mockResolvedValue({ status: 200 });
});

test.each([
  ['npm', 'CN', 'https://registry.npmmirror.com/', '/npm'],
  ['npm', 'GLOBAL', 'https://registry.npmjs.org/', '/npm'],
  ['pip', 'GLOBAL', 'https://pypi.org/simple/', '/pip/'],
  ['pip', null, 'https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple/', '/pip/'],
] as const)('probes only the public %s canary in %s', async (manager, region, baseUrl, path) => {
  await expect(selectRegistry(manager, async () => region, signal)).resolves.toBe(baseUrl);
  expect(client).toHaveBeenCalledWith(expect.objectContaining({ baseUrl }));
  expect(request.mock.calls).toEqual([
    [{ method: 'HEAD', credentials: 'omit', redirect: 'error', path, signal }],
  ]);
});

test('uses the other built-in source when the preferred one is down', async () => {
  request.mockRejectedValueOnce(new Error('timeout'));
  await expect(selectRegistry('pip', async () => 'CN', signal)).resolves.toBe(
    'https://pypi.org/simple/',
  );
  expect(request).toHaveBeenCalledTimes(2);
});

test('unavailable and redirected endpoints fail before installation', async () => {
  request.mockResolvedValueOnce({ status: 302 }).mockRejectedValueOnce(new Error('offline'));
  await expect(selectRegistry('npm', async () => 'GLOBAL', signal)).rejects.toMatchObject({
    code: 'download',
  });
  expect(request).toHaveBeenCalledTimes(2);
});

test('cancellation during the probe cannot choose another source', async () => {
  const controller = new AbortController();
  request.mockImplementationOnce(async () => {
    controller.abort(new Error('cancelled'));
    return { status: 200 };
  });
  await expect(selectRegistry('npm', async () => null, controller.signal)).rejects.toThrow(
    'cancelled',
  );
  expect(client).toHaveBeenCalledTimes(1);
});
