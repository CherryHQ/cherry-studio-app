import type { EntryRecord, JsonObject } from '@earendil-works/pi-durable';

import type { AgentInferenceSnapshotV1 } from '@/shared/contracts/agent';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  CloudAccessError,
  cloudModelUnavailable,
  type CloudAutoPolicyPort,
} from '@/shared/contracts/cloud';
import {
  buildAutoModelTurnPlan,
  toAutoModelExecutionDecision,
  type AutoModelExecutionDecision,
  type AutoModelRoutingInput,
  type AutoModelTurnRequirements,
} from '@/shared/contracts/cloudAutoRouter';
import { createUniqueModelId } from '@/shared/data/types/model';
import { deepEqual } from '@/shared/utils/deepEqual';

import type { RuntimeConversationEvent, RuntimeLane } from '../durableTypes';
import { hasResponseContent } from './piStreamEvents';

const MAX_AUTO_CACHE_ENTRIES = 200;

export type PiAutoTurnState = {
  switchingModelName: string | null;
  resolvedAutoModel?: AgentInferenceSnapshotV1['model'];
};

export function findAnsweredAutoModelId(entries: readonly EntryRecord[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i--) {
    const messages = entries[i]?.model;
    if (!messages) continue;
    for (let j = messages.length - 1; j >= 0; j--) {
      const message = messages[j];
      if (
        message &&
        message.role === 'assistant' &&
        hasResponseContent(message) &&
        typeof message.model === 'string' &&
        message.model.length > 0 &&
        message.model !== CLOUD_AUTO_MODEL_ID
      ) {
        return message.model;
      }
    }
  }
  return undefined;
}

export function piAutoModelSnapshot(
  modelId: string,
  name = modelId,
): AgentInferenceSnapshotV1['model'] {
  return {
    uniqueModelId: createUniqueModelId(CLOUD_PROVIDER_ID, modelId),
    providerId: CLOUD_PROVIDER_ID,
    modelId,
    name,
  };
}

/** Recovers the winning model for cold reads and observer updates without in-memory locks. */
export function recoverResolvedAutoModel(
  submissionMetadata: JsonObject,
  entries: readonly EntryRecord[],
): AgentInferenceSnapshotV1['model'] | undefined {
  const autoRouting = submissionMetadata.autoRouting;
  const autoDecision = submissionMetadata.autoDecision as AutoModelExecutionDecision | undefined;
  if (!autoRouting && !autoDecision) return undefined;
  const answered = findAnsweredAutoModelId(entries);
  if (!answered) return undefined;
  return piAutoModelSnapshot(answered, autoDecision?.modelNames?.[answered]);
}

function setBounded<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_AUTO_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
}

export class PiAutoModelCoordinator {
  private readonly lastLockedByLane = new Map<
    string,
    { modelId: string; identityKey: string; epoch: number }
  >();
  private readonly turnStateByRequestId = new Map<string, PiAutoTurnState>();

  constructor(private readonly cloud?: CloudAutoPolicyPort) {}

  getTurnState(requestId: string): PiAutoTurnState | undefined {
    return this.turnStateByRequestId.get(requestId);
  }

  deleteLane(key: string): void {
    this.lastLockedByLane.delete(key);
  }

  rememberLocked(key: string, identityKey: string, epoch: number, modelId: string): void {
    setBounded(this.lastLockedByLane, key, { identityKey, epoch, modelId });
  }

  clear(): void {
    this.lastLockedByLane.clear();
    this.turnStateByRequestId.clear();
  }

  resolveCompaction(key: string, requirements: AutoModelTurnRequirements) {
    const cloud = this.cloud;
    const state = cloud?.getState();
    const identityKey = cloud?.getAutoIdentityKey?.() ?? 'guest';
    const cached = this.lastLockedByLane.get(key);
    this.lastLockedByLane.delete(key);
    if (!state?.autoPolicy?.enabled) return {};
    if (
      cached &&
      cached.identityKey === identityKey &&
      cached.epoch === (cloud?.getAutoModelEpoch?.() ?? 0) &&
      !cloudModelUnavailable(state, cached.modelId, 'agent')
    ) {
      this.lastLockedByLane.set(key, cached);
      return { lockedModelId: cached.modelId };
    }
    return {
      plan: buildAutoModelTurnPlan({
        policy: state.autoPolicy,
        cloudState: state,
        requirements,
        identityKey,
      }),
      account: state.account,
    };
  }

