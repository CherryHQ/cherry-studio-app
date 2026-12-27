import { Button, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { UniqueModelId } from '@/shared/data/types/model';

import { useVideoPlanner, type PromptProposal } from '../../hooks/useVideoPlanner';
import { PlanningModel } from '../PlanningModel';

export function PromptRefinement({
  text,
  onApply,
}: {
  text: string;
  onApply(prompt: string): void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [model, setModel] = useState<UniqueModelId>();
  const [proposal, setProposal] = useState<PromptProposal>();
  const planner = useVideoPlanner(expanded, model);
  const idea = text.trim();
  function close() {
    planner.cancel();
    setProposal(undefined);
    setExpanded(false);
  }
  if (!expanded)
    return (
      <Button variant="secondary" size="sm" onPress={() => setExpanded(true)} testID="video-refine">
        <Button.Label>{t('videoStudio.refine')}</Button.Label>
      </Button>
    );
  // The user may have continued typing while a proposal was in flight.
  const suggestion = proposal?.idea === idea ? proposal.prompt : undefined;
  return (
    <ContentStack gap="item">
      {suggestion ? (
        <Typography.Body selectable>{suggestion}</Typography.Body>
      ) : planner.isRunning ? (
        <Typography.Description>{t('chat.branch.answering')}</Typography.Description>
      ) : (
        <PlanningModel planner={planner} onSelect={setModel} />
      )}
      <Inline gap="compact" wrap>
        {suggestion ? (
          <Button
            variant="secondary"
            onPress={() => {
              onApply(suggestion);
              close();
            }}
            testID="video-refine-apply"
          >
            <Button.Label>{t('videoStudio.usePrompt')}</Button.Label>
          </Button>
        ) : !planner.isRunning ? (
          <Button
            variant="secondary"
            disabled={!idea}
            onPress={() => planner.plan(idea, setProposal)}
          >
            <Button.Label>{t('videoStudio.plan')}</Button.Label>
          </Button>
        ) : null}
        <Button variant="ghost" onPress={close}>
          <Button.Label>{t('common.cancel')}</Button.Label>
        </Button>
      </Inline>
    </ContentStack>
  );
}
