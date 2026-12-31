import { Button, FormPage, Section, Tabs, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';

import { useComposerActions, useComposerDraftSelector } from '@/frontend/components/Composer';
import { useDictation, useDictationAvailability } from '@/frontend/components/Composer/dictation';
import { useI18n } from '@/frontend/i18n';

import { useAssetImport } from '../../hooks/useAssetImport';
import type { useStudioDialogue } from '../../hooks/useStudioDialogue';
import { useVideoPlanner } from '../../hooks/useVideoPlanner';
import { AssetPoster } from '../AssetPoster';
import { PlanningModel } from '../PlanningModel';

function VoiceAction({ voice }: { voice: ReturnType<typeof useDictation> }) {
  const { t } = useI18n();
  const available = useDictationAvailability();
  const router = useRouter();
  if (voice.state === 'idle')
    return (
      <Button
        size="sm"
        variant="secondary"
        onPress={() => (available ? void voice.start() : router.push('/settings/voice'))}
      >
        <Button.Label>{t('voice.dictation.start')}</Button.Label>
      </Button>
    );
  return (
    <Inline gap="tight" wrap>
      {voice.state === 'listening' ? (
        <Button size="sm" onPress={voice.stop}>
          <Button.Label>{t('voice.dictation.stop')}</Button.Label>
        </Button>
      ) : (
        <Typography.Caption>
          {t(
            voice.state === 'starting'
              ? 'chat.backgroundReply.preparing'
              : 'voice.dictation.transcribing',
          )}
        </Typography.Caption>
      )}
      <Button size="sm" variant="ghost" onPress={voice.cancel}>
        <Button.Label>{t('voice.dictation.cancel')}</Button.Label>
      </Button>
    </Inline>
  );
}

export function DialogueComposer({
  dialogue,
  onUse,
  onChoose,
  onPreview,
  children,
}: {
  dialogue: ReturnType<typeof useStudioDialogue>;
  onUse(idea: string, prompt: string, edit: boolean): void;
  onChoose(): void;
  onPreview(index: number): void;
  children: ReactNode;
}) {
  const { t, format } = useI18n();
  const { editDraft } = useComposerActions();
  const draft = useComposerDraftSelector((text) => text);
  const voice = useDictation();
  const { pick, busy: importing } = useAssetImport(dialogue.attach);
  const { proposal, setProposal, assets, assistant, setAssistant, modelId, setModelId } = dialogue;
  const planner = useVideoPlanner(assistant, modelId);
  const busy = planner.isRunning || importing || voice.state !== 'idle';
  const idea = draft.trim();
  function send() {
    if (!assistant) return onUse(idea, idea, true);
    planner.plan(idea, setProposal);
  }
  return (
    <FormPage>
      {proposal ? (
        <ContentStack gap="item">
          <Typography.Description selectable>{proposal.idea}</Typography.Description>
          <Typography.Heading>{t('videoStudio.planTitle')}</Typography.Heading>
          <FormPage.TextArea
            value={proposal.prompt}
            accessibilityLabel={t('painting.focus.info.prompt')}
            onChangeText={(prompt) => setProposal({ ...proposal, prompt })}
          />
          <Button
            disabled={!proposal.prompt.trim()}
            onPress={() => onUse(proposal.idea, proposal.prompt, true)}
          >
            <Button.Label>{t('videoStudio.adjust')}</Button.Label>
          </Button>
          <Button
            variant="secondary"
            disabled={!proposal.prompt.trim()}
            onPress={() => onUse(proposal.idea, proposal.prompt, false)}
          >
            <Button.Label>{t('videoStudio.place')}</Button.Label>
          </Button>
          <Button variant="ghost" onPress={() => setProposal(undefined)}>
            <Button.Label>{t('common.back')}</Button.Label>
          </Button>
        </ContentStack>
      ) : planner.isRunning ? (
        <ContentStack gap="compact">
          <Typography.Body>{draft}</Typography.Body>
          <Typography.Description>{t('chat.branch.answering')}</Typography.Description>
          <Button variant="secondary" onPress={() => planner.cancel()}>
            <Button.Label>{t('common.cancel')}</Button.Label>
          </Button>
        </ContentStack>
      ) : (
        <>
          <Tabs
            value={assistant ? 'assistant' : 'direct'}
            onValueChange={(mode) => setAssistant(mode === 'assistant')}
            items={[
              { value: 'direct', label: t('videoStudio.direct') },
              { value: 'assistant', label: t('chat.quote.assistant') },
            ]}
          />
          {assistant ? <PlanningModel planner={planner} onSelect={setModelId} /> : null}
          <FormPage.TextArea
            value={draft}
            onChangeText={editDraft}
            placeholder={t('videoStudio.idea')}
            accessibilityLabel={t('videoStudio.idea')}
            testID="video-idea"
          />
          <Inline gap="tight" wrap>
            <VoiceAction voice={voice} />
            <Button variant="secondary" size="sm" disabled={busy} onPress={onChoose}>
              <Button.Label>{t('videoStudio.assets')}</Button.Label>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onPress={() => void pick('photos')}
            >
              <Button.Label>{t('settings.chatBackground.choose')}</Button.Label>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onPress={() => void pick('files')}
            >
              <Button.Label>{t('videoStudio.pickFiles')}</Button.Label>
            </Button>
          </Inline>
          <Button
            disabled={busy || (!idea && (assistant || !assets.length))}
            onPress={send}
            testID="video-idea-submit"
          >
            <Button.Label>{t(assistant ? 'videoStudio.plan' : 'videoStudio.adjust')}</Button.Label>
          </Button>
          {!idea && !assets.length && !busy ? (
            <Section title={t('videoStudio.inspiration')}>
              {(['coast', 'product'] as const).map((key) => (
                <Section.Item
                  key={key}
                  label={t(`videoStudio.template.${key}`)}
                  description={t('painting.templates.use')}
                  onPress={() => editDraft(t(`videoStudio.template.${key}`))}
                  showChevron
                />
              ))}
            </Section>
          ) : null}
        </>
      )}
      {assets.length ? (
        <Section title={t('videoStudio.input')}>
          {assets.map((asset, i) => (
            <Section.Item key={asset.fileId}>
              <Inline gap="compact">
                <ContentStack size="remaining">
                  <AssetPoster fileId={asset.fileId} />
                </ContentStack>
                <Button size="sm" variant="ghost" onPress={() => onPreview(i)} disabled={busy}>
                  <Button.Label>
                    {[t('videoStudio.assets'), format.number(i + 1)].join(' ')}
                  </Button.Label>
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onPress={() => dialogue.remove(asset.fileId)}
                >
                  <Button.Label>{t('common.remove')}</Button.Label>
                </Button>
              </Inline>
            </Section.Item>
          ))}
        </Section>
      ) : null}
      {children}
    </FormPage>
  );
}
