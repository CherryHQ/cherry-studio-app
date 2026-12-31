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
import type { SpeechEngine } from './engines';
import { createKittenSpeech } from './kittenSpeech';
import { createOfflineSpeech, type SpeechAdapter, type SpeechPack } from './offlineSpeech';
import {
  CHIBI_DIRECTORY,
  CHIBI_ASSETS,
  KITTEN_DIRECTORY,
  getSpeechAssets,
  MILI_DIRECTORY,
  MILI_YOMI,
  miliVoiceAsset,
} from './speechAssets';
import { createVoiceModelFiles, type SharedVoiceFiles } from './voiceModel';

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
  const packages: VoiceModelPackage[] = [];
  const owned: SpeechPack[] = [];
  function bind(id: OfflineSpeechEngine) {
    const definition = VOICE_ENGINE_DEFINITIONS[id];
    const packs = SPEECH_BINDINGS[id]().map(({ directoryName, adapter, voice, shared }) => {
      const { assets } = adapter;
      const model = createVoiceModelFiles({
        directoryName,
        assets,
        shared,
        getRegion,
        resolveAssets: (region) => getSpeechAssets(assets, region),
      });
      const clear = adapter.clear;
      if (clear)
        model.module.subscribe(() => {
          const { status } = model.module.getState();
          if (status !== 'ready' && status !== 'checking') clear();
        });
      return {
        id: voice ? `voice-model-${id}-${voice.id}` : `voice-model-${id}`,
        name: voice ? `${definition.name} · ${voice.name}` : definition.name,
        voices: voice ? [voice] : definition.voices,
        model,
        adapter,
      };
    });
    const { speech, statusForPack } = createOfflineSpeech(id, packs, () => savedVoice(id));
    for (const pack of packs) {
      packages.push({
        id: pack.id,
        name: pack.name,
        purpose: definition.purpose,
        voiceCount: pack.voices.length,
        model: pack.model.module,
        status: (signal) => statusForPack(pack, signal),
      });
    }
    owned.push(...packs);
    return [id, speech] as const;
  }

  const engines = Object.fromEntries(OFFLINE_SPEECH_ENGINES.map(bind)) as Record<
    OfflineSpeechEngine,
    SpeechEngine
  >;

  return {
    engines,
    packages,
    async dispose() {
      await Promise.all(
        owned.map(({ model, adapter }) => {
          adapter.clear?.();
          return model.dispose();
        }),
      );
    },
  };
}
