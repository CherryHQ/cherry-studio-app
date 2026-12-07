import { QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createMobileQueryClient } from '@/frontend/data';
import { DataApiProvider } from '@/frontend/data/DataApiProvider';
import type { ApiClient } from '@/shared/data/api/types';

import { useSkillInstructionsApi, useSkillsApi } from '../useSkills';

it('reuses the skill list and instructions when reopened within the default stale time', async () => {
  jest.useFakeTimers();
  const get = jest.fn(async (path: string) =>
    path === '/skills' ? { items: [], nextCursor: null } : { instructions: 'read me' },
  );
  const dataApi = { get } as unknown as ApiClient;
  const client = createMobileQueryClient();
  let renderer: ReactTestRenderer | undefined;

  function Probe() {
    useSkillsApi();
    useSkillInstructionsApi('skill-1', true);
    return null;
  }

  const tree = (open: boolean) => (
    <QueryClientProvider client={client}>
      <DataApiProvider dataApi={dataApi}>{open && <Probe />}</DataApiProvider>
    </QueryClientProvider>
  );

  try {
    await act(async () => {
      renderer = create(tree(true));
    });
    expect(get.mock.calls).toEqual([
      ['/skills', expect.anything()],
      ['/skills/skill-1/instructions', expect.anything()],
    ]);

    await act(async () => renderer?.update(tree(false)));
    jest.advanceTimersByTime(29_999);
    await act(async () => renderer?.update(tree(true)));
    expect(get).toHaveBeenCalledTimes(2);

    await act(async () => renderer?.update(tree(false)));
    jest.advanceTimersByTime(1);
    await act(async () => renderer?.update(tree(true)));
    expect(get).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => renderer?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});
