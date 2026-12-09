import { getVoiceVendor } from '@cherrystudio/voice-runtime/catalog';

import { deepseekServiceBaseUrl } from '@/backend/services/providers/deepseekConnection';

import { voiceAccountResolver } from './voiceAccountResolver';

export function isDeepseekVoiceConfigured(signal: AbortSignal) {
  return voiceAccountResolver.isVoiceConfigured('deepseek', signal);
}

export async function resolveDeepseekVoiceConnection(signal: AbortSignal) {
  const credential = await voiceAccountResolver.requireVoiceCredential('deepseek', signal);
  const baseUrl = deepseekServiceBaseUrl(
    credential.baseUrl ?? getVoiceVendor('deepseek').defaultBaseUrl,
  );
  const headers: Record<string, string> = credential.apiKey
    ? { Authorization: `Bearer ${credential.apiKey}` }
    : {};
  return { baseUrl, headers };
}
