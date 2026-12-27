import { Button, ContentState, Section, Typography, useAlert } from '@cherrystudio/ui/components';
import { ContentStack, ScrollPage } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import type { useVideoTasks } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import { videoPrompt } from '@/shared/data/types/video';
import { inputKind, type BoardVideo } from '@/shared/data/types/videoBoard';

import type { StudioAsset } from '../../utils/assets';
import { nodeOutput } from '../../utils/board';
import { describeOptions } from '../../utils/recipe';
import { describeTask, taskState } from '../../utils/taskState';
import { AssetDetail } from '../AssetDetail';
import { TaskActions } from '../TaskActions';

export function TakeDetails({
  jobs,
  intentId,
  receipts,
  node,
  loading,
  onLocate,
  onCopy,
  onPreview,
  onRefresh,
  siblings,
  children,
}: {
  jobs: ReturnType<typeof useVideoTasks>;
  intentId: string;
  receipts: ReadonlyMap<string, Creation>;
  node?: BoardVideo;
  loading: boolean;
  onLocate?: () => void;
  onCopy?: () => void;
  onPreview(asset: StudioAsset): void;
  onRefresh(): void;
  siblings?: ReactNode;
  children?: (asset: StudioAsset) => ReactNode;
}) {
  const { t, format } = useI18n();
  const { alert } = useAlert();
  const task = jobs.tasks.get(intentId);
  const receipt = receipts.get(intentId);
  const phase = taskState(task, receipt);
  const recipe = task?.request ?? node?.recipe;
  const prompt = task ? videoPrompt(task.request) : (receipt?.prompt ?? node?.recipe.prompt);
  const completed = receipt?.kind === 'video' ? receipt.files.output : [];
  const partial = task?.checkpoint?.phase === 'downloading' ? task.checkpoint.files : [];
  const files = completed.length ? completed : partial;
  const selected = node ? nodeOutput(node, receipts) : completed[0];
  const asset: StudioAsset | undefined = selected
    ? { media: 'video', fileId: selected, creationId: intentId }
    : undefined;
  if (loading && !receipt && !task) return <ContentState.Loading />;
  const copy = () => {
    if (!onCopy) return;
    if (phase === 'uncertain' || phase === 'missing')
      alert.confirm({
        title: t('videoStudio.copyRun'),
        description: t('videoStudio.unknownHint'),
        confirmLabel: t('videoStudio.copyRun'),
        onConfirm: onCopy,
      });
    else onCopy();
  };
  const content = (
    <ContentStack gap="group">
      <Typography.Heading>{describeTask(t, format, task, receipt)}</Typography.Heading>
      {task && !receipt ? <TaskActions jobs={jobs} task={task} /> : null}
      {files.some((id) => id !== selected) ? (
        <Section title={t('videoStudio.output')}>
          {files.map((id, index) =>
            id === selected ? null : (
              <Section.Item
                key={id}
                label={[t('videoStudio.output'), format.number(index + 1)].join(' ')}
                onPress={() => onPreview({ fileId: id, media: 'video', creationId: receipt?.id })}
                showChevron
              />
            ),
          )}
        </Section>
      ) : null}
      {recipe ? (
        <Section>
          <Section.Item
            label={recipe.uniqueModelId ?? t('videoStudio.issue.model')}
            description={[
              t(`videoStudio.mode.${recipe.mode}`),
              describeOptions(t, format, recipe),
            ].join(' · ')}
          />
          {!asset && prompt ? (
            <Section.Item
              label={t('painting.focus.info.prompt')}
              description={<Typography.Body selectable>{prompt}</Typography.Body>}
            />
          ) : null}
          {recipe.inputs.map((input) => (
            <Section.Item
              key={input.role + input.fileId}
              label={t(`videoStudio.role.${input.role}`)}
              onPress={() => onPreview({ fileId: input.fileId, media: inputKind(input.role) })}
              showChevron
            />
          ))}
        </Section>
      ) : null}
      {phase === 'missing' || phase === 'recorded' ? (
        <Button variant="secondary" onPress={onRefresh}>
          <Button.Label>{t('videoStudio.refresh')}</Button.Label>
        </Button>
      ) : null}
      {onLocate ? (
        <Button variant="secondary" onPress={onLocate}>
          <Button.Label>{t(node ? 'videoStudio.locate' : 'videoStudio.place')}</Button.Label>
        </Button>
      ) : null}
      {onCopy ? (
        <Button variant="secondary" onPress={copy}>
          <Button.Label>{t('videoStudio.copyRun')}</Button.Label>
        </Button>
      ) : null}
      {asset ? children?.(asset) : null}
      {siblings}
    </ContentStack>
  );
  return asset ? (
    <AssetDetail onFrame={onPreview} key={asset.fileId} asset={asset} unavailable={content}>
      {content}
    </AssetDetail>
  ) : (
    <ScrollPage gap="group">{content}</ScrollPage>
  );
}
