import * as FileSystem from 'expo-file-system/legacy';

import type { NetworkRegion } from '@/backend/services/region';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import { OFFLINE_SPEECH_VOICES, type VoiceModule } from '@/shared/contracts/voice';

import { createKittenSpeech } from './kittenSpeech';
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
type ChibiFiles = { voice: VoiceAsset; yomi: VoiceAsset; words?: VoiceAsset };
type SpeechFiles = ChibiFiles | typeof KITTEN_ASSETS;

/** Keep the files for native open with the same package that verifies and leases them. */
export function createSpeechModels(getRegion: () => Promise<NetworkRegion>) {
  const writes = createConcurrencySlots(1);
  const models = new Map<PackageId, VoiceModel & { files: SpeechFiles }>();
  const kitten = createKittenSpeech();

  async function removeIfUnused(root: string) {
    // Check disk under the write slot, including voices that have never been queried this session.
    for (const { id } of OFFLINE_SPEECH_VOICES.mili) {
      if ((await FileSystem.getInfoAsync(root + miliVoiceAsset(id).name)).exists) return;
    }
    await FileSystem.deleteAsync(root, { idempotent: true });
  }

  function add(id: PackageId, directoryName: string, files: SpeechFiles) {
    const assets: VoiceAsset[] = Object.values(files);
    const model = createVoiceModelFiles({
      directoryName,
      assets,
      getRegion,
      resolveAssets: (region) => getSpeechAssets(assets, region),
      shared:
        directoryName === MILI_DIRECTORY && 'voice' in files
          ? { file: files.voice.name, writes, removeIfUnused }
          : undefined,
    });
    models.set(id, { ...model, files });
    return model.module;
  }

  const modules = {
    ...Object.fromEntries(
      OFFLINE_SPEECH_VOICES.mili.map(({ id }) => [
        id,
        add(id, MILI_DIRECTORY, { yomi: MILI_YOMI, voice: miliVoiceAsset(id) }),
      ]),
    ),
    chibi: add('chibi', CHIBI_DIRECTORY, CHIBI_ASSETS),
    kitten: add('kitten', KITTEN_DIRECTORY, KITTEN_ASSETS),
  } as VoiceModule['speechModels'];

  modules.kitten.subscribe(() => {
    const { status } = modules.kitten.getState();
    if (status !== 'ready' && status !== 'checking') kitten.clear();
  });

  return {
    modules,
    kitten,
    get: (id: PackageId) => models.get(id)!,
    async dispose() {
      kitten.clear();
      await Promise.all([...models.values()].map((model) => model.dispose()));
    },
  };
}
