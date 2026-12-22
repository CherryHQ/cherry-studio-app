import type { ProfileModule } from '@/shared/contracts';
import type { ChatBackground, SidebarBackground } from '@/shared/contracts/profile';

import { createProfileModule, type ProfileModuleDependencies } from '../createProfileModule';

const original = 'b48d23a9-a657-474e-8a52-4a4f61fe5924.webp';
const replacement = 'bf9b102c-570b-410d-ad33-5677daf38298.webp';
const framing = { x: 0.5, y: 0.25, zoom: 1.2, intensity: 0.65 };
const replace = { kind: 'replace', sourceUri: 'file:///picker.png', framing } as const;

function setup() {
  let saved: ChatBackground | null = { fileName: original, ...framing };
  let sidebar: SidebarBackground = null;
  const dependencies = {
    avatars: {
      replace: jest.fn(async (_source, _previous, persist) => persist('file:next')),
      resolve: jest.fn(async (avatar) => (avatar === 'file:next' ? 'file:///next.png' : undefined)),
    },
    backgrounds: {
      create: jest.fn(async () => replacement),
      remove: jest.fn(async () => true),
      resolve: jest.fn(async (name: string) => 'file:///' + name),
    },
    preferences: {
      readAvatar: jest.fn(() => 'file:previous'),
      writeAvatar: jest.fn(async () => undefined),
      readBackground: jest.fn(() => saved),
      writeBackground: jest.fn(async (next: ChatBackground | null) => {
        saved = next;
      }),
      readSidebarBackground: jest.fn(() => sidebar),
      writeSidebarBackground: jest.fn(async (next: SidebarBackground) => {
        sidebar = next;
      }),
    },
  } satisfies ProfileModuleDependencies;
  const backend: ProfileModule = createProfileModule(dependencies);
  return { backend, ...dependencies };
}

describe('createProfileModule', () => {
  it('replaces the file and persists its stable reference through one call', async () => {
    const { backend, avatars, preferences } = setup();
    await backend.persistAvatar('file:///picker.png');

    expect(avatars.replace).toHaveBeenCalledWith(
      'file:///picker.png',
      'file:previous',
      expect.any(Function),
    );
    expect(preferences.writeAvatar).toHaveBeenCalledWith('file:next');
    await expect(backend.resolveAvatar('file:next')).resolves.toBe('file:///next.png');
  });

  it('saves only the normalized name and crop and retires the previous file after commit', async () => {
    const { backend, backgrounds, preferences } = setup();
    await backend.saveChatBackground(replace);
    expect(backgrounds.create).toHaveBeenCalledWith(replace.sourceUri);
    expect(preferences.readBackground()).toEqual({ ...framing, fileName: replacement });
    expect(backgrounds.remove).toHaveBeenCalledWith(original);
    expect(backgrounds.remove.mock.invocationCallOrder[0]).toBeGreaterThan(
      preferences.writeBackground.mock.invocationCallOrder[0],
    );
  });

  it('keeps the original photo on failure, then allows reframing without recompression', async () => {
    const { backend, backgrounds, preferences } = setup();
    preferences.writeBackground.mockRejectedValueOnce(new Error('write failed'));
    await expect(backend.saveChatBackground(replace)).rejects.toThrow('write failed');
    expect(backgrounds.remove.mock.calls).toEqual([[replacement]]);
    await backend.saveChatBackground({
      kind: 'adjust',
      fileName: original,
      framing: { ...framing, zoom: 2 },
    });
    expect(preferences.readBackground()).toEqual({ ...framing, zoom: 2, fileName: original });
    expect(backgrounds.create).toHaveBeenCalledTimes(1);
  });

  it('serializes rapid changes so reset deletes the most recently committed photo', async () => {
    const { backend, backgrounds, preferences } = setup();
    await Promise.all([
      backend.saveChatBackground(replace),
      backend.saveChatBackground({ kind: 'reset' }),
    ]);
    expect(backgrounds.remove.mock.calls).toEqual([[original], [replacement]]);
    expect(preferences.readBackground()).toBeNull();
    await expect(
      backend.saveChatBackground({ kind: 'adjust', fileName: original, framing }),
    ).rejects.toThrow();
    expect(preferences.readBackground()).toBeNull();
  });

  it('rejects unusable framing before allocating files', async () => {
    const { backend, backgrounds, preferences } = setup();
    await expect(
      backend.saveChatBackground({ ...replace, framing: { ...framing, x: 1.1 } }),
    ).rejects.toThrow();
    expect(backgrounds.create).not.toHaveBeenCalled();
    expect(preferences.writeBackground).not.toHaveBeenCalled();
  });

  it('preserves the sidebar crop while following chat and only removes its own photo on reset', async () => {
    const { backend, preferences, backgrounds } = setup();
    await backend.saveSidebarBackground(replace);
    const photo = { fileName: replacement, ...framing };
    expect(preferences.readSidebarBackground()).toEqual({ photo, followsChat: false });
    await backend.saveSidebarBackground({ kind: 'follow-chat', enabled: true });
    expect(preferences.readSidebarBackground()).toEqual({ photo, followsChat: true });
    await backend.saveSidebarBackground({ kind: 'follow-chat', enabled: false });
    expect(preferences.readSidebarBackground()).toEqual({ photo, followsChat: false });
    expect(backgrounds.remove).not.toHaveBeenCalled();
    expect(backgrounds.create).toHaveBeenCalledTimes(1);
    await backend.saveSidebarBackground({ kind: 'reset' });
    expect(preferences.readSidebarBackground()).toBeNull();
    expect(preferences.readBackground()).toEqual({ fileName: original, ...framing });
    expect(backgrounds.remove.mock.calls).toEqual([[replacement]]);
  });

  it('never owns a chat file while following, even when the chat photo changes', async () => {
    const { backend, preferences, backgrounds } = setup();
    await backend.saveSidebarBackground({ kind: 'follow-chat', enabled: true });
    await backend.saveChatBackground(replace);
    expect(preferences.readSidebarBackground()).toEqual({ photo: null, followsChat: true });
    await backend.saveSidebarBackground({ kind: 'follow-chat', enabled: false });
    expect(preferences.readSidebarBackground()).toBeNull();
    expect(preferences.readBackground()?.fileName).toBe(replacement);
    expect(backgrounds.remove.mock.calls).toEqual([[original]]);
  });

  it('keeps a custom sidebar crop if switching to the chat photo fails', async () => {
    const { backend, preferences, backgrounds } = setup();
    await backend.saveSidebarBackground(replace);
    preferences.writeSidebarBackground.mockRejectedValueOnce(new Error('write failed'));
    await expect(
      backend.saveSidebarBackground({ kind: 'follow-chat', enabled: true }),
    ).rejects.toThrow('write failed');
    expect(preferences.readSidebarBackground()).toEqual({
      photo: { fileName: replacement, ...framing },
      followsChat: false,
    });
    expect(backgrounds.remove).not.toHaveBeenCalled();
  });
});
