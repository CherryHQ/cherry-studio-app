import { useAlert, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';

import { useComposerActions } from '@/frontend/components/Composer';
import { useBackendModule } from '@/frontend/data';
import { useDictationSetup } from '@/frontend/hooks/useDictationSetup';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import { VoiceError, type DictationSession } from '@/shared/contracts/voice';
import { appendUtterance } from '@/shared/utils/dictationText';

export type DictationState = 'idle' | 'starting' | 'listening' | 'finishing';

type ActiveDictation = {
  controller: AbortController;
  session?: DictationSession;
  /** User edits and sending hand the draft back even when its text matches an earlier result. */
  ownsDraft: boolean;
  /** Only explicit user cancellation reverts appended dictation text back to the pre-dictation draft. */
  revertDraftOnAbort: boolean;
};

/**
 * Dictates into the composer draft: recognized text follows what was already typed and is
 * updated live. Explicit cancellation restores the draft as it was; unexpected interruptions keep
 * already-transcribed text in the draft so speech is not lost; nothing is sent automatically.
 *
 * Dictation owns only the text it appended. Typing or sending meanwhile hands the draft back to
 * the user and cancels the session, so nothing more is captured or written.
 */
export function useDictation() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { alert } = useAlert();
  const voice = useBackendModule('voice');
  const permissions = useBackendModule('permissions');
  const showDictationSetup = useDictationSetup();
  const router = useRouter();
  const { getState, setDraft, subscribeDraftEdits } = useComposerActions();
  const active = useRef<ActiveDictation | null>(null);
  const [state, setState] = useState<DictationState>('idle');
  const level = useSharedValue(0);

  useFocusEffect(
    useCallback(() => {
      const unsubscribe = subscribeDraftEdits(() => {
        const owner = active.current;
        if (!owner) return;
        owner.ownsDraft = false;
        owner.controller.abort();
      });
      return () => {
        unsubscribe();
        active.current?.controller.abort();
      };
    }, [subscribeDraftEdits]),
  );

  const report = useCallback(
    (error: unknown) => {
      if (error instanceof VoiceError && error.code === 'service-not-configured') {
        router.push('/settings/voice');
        return;
      }
      if (error instanceof VoiceError && error.code === 'recognition-not-configured') {
        showDictationSetup('needs-setup');
        return;
      }
      if (error instanceof VoiceError && error.code === 'permission-blocked') {
        alert.confirm({
          title: t('settings.permissions.accessRequired'),
          description: t('voice.error.permissionDenied'),
          confirmLabel: t('settings.permissions.openSystemSettings'),
          onConfirm: () =>
            permissions.openSystemSettings().catch(() => {
              toast.show({ label: t('settings.permissions.actionFailed'), variant: 'danger' });
            }),
        });
        return;
      }
      toast.show({ label: t(voiceErrorLabelKey(error)), variant: 'danger' });
    },
    [alert, permissions, router, showDictationSetup, t, toast],
  );

  const start = useCallback(async () => {
    if (active.current) return;
    const controller = new AbortController();
    const base = getState().draft;
    const owner: ActiveDictation = { controller, ownsDraft: true, revertDraftOnAbort: false };
    active.current = owner;
    let written = base;
    const write = (next: string) => {
      if (!owner.ownsDraft) return;
      const expected = written;
      written = next;
      setDraft((current) => (owner.ownsDraft && current === expected ? next : current));
    };
    setState('starting');
    try {
      owner.session = await voice.startDictation({
        signal: controller.signal,
        onText: (text) => {
          if (!controller.signal.aborted) write(appendUtterance(base, text));
        },
        onLevel: (nextLevel) => {
          if (active.current === owner && !controller.signal.aborted) level.set(nextLevel);
        },
        onTranscribing: () => {
          if (!controller.signal.aborted) setState('finishing');
        },
      });
      if (!controller.signal.aborted) {
        setState('listening');
        haptics.light();
      }
      const text = await owner.session.result;
      controller.signal.throwIfAborted();
      write(appendUtterance(base, text));
    } catch (error) {
      if (owner.revertDraftOnAbort) {
        write(base);
      } else if (!controller.signal.aborted) {
        if (written !== base) {
          toast.show({ label: t('voice.dictation.interruptedKeptDraft') });
        } else {
          report(error);
        }
      }
    } finally {
      if (active.current === owner) {
        active.current = null;
        setState('idle');
        level.set(0);
      }
    }
  }, [getState, level, report, setDraft, t, toast, voice]);

  const stop = useCallback(() => {
    const session = active.current?.session;
    if (!session) return;
    setState('finishing');
    session.stop();
  }, []);

  const cancel = useCallback(() => {
    const owner = active.current;
    if (!owner) return;
    owner.revertDraftOnAbort = true;
    owner.controller.abort();
  }, []);

  return useMemo(
    () => ({ state, level, start, stop, cancel }),
    [cancel, level, start, state, stop],
  );
}
