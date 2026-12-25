import { v7 as uuid } from 'uuid';
import { z } from 'zod';

import type { CardTextSnapshots } from '@/shared/contracts/storage';
import { profileScopedName } from '@/shared/data/activeProfile';

const snapshot = z.record(z.string(), z.string());

function snapshotKey(draftId: string, ref: string) {
  return profileScopedName(`card.${draftId}.${ref}`);
}

function secureStore() {
  // Inspecting disk usage and clearing ordinary files do not need the native keychain.
  const store: typeof import('expo-secure-store') = require('expo-secure-store');
  return store;
}

export const cardTextSnapshots: CardTextSnapshots = {
  readCardTextSnapshot(draftId, ref) {
    try {
      const raw = secureStore().getItem(snapshotKey(draftId, ref));
      return raw ? snapshot.parse(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  },

  saveCardTextSnapshot(draftId, text) {
    try {
      const store = secureStore();
      const ref = uuid();
      store.setItem(snapshotKey(draftId, ref), JSON.stringify(text), {
        keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      return ref;
    } catch {
      return null;
    }
  },

  async removeCardTextSnapshot(draftId, ref) {
    try {
      await secureStore().deleteItemAsync(snapshotKey(draftId, ref));
      return true;
    } catch {
      return false;
    }
  },
};