  async resolveTurn({
    owner,
    key,
    requestId,
    metadata,
    entries,
    requirements,
    getSessionChoice,
    saveDecision,
    emit,
  }: {
    owner: RuntimeLane;
    key: string;
    requestId: string;
    metadata: JsonObject;
    entries: () => Promise<readonly EntryRecord[]>;
    requirements: AutoModelTurnRequirements;
    getSessionChoice?: (
      sessionId: string,
    ) => Promise<{ identityKey: string; modelId: string; version: string } | null>;
    saveDecision: (decision: AutoModelExecutionDecision) => Promise<void>;
    emit: (event: RuntimeConversationEvent) => void;
  }) {
    const cloud = this.cloud;
    const autoRouting = metadata.autoRouting as unknown as AutoModelRoutingInput | undefined;
    const existingDecision = metadata.autoDecision as AutoModelExecutionDecision | undefined;
    const identityKey = autoRouting?.identityKey;
    const assertIdentity = () => {
      if (cloud && identityKey !== cloud.getAutoIdentityKey?.()) {
        throw new CloudAccessError('signed_out');
      }
    };
    assertIdentity();

    const lockedModelId =
      this.turnStateByRequestId.get(requestId)?.resolvedAutoModel?.modelId ??
      findAnsweredAutoModelId(await entries());
    if (lockedModelId) {
      assertIdentity();
      return { lockedModelId, assertIdentity };
    }

    const stickyChoice = getSessionChoice ? await getSessionChoice(owner.sessionId) : null;
    assertIdentity();
    const cloudState = cloud?.getState();
    const epoch = cloud?.getAutoModelEpoch?.() ?? 0;
    if (!cloudState?.autoPolicy?.enabled || !autoRouting || !identityKey) {
      throw new CloudAccessError('unavailable');
    }
    const plan = buildAutoModelTurnPlan({
      policy: cloudState.autoPolicy,
      cloudState,
      identityKey,
      stickyChoice: autoRouting.epoch === epoch ? stickyChoice : null,
      requirements: {
        ...requirements,
        sendsFiles: requirements.sendsFiles || autoRouting.sendsFiles,
        reasoningPreference: requirements.reasoningPreference || autoRouting.reasoningPreference,
        maxOutputTokens: requirements.maxOutputTokens ?? autoRouting.maxOutputTokens,
      },
    });
    const decision = toAutoModelExecutionDecision(plan);
    if (!deepEqual(decision, existingDecision)) {
      await saveDecision(decision);
      assertIdentity();
    }

    return {
      plan,
      assertIdentity,
      account: cloudState.account,
      onSwitching: (displayName: string) =>
        this.publishUpdate(requestId, displayName, undefined, emit),
      onLocked: (attempt: { modelId: string; displayName: string }) => {
        this.rememberLocked(key, identityKey, epoch, attempt.modelId);
        this.publishUpdate(
          requestId,
          null,
          piAutoModelSnapshot(attempt.modelId, attempt.displayName),
          emit,
        );
      },
      onModelUnavailable: () => {
        void cloud?.refreshAutoPolicy?.('manual').catch(() => {});
      },
    };
  }

  private publishUpdate(
    requestId: string,
    switchingModelName: string | null,
    resolvedModel: AgentInferenceSnapshotV1['model'] | undefined,
    emit: (event: RuntimeConversationEvent) => void,
  ): void {
    const previous = this.turnStateByRequestId.get(requestId);
    const nextResolved = resolvedModel ?? previous?.resolvedAutoModel;
    setBounded(this.turnStateByRequestId, requestId, {
      switchingModelName,
      ...(nextResolved ? { resolvedAutoModel: nextResolved } : {}),
    });
    emit({
      type: 'auto.model.updated',
      requestId,
      switchingModelName,
      ...(nextResolved ? { resolvedModel: nextResolved } : {}),
    });
  }
}
