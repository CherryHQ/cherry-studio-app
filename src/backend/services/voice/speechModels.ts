import * as FileSystem from 'expo-file-system/legacy';

import type { NetworkRegion } from '@/backend/services/region';
import { createConcurrencySlots } from '@/backend/utils/concurrencySlots';
import {
  OFFLINE_SPEECH_ENGINES,
  VOICE_ENGINE_DEFINITIONS,
  type OfflineSpeechEngine,
  type SpeechVoice,
  type VoiceModelPackage,
} from '@/shared/contracts/voice';

import { createChibiSpeech } from './chibiSpeech';
import { createKittenSpeech } from './kittenSpeech';
import { createOfflineSpeech, type SpeechAdapter } from './offlineSpeech';
import {
  CHIBI_DIRECTORY,
  CHIBI_ASSETS,
  KITTEN_DIRECTORY,
  speechSource,
  MILI_DIRECTORY,
  MILI_YOMI,
  miliVoiceAsset,
} from './speechAssets';
import { createVoiceModel, type SharedVoiceFiles } from './voiceModel';

type PackageBinding = {
  directoryName: string;
  adapter: SpeechAdapter;
  voice?: SpeechVoice;
  shared?: SharedVoiceFiles;
};

function miliPackages(): PackageBinding[] {
  const writes = createConcurrencySlots(1);
  const voices = VOICE_ENGINE_DEFINITIONS.mili.voices;

  async function removeIfUnused(root: string) {
    // Check under the write slot, including voices never queried since restart.
    for (const { id } of voices) {
      if ((await FileSystem.getInfoAsync(root + miliVoiceAsset(id).name)).exists) return;
    }
    await FileSystem.deleteAsync(root, { idempotent: true });
  }

  return voices.map((voice) => {
    const files = { yomi: MILI_YOMI, voice: miliVoiceAsset(voice.id) };
    return {
      voice,
      directoryName: MILI_DIRECTORY,
      shared: { file: files.voice.name, writes, removeIfUnused },
      adapter: createChibiSpeech(files),
    };
  });
}

/** Every downloadable speech entry must bind its verified files to an adapter. */
const SPEECH_BINDINGS: Record<OfflineSpeechEngine, () => PackageBinding[]> = {
  mili: miliPackages,
  chibi: () => [
    {
      directoryName: CHIBI_DIRECTORY,
      adapter: createChibiSpeech(CHIBI_ASSETS),
    },
  ],
  kitten: () => [{ directoryName: KITTEN_DIRECTORY, adapter: createKittenSpeech() }],
};

export function createSpeechModels(
  getRegion: () => Promise<NetworkRegion>,
  savedVoice: (engine: OfflineSpeechEngine) => Promise<string>,
) {
  function bind(id: OfflineSpeechEngine) {
    const definition = VOICE_ENGINE_DEFINITIONS[id];
    const packs = SPEECH_BINDINGS[id]().map(({ directoryName, adapter, voice, shared }) => {
      const model = createVoiceModel(
        { directory: directoryName, files: adapter.assets, source: speechSource },
        getRegion,
        shared,
      );
      const clear = adapter.clear;
      if (clear)
        model.module.subscribe(() => {
          const { status } = model.module.getState();
          if (status !== 'ready' && status !== 'checking') clear();
        });
      return {
        id: voice ? `${definition.model.id}-${voice.id}` : definition.model.id,
        name: voice ? `${definition.model.name} · ${voice.name}` : definition.model.name,
        voices: voice ? [voice] : definition.voices,
        model,
        adapter,
      };
    });
    const { speech, statusForPack } = createOfflineSpeech(id, packs, () => savedVoice(id));
    const modelPackages: VoiceModelPackage[] = packs.map((pack) => ({
      id: pack.id,
      name: pack.name,
      purpose: definition.model.purpose,
      voiceCount: pack.voices.length,
      model: pack.model.module,
      status: (signal) => statusForPack(pack, signal),
    }));
    return {
      speech,
      modelPackages,
      async dispose() {
        await Promise.all(
          packs.map(({ model, adapter }) => {
            adapter.clear?.();
            return model.dispose();
          }),
        );
      },
    };
  }

  return Object.fromEntries(OFFLINE_SPEECH_ENGINES.map((id) => [id, bind(id)])) as Record<
    OfflineSpeechEngine,
    ReturnType<typeof bind>
  >;
}
