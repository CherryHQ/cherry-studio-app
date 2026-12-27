import {
  Button,
  FormPage,
  Section,
  Tabs,
  Typography,
  useAlert,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';

import { useComposerActions, useComposerDraftSelector } from '@/frontend/components/Composer';
import { useDictation, useDictationAvailability } from '@/frontend/components/Composer/dictation';
import { ModelPickerDrawer, useSelectedModelItem } from '@/frontend/components/ModelPicker';
import { useBackendModule, usePreference } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';

import { useAssetImport } from '../../hooks/useAssetImport';
import type { useStudioDialogue } from '../../hooks/useStudioDialogue';
import { AssetPoster } from '../AssetPoster';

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
  const { t, locale, format } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { editDraft } = useComposerActions();
  const draft = useComposerDraftSelector((text) => text);
  const voice = useDictation();
  const { pick, busy: importing } = useAssetImport(dialogue.attach);
  const { proposal, setProposal, assets, assistant, setAssistant, modelId, setModelId } = dialogue;
  const planner = useBackendModule('videoPlanning');
  const [preferred] = usePreference('agent.default_model_id');
  const { item } = useSelectedModelItem({
    modelId: modelId ?? preferred,
    purpose: 'videoPlanning',
    enabled: assistant,
  });
  const [models, setModels] = useState(false);
  const action = useAsyncAction({ mode: 'drop' });
  const busy = action.isRunning || importing || voice.state !== 'idle';
  const idea = draft.trim();
  const provider = item
    ? [item.provider.name, item.model.name].join(' · ')
    : t('modelPicker.title');
  function send() {
    if (!assistant) return onUse(idea, idea, true);
    if (!item) return setModels(true);
    alert.confirm({
      title: t('videoStudio.plan'),
      description: [provider, t('videoStudio.planningCost'), idea].join('\n\n'),
      confirmLabel: t('videoStudio.plan'),
      onConfirm: async () => {
        const result = await action.run(({ signal }) =>
          planner.plan({ idea, modelId: item.modelId, language: locale }, signal),
        );
        if (result.status === 'completed') setProposal({ idea, prompt: result.value });
        else if (result.status === 'failed')
          toast.show({ label: t('videoStudio.planError'), variant: 'danger' });
      },
    });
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
      ) : action.isRunning ? (
        <ContentStack gap="compact">
          <Typography.Body>{draft}</Typography.Body>
          <Typography.Description>{t('chat.branch.answering')}</Typography.Description>
          <Button variant="secondary" onPress={() => action.cancel()}>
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
          {assistant ? (
            <Section>
              <Section.Item
                label={provider}
                description={t('videoStudio.planningCost')}
                onPress={() => setModels(true)}
                showChevron
              />
            </Section>
          ) : null}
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
      {models ? (
        <ModelPickerDrawer
          open
          purpose="videoPlanning"
          selectedModelId={item?.modelId ?? null}
          onClose={() => setModels(false)}
          onSelect={(selected) => {
            setModelId(selected.modelId);
            setModels(false);
          }}
          title={t('modelPicker.title')}
        />
      ) : null}
    </FormPage>
  );
}
