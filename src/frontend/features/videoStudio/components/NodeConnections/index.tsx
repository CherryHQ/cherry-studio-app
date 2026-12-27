import { ContentState, Section, Typography } from '@cherrystudio/ui/components';
import { ScrollPage } from '@cherrystudio/ui/layout';

import { useI18n } from '@/frontend/i18n';
import type { Creation } from '@/shared/data/types/creation';
import type { BoardInput, BoardNode, VideoBoard } from '@/shared/data/types/videoBoard';

import type { StudioPage } from '../../hooks/useStudioNavigation';
import { type Position, rolesFor, textForDraft } from '../../utils/board';
import { mediaForNode } from '../../utils/links';
import { nodeTitle } from '../../utils/nodeLabels';

type LinkPage = Extract<StudioPage, { kind: 'port' | 'connect' }>;
export function NodeConnections({
  page,
  board,
  receipts,
  onConnect,
  onChoose,
  onDetach,
  onEdit,
  onPaint,
}: {
  page: LinkPage;
  board: VideoBoard;
  receipts: ReadonlyMap<string, Creation>;
  onConnect(from: string, to: string | Position, role?: BoardInput['role']): void;
  onChoose(from: string, to: string | Position): void;
  onDetach(index: 'text' | number): void;
  onEdit(node: BoardNode): void;
  onPaint(point: Position, prompt?: string, sourceId?: string): void;
}) {
  const { t } = useI18n();
  const origin = page.kind === 'connect' ? page.from : page.id;
  const node = board.nodes.find((n) => n.id === origin);
  if (!node) return <ContentState.Error title={t('videoStudio.linkError')} />;
  const media = mediaForNode(node, receipts);
  const available = node.kind === 'text' ? !!node.text.trim() : !!media;
  const others = board.nodes.filter((n) => n.id !== node.id);
  const describe = (item: BoardNode) =>
    item.kind === 'text' ? item.text : item.kind === 'video' ? item.recipe.prompt : undefined;
  if (page.kind === 'connect') {
    const target = board.nodes.find((n) => n.id === page.to);
    if (!available || (typeof page.to === 'string' && target?.kind !== 'video'))
      return <ContentState.Error title={t('videoStudio.linkError')} />;
    const video = target?.kind === 'video' ? target : undefined;
    return (
      <ScrollPage gap="group">
        <Typography.Heading>
          {nodeTitle(t, board, node)} →{' '}
          {video ? nodeTitle(t, board, video) : t('videoStudio.addVideo')}
        </Typography.Heading>
        {video?.run ? (
          <Typography.Description>{t('videoStudio.copyRun')}</Typography.Description>
        ) : null}
        {node.kind === 'text' ? (
          <Section title={t('painting.focus.info.prompt')}>
            {video ? (
              <Section.Item
                label={textForDraft(video.recipe, board.nodes) || t('videoStudio.empty')}
              />
            ) : null}
            <Section.Item
              label={node.text}
              description={t('videoStudio.linkText')}
              onPress={() => onConnect(node.id, page.to)}
              showChevron
            />
          </Section>
        ) : media ? (
          <Section title={t('videoStudio.chooseRole')}>
            {rolesFor(media.media).map((role) => {
              const replaced =
                role !== 'referenceImage' &&
                video?.recipe.inputs.find((input) => input.role === role);
              const previous = replaced && board.nodes.find((n) => n.id === replaced.nodeId);
              return (
                <Section.Item
                  key={role}
                  label={t(`videoStudio.role.${role}`)}
                  showChevron
                  description={
                    replaced
                      ? [
                          t('videoStudio.replace'),
                          previous ? nodeTitle(t, board, previous) : replaced.fileId,
                        ].join(' · ')
                      : undefined
                  }
                  onPress={() => onConnect(node.id, page.to, role)}
                />
              );
            })}
          </Section>
        ) : null}
      </ScrollPage>
    );
  }

  if (page.port === 'output') {
    if (!available)
      return (
        <ContentState.Empty
          title={t('videoStudio.linkError')}
          primaryAction={{ children: t('common.edit'), onPress: () => onEdit(node) }}
        />
      );
    return (
      <ScrollPage gap="group">
        <Section title={nodeTitle(t, board, node)}>
          <Section.Item
            label={t('videoStudio.addVideo')}
            onPress={() => onChoose(node.id, page.point ?? { x: node.x + 300, y: node.y })}
            showChevron
          />
          {node.kind === 'text' || media?.media === 'image' ? (
            <Section.Item
              label={t('painting.input.generate')}
              onPress={() =>
                onPaint(
                  page.point ?? { x: node.x + 300, y: node.y },
                  node.kind === 'text' ? node.text : undefined,
                  media?.fileId,
                )
              }
              showChevron
            />
          ) : null}
          {others
            .filter((n) => n.kind === 'video')
            .map((n) => (
              <Section.Item
                key={n.id}
                label={nodeTitle(t, board, n)}
                description={describe(n)}
                onPress={() => onChoose(node.id, n.id)}
                showChevron
              />
            ))}
        </Section>
      </ScrollPage>
    );
  }
  if (node.kind !== 'video')
    return (
      <ContentState.Empty
        title={t('videoStudio.linkError')}
        primaryAction={{
          children: t('videoStudio.output'),
          onPress: () => onChoose(node.id, { x: node.x + 300, y: node.y }),
        }}
      />
    );
  const { recipe } = node;
  return (
    <ScrollPage gap="group">
      {node.run ? (
        <Typography.Description>{t('videoStudio.copyRun')}</Typography.Description>
      ) : null}
      {recipe.inputs.length || recipe.textId ? (
        <Section title={t('videoStudio.disconnect')}>
          {recipe.textId ? (
            <Section.Item
              label={t('painting.focus.info.prompt')}
              description={node.run ? recipe.prompt : textForDraft(recipe, board.nodes)}
              onPress={() => onDetach('text')}
            />
          ) : null}
          {recipe.inputs.map((item, index) => {
            const source = board.nodes.find((n) => n.id === item.nodeId);
            return (
              <Section.Item
                key={`${item.role}:${item.fileId}`}
                label={t(`videoStudio.role.${item.role}`)}
                description={source ? nodeTitle(t, board, source) : item.fileId}
                onPress={() => onDetach(index)}
              />
            );
          })}
        </Section>
      ) : null}
      <Section title={t('videoStudio.input')}>
        <Section.Item label={t('common.edit')} onPress={() => onEdit(node)} showChevron />
        {others
          .filter((n) => (n.kind === 'text' ? n.text.trim() : mediaForNode(n, receipts)))
          .map((n) => (
            <Section.Item
              key={n.id}
              label={nodeTitle(t, board, n)}
              description={describe(n)}
              onPress={() => onChoose(n.id, node.id)}
              showChevron
            />
          ))}
      </Section>
    </ScrollPage>
  );
}
