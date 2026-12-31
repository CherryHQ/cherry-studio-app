import { Button, ContentState, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import type { BoardVideo, VideoBoard } from '@/shared/data/types/videoBoard';

import { nodeTitle } from '../../utils/nodeLabels';
import { describeOptions } from '../../utils/recipe';
import { versionsFor } from '../../utils/versions';
import { AssetDetail } from '../AssetDetail';

export function VersionComparison({
  board,
  receipts,
  startId,
  onOpen,
  onClip,
}: {
  board: VideoBoard;
  receipts: ReadonlyMap<string, Creation>;
  startId: string;
  onOpen(node: BoardVideo): void;
  onClip(fileId: string): void;
}) {
  const { t, format } = useI18n();
  const [selected, setSelected] = useState(startId);
  const candidates = versionsFor(board, receipts, startId);
  const current = candidates.find(({ node }) => node.id === selected) ?? candidates[0];
  if (!current) return <ContentState.Empty title={t('filePreview.unavailable')} />;
  const choices = (
    <Section title={t('videoStudio.compare')}>
      {candidates.map(({ node, receipt }) => (
        <Section.Item
          key={node.id}
          label={[nodeTitle(t, board, node), receipt.modelId ?? receipt.providerId].join(' · ')}
          description={[describeOptions(t, format, node.recipe), receipt.prompt]
            .filter(Boolean)
            .join(' · ')}
          trailing={
            <Section.Value>
              {t(node.id === current.node.id ? 'videoStudio.selectedVersion' : 'videoStudio.play')}
            </Section.Value>
          }
          onPress={() => setSelected(node.id)}
        />
      ))}
    </Section>
  );
  // Exactly one player is mounted. Selection is local and never replaces a storyboard clip.
  return (
    <AssetDetail
      key={current.fileId}
      asset={{ media: 'video', fileId: current.fileId }}
      unavailable={choices}
    >
      <ContentStack gap="item">
        {choices}
        <Typography.Body selectable>{current.receipt.prompt}</Typography.Body>
        <Button onPress={() => onClip(current.fileId)} testID="video-compare-add">
          <Button.Label>{t('videoStudio.timeline')}</Button.Label>
        </Button>
        <Button variant="secondary" onPress={() => onOpen(current.node)}>
          <Button.Label>{t('videoStudio.task')}</Button.Label>
        </Button>
      </ContentStack>
    </AssetDetail>
  );
}
