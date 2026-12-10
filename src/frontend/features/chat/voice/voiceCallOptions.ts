import type {
  VoiceCallAgentTarget,
  VoiceCallPhase,
  VoiceCallRoute,
  VoiceCallStartOptions,
} from '@/shared/contracts/voice';
import type { PreferenceSchema } from '@/shared/data/preference';

export const VOICE_CALL_PREFERENCES = {
  callVendor: 'feature.voice.call_vendor',
  callModel: 'feature.voice.call_model',
  callVoice: 'feature.voice.call_voice',
  callRoute: 'feature.voice.call_route',
  callDelegation: 'feature.voice.call_delegation',
} as const;

type VoiceCallPreferences = {
  [Key in keyof typeof VOICE_CALL_PREFERENCES]: PreferenceSchema[(typeof VOICE_CALL_PREFERENCES)[Key]];
};

const PHASE_LABEL_KEYS = {
  idle: 'voice.call.phase.idle',
  connecting: 'voice.call.phase.connecting',
  listening: 'voice.call.phase.listening',
  thinking: 'voice.call.phase.thinking',
  speaking: 'voice.call.phase.speaking',
  interrupted: 'voice.call.phase.interrupted',
  closed: 'voice.call.phase.closed',
  error: 'voice.call.phase.error',
} satisfies Record<VoiceCallPhase, string>;

const ROUTE_LABEL_KEYS = {
  speaker: 'settings.voice.call.route.speaker',
  earpiece: 'settings.voice.call.route.earpiece',
  bluetooth: 'settings.voice.call.route.bluetooth',
} satisfies Record<VoiceCallRoute, string>;

export function buildVoiceCallStartOptions(
  { callVendor, callModel, callVoice, callRoute, callDelegation }: VoiceCallPreferences,
  agentTarget?: VoiceCallAgentTarget,
  instructions?: string,
): VoiceCallStartOptions {
  return {
    vendorId: callVendor,
    modelId: callModel[callVendor],
    voiceId: callVoice[callVendor],
    route: callRoute,
    instructions,
    delegation: callDelegation && callVendor !== 'volcengine' ? agentTarget : undefined,
  };
}

export function voiceCallPhaseLabelKey(phase: VoiceCallPhase): string {
  return PHASE_LABEL_KEYS[phase];
}

export function voiceCallRouteLabelKey(route: VoiceCallRoute): string {
  return ROUTE_LABEL_KEYS[route];
}

export function formatCallDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = String(Math.floor(total / 60) % 60).padStart(2, '0');
  const remaining = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${minutes}:${remaining}` : `${minutes}:${remaining}`;
}
