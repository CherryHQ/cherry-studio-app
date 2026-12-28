import { useToast } from '@cherrystudio/ui/components';
import { useCallback, useRef, useState } from 'react';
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
  const [detailOpen, setDetailOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isPreparingControls, setIsPreparingControls] = useState(false);
  const openPickerAfterDetailRef = useRef(false);
  const agentId = agent?.id;

  const handleNewChat = useCallback(() => {
    navigation?.startNewChat(agentId);
  }, [agentId, navigation]);

  const handleAgentPress = useCallback(() => {
    Keyboard.dismiss();
    if (agent) setDetailOpen(true);
    else if (navigation) setPickerOpen(true);
  }, [agent, navigation]);

  const handleAgentSwitch = useCallback(() => {
    Keyboard.dismiss();
    setPickerOpen(true);
  }, []);

  const handleSwitchFromDetail = useCallback(() => {
    openPickerAfterDetailRef.current = true;
    setDetailOpen(false);
  }, []);

  const handleDetailClosed = useCallback(() => {
    if (!openPickerAfterDetailRef.current) return;
    openPickerAfterDetailRef.current = false;
    setPickerOpen(true);
  }, []);

  const closeDetail = useCallback(() => setDetailOpen(false), []);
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
    detailOpen,
    handleAgentPress,
    handleAgentSwitch,
    handleDetailClosed,
    handleNewChat,
    handlePrepareControls,
    handleSwitchFromDetail,
    isPreparingControls,
    pickerOpen,
  };
}
