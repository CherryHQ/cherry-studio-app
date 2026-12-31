import type {
  RemoteModelSelection,
  RemoteModelSource,
  RemoteProviderIconHint,
} from '@/shared/contracts/remoteAgent';

/** Prefix desktop uses for local CLI native models in `agent.models.list` and `agent.agents.list`. */
export const REMOTE_LOCAL_NATIVE_PROVIDER_PREFIX = 'local-agent:';

const CLAUDE_CLI_SHORT_ALIAS = /^(?:sonnet|opus|haiku)(?:[.\s[-]|$)/i;

export function isRemoteLocalNativeProviderId(providerId: string): boolean {
  return providerId.startsWith(REMOTE_LOCAL_NATIVE_PROVIDER_PREFIX);
}

export function remoteModelChoiceKey({ providerId, modelId }: RemoteModelSelection): string {
  return JSON.stringify([providerId, modelId]);
}

export type RemoteModelDisplayIdentity = RemoteModelSelection & {
  name: string;
  source?: RemoteModelSource;
  iconModelId?: string;
  providerIconHint?: RemoteProviderIconHint;
};

export function isRemoteNativeModel(
  model: Pick<RemoteModelDisplayIdentity, 'providerId' | 'source'>,
): boolean {
  return model.source === 'local-native' || isRemoteLocalNativeProviderId(model.providerId);
}

/**
 * Resolves a canonical icon lookup ID for remote models when `modelId` is a short CLI alias
 * (such as Claude Code's `sonnet`, `opus`, or `haiku`) or when desktop supplies `iconModelId`.
 */
export function resolveRemoteModelIconId(
  model: Pick<RemoteModelDisplayIdentity, 'modelId' | 'providerId' | 'source' | 'iconModelId'>,
): string | undefined {
  if (model.iconModelId) return model.iconModelId;
  if (isRemoteNativeModel(model) && CLAUDE_CLI_SHORT_ALIAS.test(model.modelId.trim())) {
    return 'claude';
  }
  return undefined;
}

/** Builds shared avatar props for both `ModelAvatar` rows and `ModelPickerIcon` composer pills. */
export function resolveRemoteModelAvatarProps(
  model: RemoteModelDisplayIdentity,
  agentAvatarUri?: string,
) {
  const iconModelId = resolveRemoteModelIconId(model);
  const fallbackAvatarUri = isRemoteNativeModel(model) ? agentAvatarUri : undefined;
  const provider = model.providerIconHint
    ? {
        id: model.providerId,
        presetProviderId: model.providerIconHint,
        logoKey: model.providerIconHint,
      }
    : undefined;

  return {
    model,
    builtinOnly: true as const,
    ...(iconModelId ? { iconModelId } : {}),
    ...(provider ? { provider } : {}),
    ...(fallbackAvatarUri ? { fallbackAvatarUri } : {}),
  };
}
