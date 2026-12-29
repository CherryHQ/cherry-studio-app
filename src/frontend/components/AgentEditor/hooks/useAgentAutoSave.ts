import { parseCherryIpAvatarSpec } from '@cherrystudio/cherry-avatar';
import { useToast } from '@cherrystudio/ui/components';
import { loggerService } from '@logger';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAgentMutations, useAgentToolBindingMutations } from '@/frontend/hooks/agent';
import { useSkillMutations } from '@/frontend/hooks/skill';
import { useI18n } from '@/frontend/i18n';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import type { WriteAgentToolBinding } from '@/shared/data/api/schemas/agentToolBindings';
import type { AgentSkillUpdate } from '@/shared/data/api/schemas/skills';
import { parseAgentAvatar } from '@/shared/data/types/agentAvatar';

import type { AgentFormState } from '../utils/agentForm';

const TEXT_SAVE_DELAY_MS = 600;
const logger = loggerService.withContext('useAgentAutoSave');

type SaveKey = keyof AgentFormState | 'toolBindings' | 'skillBindings';
type SaveTask = () => Promise<unknown>;

/** Keeps writes ordered and coalesces changes to the same field while a write is in flight. */
export function useAgentAutoSave(agentId: string | undefined, isFocused: boolean) {
  const { t } = useI18n();
  const { toast } = useToast();
  const { setAgentAvatar, updateAgent } = useAgentMutations();
  const { replaceAgentToolBindings } = useAgentToolBindingMutations();
  const { replaceAgentSkills } = useSkillMutations();
  // Skill toggles arrive one at a time; coalesce them so a queued write carries every change.
  const pendingSkillUpdates = useRef(new Map<string, AgentSkillUpdate>());
  const [skillBindingUpdates, setSkillBindingUpdates] = useState<
    ReadonlyMap<string, AgentSkillUpdate>
  >(() => new Map());
  const pending = useRef(new Map<SaveKey, SaveTask>());
  const deferred = useRef(new Map<SaveKey, SaveTask>());
  const failed = useRef(new Map<SaveKey, SaveTask>());
  const latest = useRef(new Map<SaveKey, SaveTask | null>());
  const isSaving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hasFailedSave, setHasFailedSave] = useState(false);
  const [hasUnsavedDefaultSshProfile, setHasUnsavedDefaultSshProfile] = useState(false);
  const [hasUnsavedDefaultWorkspaceFolder, setHasUnsavedDefaultWorkspaceFolder] = useState(false);
  const [hasUnsavedMemoryEnabled, setHasUnsavedMemoryEnabled] = useState(false);

  const drain = useCallback(async () => {
    if (isSaving.current) return;
    isSaving.current = true;

    try {
      while (pending.current.size > 0) {
        const next = pending.current.entries().next().value;
        if (!next) break;
        const [key, save] = next;
        pending.current.delete(key);

        try {
          await save();
          if (key === 'defaultSshProfileId' && latest.current.get(key) === save) {
            setHasUnsavedDefaultSshProfile(false);
          }
          if (key === 'defaultWorkspaceFolderId' && latest.current.get(key) === save) {
            setHasUnsavedDefaultWorkspaceFolder(false);
          }
          if (key === 'memoryEnabled' && latest.current.get(key) === save) {
            setHasUnsavedMemoryEnabled(false);
          }
        } catch (error) {
          logger.error('Failed to auto-save agent field', error as Error, { agentId, key });
          // A newer draft supersedes this failed write and will get its own attempt.
          if (latest.current.get(key) === save) {
            failed.current.set(key, save);
            toast.show({
              label: t(
                key === 'avatar' ? 'agent.toast.avatarSaveFailed' : 'agent.toast.saveFailed',
              ),
              variant: 'danger',
            });
          }
        }
      }
    } finally {
      isSaving.current = false;
      setHasFailedSave(failed.current.size > 0);
    }
  }, [agentId, t, toast]);

  const flush = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    for (const [key, save] of deferred.current) {
      pending.current.set(key, save);
    }
    deferred.current.clear();
    void drain();
  }, [drain]);

  const schedule = useCallback(
    (key: SaveKey, save: SaveTask | null, shouldDebounce = false) => {
      // Remove superseded queued work, including an invalidated name draft.
      pending.current.delete(key);
      deferred.current.delete(key);
      failed.current.delete(key);
      latest.current.set(key, save);
      setHasFailedSave(failed.current.size > 0);

      if (save) {
        if (key === 'defaultSshProfileId') setHasUnsavedDefaultSshProfile(true);
        if (key === 'defaultWorkspaceFolderId') setHasUnsavedDefaultWorkspaceFolder(true);
        if (key === 'memoryEnabled') setHasUnsavedMemoryEnabled(true);
        if (shouldDebounce) {
          deferred.current.set(key, save);
        } else {
          pending.current.set(key, save);
        }
      }

      if (shouldDebounce) {
        if (timer.current !== null) clearTimeout(timer.current);
        timer.current = deferred.current.size > 0 ? setTimeout(flush, TEXT_SAVE_DELAY_MS) : null;
      }
      void drain();
    },
    [drain, flush],
  );

  const saveField = useCallback(
    <TKey extends keyof AgentFormState>(key: TKey, value: AgentFormState[TKey]) => {
      if (!agentId) return;

      if (key === 'avatarUri') {
        if (typeof value === 'string' && value) {
          // A photo, a preset and an emoji supersede one another, including on retry.
          schedule('avatar', () => setAgentAvatar(agentId, value));
        }
      } else if (key === 'avatar') {
        if (typeof value === 'string') {
          const parsed = parseAgentAvatar(value);
          if (parsed.kind === 'cherryIp') {
            const spec = parseCherryIpAvatarSpec(parsed.value);
            if (spec) {
              schedule(key, () =>
                setAgentAvatar(agentId, { preset: spec.outfit, color: spec.color }),
              );
            }
          } else if (parsed.kind === 'emoji') {
            schedule(key, () => setAgentAvatar(agentId, { emoji: parsed.value }));
          }
        }
      } else if (key === 'name' && typeof value === 'string') {
        const name = value.trim();
        schedule(key, name ? () => updateAgent(agentId, { name }) : null, true);
      } else {
        schedule(key, () => updateAgent(agentId, { [key]: value }), key === 'instructions');
      }
    },
    [agentId, schedule, setAgentAvatar, updateAgent],
  );

  const saveToolBindings = useCallback(
    (bindings: WriteAgentToolBinding[]) => {
      if (agentId) {
        schedule('toolBindings', () => replaceAgentToolBindings(agentId, bindings));
      }
    },
    [agentId, replaceAgentToolBindings, schedule],
  );

  const saveSkillBindings = useCallback(
    (updates: readonly AgentSkillUpdate[]) => {
      if (!agentId) return;
      for (const update of updates) pendingSkillUpdates.current.set(update.skillId, update);
      setSkillBindingUpdates((current) => {
        const next = new Map(current);
        for (const update of updates) next.set(update.skillId, update);
        return next;
      });
      schedule('skillBindings', async () => {
        const batch = [...pendingSkillUpdates.current.values()];
        pendingSkillUpdates.current.clear();
        try {
          await replaceAgentSkills(agentId, batch);
          // The mutation waits for query refresh. Retain any newer toggle, even an ABA change.
          setSkillBindingUpdates((current) => {
            const next = new Map(current);
            for (const update of batch) {
              if (next.get(update.skillId) === update) next.delete(update.skillId);
            }
            return next.size === current.size ? current : next;
          });
        } catch (error) {
          for (const update of batch) {
            if (!pendingSkillUpdates.current.has(update.skillId)) {
              pendingSkillUpdates.current.set(update.skillId, update);
            }
          }
          throw error;
        }
      });
    },
    [agentId, replaceAgentSkills, schedule],
  );

  const retry = useCallback(() => {
    for (const [key, save] of failed.current) {
      pending.current.set(key, save);
    }
    failed.current.clear();
    setHasFailedSave(false);
    flush();
  }, [flush]);

  // Route focus comes from the caller because a sheet portal has no route context.
  // Leaving the page or closing the sheet must submit the last keystrokes.
  // Already-started work continues after unmount, including the rest of the queue.
  useEffect(() => {
    if (isFocused) return flush;
  }, [flush, isFocused]);
  useEffect(() => {
    const subscription = observeAppLifecycle({ onInactive: flush });
    return () => subscription.remove();
  }, [flush]);

  return {
    flush,
    hasFailedSave,
    hasUnsavedDefaultSshProfile,
    hasUnsavedDefaultWorkspaceFolder,
    hasUnsavedMemoryEnabled,
    retry,
    saveField,
    saveSkillBindings,
    saveToolBindings,
    skillBindingUpdates,
  };
}
