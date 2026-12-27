import { Button, ContentState, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline, ScrollPage } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useVideoReviews } from '@/frontend/data/videos';
import { useI18n } from '@/frontend/i18n';
import type { VideoReview } from '@/shared/contracts/videos';
import { videoPrompt } from '@/shared/data/types/video';

import { describeOptions, seconds } from '../../utils/recipe';
import { candidate, type Candidate, type Proposal, type Reviewed } from '../../utils/submission';
import { videoError } from '../../utils/taskState';
import { AssetPoster } from '../AssetPoster';

function ReviewItem({
  order,
  item,
  index,
}: {
  order: Candidate;
  item: VideoReview;
  index: number;
}) {
  const { t, format } = useI18n();
  const { request } = order;
  const heading = [
    format.number(index + 1),
    t(`videoStudio.mode.${request.mode}`),
    describeOptions(t, format, request),
  ].join(' · ');
  if (!item.ok)
    return <ContentState.Error title={heading} description={videoError(t, item.code)} />;
  const { destination } = item;
  return (
    <ContentStack gap="compact">
      <Section title={heading}>
        <Section.Item
          label={[destination.provider, destination.model].join(' · ')}
          description={[destination.origin, destination.account].join('\n')}
        />
        <Section.Item
          label={t('painting.focus.info.prompt')}
          description={<Typography.Body selectable>{videoPrompt(request)}</Typography.Body>}
        />
        {request.inputs.some((input) => input.role === 'sourceVideo') ? (
          <Section.Item
            label={t('videoStudio.role.sourceVideo')}
            description={t('videoStudio.wholeSource')}
          />
        ) : null}
        {item.files.map((file, i) => {
          const details = [
            file.mime,
            format.number(file.size / 1e6, {
              style: 'unit',
              unit: 'megabyte',
              maximumFractionDigits: 2,
            }),
            file.seconds !== undefined ? seconds(format, file.seconds) : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <Section.Item key={request.inputs[i].role + file.fileId}>
              <Inline gap="compact">
                <ContentStack size="remaining">
                  <Typography.Compact emphasis="medium">
                    {t(`videoStudio.role.${request.inputs[i].role}`)}
                  </Typography.Compact>
                  <Typography.Body selectable>{file.name}</Typography.Body>
                  <Typography.Caption>{details}</Typography.Caption>
                </ContentStack>
                {file.mime.startsWith('audio/') ? null : <AssetPoster fileId={file.fileId} />}
              </Inline>
            </Section.Item>
          );
        })}
      </Section>
    </ContentStack>
  );
}

export function ReviewSubmission({
  proposals,
  onConfirm,
  busy,
}: {
  proposals: Proposal[];
  onConfirm: (orders: Reviewed[]) => Promise<boolean>;
  busy: boolean;
}) {
  const { t, format } = useI18n();

  const [orders, setOrders] = useState(() => proposals.map(candidate));
  const { checks, refresh } = useVideoReviews(orders);
  const reviewed = orders.flatMap((order, index) => {
    const review = checks?.[index];
    return review?.ok ? [{ ...order, review }] : [];
  });
  const canSubmit = reviewed.length > 0 && reviewed.length === orders.length;
  return (
    <ScrollPage gap="group" testID="video-review">
      <ContentStack gap="compact">
        <Typography.Heading>
          {[t('videoStudio.quantity'), format.number(orders.length)].join(' · ')}
        </Typography.Heading>
        <Typography.Body>{t('videoStudio.cost')}</Typography.Body>
        <Typography.Description>{t('videoStudio.billing')}</Typography.Description>
        {proposals.length === 1 ? (
          <Inline gap="tight" wrap>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || orders.length === 1}
              onPress={() => setOrders(orders.slice(0, -1))}
            >
              <Button.Label>{t('common.remove')}</Button.Label>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || !checks}
              onPress={() => setOrders([...orders, candidate(proposals[0])])}
            >
              <Button.Label>{t('videoStudio.another')}</Button.Label>
            </Button>
          </Inline>
        ) : null}
      </ContentStack>
      {checks ? (
        orders.map((order, index) => (
          <ReviewItem key={order.intentId} order={order} item={checks[index]} index={index} />
        ))
      ) : (
        <ContentState.Loading />
      )}
      {checks && !canSubmit ? (
        <Button variant="secondary" onPress={() => void refresh()}>
          <Button.Label>{t('common.retry')}</Button.Label>
        </Button>
      ) : null}
      <Button
        testID="video-confirm"
        disabled={busy || !canSubmit}
        loading={busy}
        onPress={async () => {
          if (!(await onConfirm(reviewed))) void refresh();
        }}
      >
        <Button.Label>
          {[t('videoStudio.confirm'), format.number(orders.length)].join(' × ')}
        </Button.Label>
      </Button>
    </ScrollPage>
  );
}
