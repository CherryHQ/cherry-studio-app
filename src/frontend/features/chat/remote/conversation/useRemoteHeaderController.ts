import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';

import type { AgentSummary } from '@/frontend/appShell/conversation';
import type { RemoteConversationSnapshot } from '@/frontend/appShell/conversation/remote';
import { useI18n } from '@/frontend/i18n';

import type { useRemoteChatNavigation } from '../useRemoteChatNavigation';

/**
 * Co-located controller hook for `RemoteHeader`: manages agent detail/picker sheet transitions
 * and ACP control preparation state outside the header view component.
 */
export function useRemoteHeaderController({
  agent,
  navigation,
  prepareControls,
}: {
  agent?: AgentSummary;
  navigation?: ReturnType<typeof useRemoteChatNavigation>;
  prepareControls?: RemoteConversationSnapshot['actions']['prepareControls'];
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [detailState, setDetailState] = useState<'closed' | 'open' | 'closing'>('closed');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isPreparingControls, setIsPreparingControls] = useState(false);
  const agentId = agent?.id;
  if (!agent && detailState !== 'closed') {
    setDetailState('closed');
  }

  const handleNewChat = useCallback(() => {
    navigation?.startNewChat(agentId);
  }, [agentId, navigation]);

  const handleAgentPress = useCallback(() => {
    Keyboard.dismiss();
    if (agent) setDetailState('open');
    else if (navigation) setPickerOpen(true);
  }, [agent, navigation]);

  const handleAgentSwitch = useCallback(() => {
    Keyboard.dismiss();
    setPickerOpen(true);
  }, []);

  const closeDetail = useCallback(
    () => setDetailState((current) => (current === 'open' ? 'closing' : current)),
    [],
  );
  const handleDetailClosed = useCallback(
    () => setDetailState((current) => (current === 'closing' ? 'closed' : current)),
    [],
  );
  const closePicker = useCallback(() => setPickerOpen(false), []);

  const handlePrepareControls = useCallback(async () => {
    if (!prepareControls || prepareControls.availability.state !== 'enabled') return;
    setIsPreparingControls(true);
    try {
      const result = await prepareControls.execute(undefined);
      if (result.state === 'rejected' || result.state === 'interrupted') {
        toast.show({ label: t('remoteAgent.controls.updateFailed'), variant: 'danger' });
      }
    } finally {
      setIsPreparingControls(false);
    }
  }, [prepareControls, t, toast]);

  return {
    closeDetail,
    closePicker,
    detailMounted: detailState !== 'closed',
    detailOpen: detailState === 'open',
    handleAgentPress,
    handleAgentSwitch,
    handleDetailClosed,
    handleNewChat,
    handlePrepareControls,
    isPreparingControls,
    pickerOpen,
  };
}
