import * as FileSystem from 'expo-file-system/legacy';

import type { NetworkRegion } from '@/backend/services/region';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { OFFLINE_SPEECH_VOICES, type VoiceModule } from '@/shared/contracts/voice';

import {
  CHIBI_DIRECTORY,
  CHIBI_ASSETS,
  KITTEN_DIRECTORY,
  KITTEN_ASSETS,
  getSpeechAssets,
  MILI_DIRECTORY,
  MILI_YOMI,
  miliVoiceAsset,
} from './speechAssets';
import { createVoiceModelFiles, type VoiceAsset, type VoiceModel } from './voiceModel';

type PackageId = keyof VoiceModule['speechModels'];

/** Only the Mandarin voices share storage. Each language pack has its own download and lease. */
export function createSpeechModels(getRegion: () => Promise<NetworkRegion>) {
  const writes = createConcurrencySlots(1);
  const models = new Map<PackageId, VoiceModel>();

  async function removeIfUnused(root: string) {
    // Check disk under the write slot, including voices that have never been queried this session.
    for (const { id } of OFFLINE_SPEECH_VOICES.mili) {
      if ((await FileSystem.getInfoAsync(root + miliVoiceAsset(id).name)).exists) return;
    }
    await FileSystem.deleteAsync(root, { idempotent: true });
  }

  function add(
    id: PackageId,
    directoryName: string,
    assets: readonly VoiceAsset[],
    sharedFile?: string,
  ) {
    const model = createVoiceModelFiles({
      directoryName,
      assets,
      getRegion,
      resolveAssets: (region) => getSpeechAssets(assets, region),
      shared: sharedFile ? { file: sharedFile, writes, removeIfUnused } : undefined,
    });
    models.set(id, model);
    return model.module;
  }

  const modules = {
    ...Object.fromEntries(
      OFFLINE_SPEECH_VOICES.mili.map(({ id }) => {
        const voice = miliVoiceAsset(id);
        return [id, add(id, MILI_DIRECTORY, [MILI_YOMI, voice], voice.name)];
      }),
    ),
    chibi: add('chibi', CHIBI_DIRECTORY, Object.values(CHIBI_ASSETS)),
    kitten: add('kitten', KITTEN_DIRECTORY, Object.values(KITTEN_ASSETS)),
  } as VoiceModule['speechModels'];

  return {
    modules,
    get: (id: PackageId) => models.get(id)!,
    async dispose() {
      await Promise.all([...models.values()].map((model) => model.dispose()));
    },
  };
}
