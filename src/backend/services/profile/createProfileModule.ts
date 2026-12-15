import type { UserContentImageStorage } from '@/backend/services/file/userContentImageStorage';
import type { ProfileModule } from '@/shared/contracts';
import {
  ChatBackgroundFramingSchema,
  ChatBackgroundSchema,
  type ChatBackground,
  type ChatBackgroundChange,
  type SidebarBackground,
} from '@/shared/contracts/profile';
import { loggerService } from '@/shared/core/logger/LoggerService';

type ProfilePreferences = {
  readAvatar(): string;
  writeAvatar(avatar: string): Promise<void>;
  readBackground(): ChatBackground | null;
  writeBackground(background: ChatBackground | null): Promise<void>;
  readSidebarBackground(): SidebarBackground;
  writeSidebarBackground(background: SidebarBackground): Promise<void>;
};

type UserAvatarStorage = {
  replace(
    sourceUri: string,
    previousAvatar: string,
    persist: (avatar: string) => Promise<void>,
  ): Promise<void>;
  resolve(avatar: string): Promise<string | undefined>;
};

export type ProfileModuleDependencies = {
  avatars: UserAvatarStorage;
  backgrounds: UserContentImageStorage;
  preferences: ProfilePreferences;
};

export function createProfileModule({
  avatars,
  backgrounds,
  preferences,
}: ProfileModuleDependencies): ProfileModule {
  const removePhoto = async (fileName: string) => {
    try {
      await backgrounds.remove(fileName);
    } catch (error) {
      loggerService
        .withContext('Profile')
        .warn('Could not remove an unused background photo', error as Error);
    }
  };

  async function saveBackground(
    change: ChatBackgroundChange,
    saved: ChatBackground | null,
    write: (photo: ChatBackground | null) => Promise<void>,
  ) {
    const previous = ChatBackgroundSchema.safeParse(saved).data;
    if (change.kind === 'adjust') {
      if (change.fileName !== previous?.fileName || !(await backgrounds.resolve(change.fileName))) {
        throw new Error('The saved background is no longer available');
      }
      await write({
        fileName: change.fileName,
        ...ChatBackgroundFramingSchema.parse(change.framing),
      });
      return;
    }

    let next: ChatBackground | null = null;
    if (change.kind === 'replace') {
      const framing = ChatBackgroundFramingSchema.parse(change.framing);
      next = { ...framing, fileName: await backgrounds.create(change.sourceUri) };
    }
    try {
      await write(next);
    } catch (error) {
      if (next) await removePhoto(next.fileName);
      throw error;
    }
    if (previous) await removePhoto(previous.fileName);
  }

  // Queue the complete file swap, including the read of the last committed reference.
  let lastSave = Promise.resolve();
  function enqueue(save: () => Promise<void>) {
    const saving = lastSave.then(save);
    lastSave = saving.catch(() => undefined);
    return saving;
  }
  return {
    saveChatBackground: (change) =>
      enqueue(() =>
        saveBackground(change, preferences.readBackground(), (photo) =>
          preferences.writeBackground(photo),
        ),
      ),
    saveSidebarBackground: (change) =>
      enqueue(() => {
        const saved = preferences.readSidebarBackground()?.photo ?? null;
        const write = (photo: ChatBackground | null, followsChat = false) =>
          preferences.writeSidebarBackground(photo || followsChat ? { photo, followsChat } : null);
        if (change.kind === 'follow-chat') return write(saved, change.enabled);
        return saveBackground(change, saved, write);
      }),
    resolveChatBackground: (fileName) => backgrounds.resolve(fileName),
    persistAvatar: (sourceUri) => {
      const previousAvatar = preferences.readAvatar();
      return avatars.replace(sourceUri, previousAvatar, (avatar) =>
        preferences.writeAvatar(avatar),
      );
    },
    resolveAvatar: (avatar) => avatars.resolve(avatar),
  };
}
