import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendProvider } from '@/frontend/data';
import type { Backend } from '@/shared/contracts';

import { __testing, useProviderAvatar, useProviderAvatarActions } from '../useProviderAvatar';

beforeEach(__testing.reset);

it('re-resolves only the changed provider and stops notifying a provider after unmount', async () => {
  const avatars = new Map([
    ['a', 'file:///a.png'],
    ['b', 'file:///b.png'],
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
    renderA(useProviderAvatar('a'));
    return null;
  }

  function AvatarB() {
    renderB(useProviderAvatar('b'));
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
    expect(resolveAvatar.mock.calls).toEqual([['a'], ['b']]);
    const rendersOfB = renderB.mock.calls.length;

    await act(async () => actions.persist('a', 'file:///a-new.png'));
    expect(renderA).toHaveBeenLastCalledWith('file:///a-new.png');
    await act(async () => actions.remove('a'));
    expect(renderA).toHaveBeenLastCalledWith(undefined);
    expect(resolveAvatar.mock.calls).toEqual([['a'], ['b'], ['a'], ['a']]);
    expect(renderB).toHaveBeenCalledTimes(rendersOfB);

    await act(async () => renderer?.update(tree(false)));
    expect(renderB).toHaveBeenLastCalledWith('file:///b.png');
    expect(resolveAvatar.mock.calls).toEqual([['a'], ['b'], ['a'], ['a']]);
    const rendersOfA = renderA.mock.calls.length;
    await act(async () => actions.persist('a', 'file:///a-after-unmount.png'));
    expect(resolveAvatar.mock.calls).toEqual([['a'], ['b'], ['a'], ['a']]);
    expect(renderA).toHaveBeenCalledTimes(rendersOfA);

    await act(async () => renderer?.update(tree(true)));
    expect(renderA).toHaveBeenLastCalledWith('file:///a-after-unmount.png');
    expect(resolveAvatar.mock.calls).toEqual([['a'], ['b'], ['a'], ['a'], ['a']]);
  } finally {
    await act(async () => renderer?.unmount());
    __testing.reset();
  }
});
