import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendProvider } from '@/frontend/data';
import type { Backend } from '@/shared/contracts';

import { useProviderAvatar, useProviderAvatarActions } from '../useProviderAvatar';

it('re-resolves only the changed provider and stops notifying a provider after unmount', async () => {
  const providerA = 'avatar-invalidation-a';
  const providerB = 'avatar-invalidation-b';
  const avatars = new Map([
    [providerA, 'file:///a.png'],
    [providerB, 'file:///b.png'],
  ]);
  const resolveAvatar = jest.fn((id: string) => avatars.get(id));
  const persistAvatar = jest.fn(async (id: string, sourceUri: string) => {
    avatars.set(id, sourceUri);
    return sourceUri;
  });
  const removeAvatar = jest.fn((id: string) => avatars.delete(id));
  const backend = {
    providers: { persistAvatar, removeAvatar, resolveAvatar },
  } as unknown as Backend;
  const renderA = jest.fn();
  const renderB = jest.fn();
  let actions!: ReturnType<typeof useProviderAvatarActions>;
  let renderer: ReactTestRenderer | undefined;

  function Actions() {
    actions = useProviderAvatarActions();
    return null;
  }

  function AvatarA() {
    renderA(useProviderAvatar(providerA));
    return null;
  }

  function AvatarB() {
    renderB(useProviderAvatar(providerB));
    return null;
  }

  function tree(includeA: boolean) {
    return (
      <BackendProvider backend={backend}>
        <Actions />
        {includeA && <AvatarA />}
        <AvatarB />
      </BackendProvider>
    );
  }

  try {
    await act(async () => {
      renderer = create(tree(true));
    });
    expect(renderA).toHaveBeenLastCalledWith('file:///a.png');
    expect(renderB).toHaveBeenLastCalledWith('file:///b.png');
    expect(resolveAvatar.mock.calls).toEqual([[providerA], [providerB]]);
    const rendersOfB = renderB.mock.calls.length;

    await act(async () => actions.persist(providerA, 'file:///a-new.png'));
    expect(renderA).toHaveBeenLastCalledWith('file:///a-new.png');
    await act(async () => actions.remove(providerA));
    expect(renderA).toHaveBeenLastCalledWith(undefined);
    const callsAfterRemoval = [[providerA], [providerB], [providerA], [providerA]];
    expect(resolveAvatar.mock.calls).toEqual(callsAfterRemoval);
    expect(renderB).toHaveBeenCalledTimes(rendersOfB);

    await act(async () => renderer?.update(tree(false)));
    expect(renderB).toHaveBeenLastCalledWith('file:///b.png');
    expect(resolveAvatar.mock.calls).toEqual(callsAfterRemoval);
    const rendersOfA = renderA.mock.calls.length;
    await act(async () => actions.persist(providerA, 'file:///a-after-unmount.png'));
    expect(resolveAvatar.mock.calls).toEqual(callsAfterRemoval);
    expect(renderA).toHaveBeenCalledTimes(rendersOfA);

    await act(async () => renderer?.update(tree(true)));
    expect(renderA).toHaveBeenLastCalledWith('file:///a-after-unmount.png');
    expect(resolveAvatar.mock.calls).toEqual([...callsAfterRemoval, [providerA]]);
  } finally {
    await act(async () => renderer?.unmount());
  }
});
