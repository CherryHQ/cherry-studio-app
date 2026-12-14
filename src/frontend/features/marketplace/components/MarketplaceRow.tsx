import { TactilePressable, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';

import { MarketplaceIcon } from './MarketplaceIcon';

/** What one catalog entry shows. The section or list around it owns its gutter. */
export type MarketplaceEntry = {
  description?: string;
  emoji?: string;
  key: string;
  kind: 'skill' | 'template';
  onPress(): void;
  testID?: string;
  title: string;
};

/** One catalog entry: card in multi-column wide grids, or flat list row on phones. */
export function MarketplaceRow({
  entry,
  isCard = false,
}: {
  entry: MarketplaceEntry;
  isCard?: boolean;
}) {
  return (
    <TactilePressable
      accessibilityHint={entry.description}
      accessibilityLabel={entry.title}
      accessibilityRole="link"
      className={isCard ? 'active:opacity-80' : 'active:opacity-60'}
      contentClassName={
        isCard
          ? 'bg-card border-border-subtle flex-row items-center gap-3.5 rounded-2xl border px-3.5 py-3'
          : 'flex-row items-center gap-4 py-3'
      }
      onPress={entry.onPress}
      testID={entry.testID}
    >
      {entry.kind === 'skill' ? (
        <MarketplaceIcon kind="skill" />
      ) : (
        <MarketplaceIcon emoji={entry.emoji} kind="template" name={entry.title} />
      )}
      <ContentStack gap="detail" size="remaining">
        <Typography.Body emphasis="medium" numberOfLines={1}>
          {entry.title}
        </Typography.Body>
        {entry.description ? (
          <Typography.Description numberOfLines={1}>{entry.description}</Typography.Description>
        ) : null}
      </ContentStack>
    </TactilePressable>
  );
}
