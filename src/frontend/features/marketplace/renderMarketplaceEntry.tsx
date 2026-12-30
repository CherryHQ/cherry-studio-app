import { Catalog } from '@cherrystudio/ui/components';

import { SkillMark } from '@/frontend/components/SkillMark';

/** What one catalog entry shows. The section or list around it owns its gutter. */
export type MarketplaceEntry = {
  description?: string;
  domain?: string | null;
  emoji?: string;
  githubRepoUrl?: string | null;
  icon?: string | null;
  key: string;
  kind: 'skill' | 'template';
  onPress(): void;
  sourceUrl?: string | null;
  testID?: string;
  title: string;
};

/** Project a resolved domain entry into either catalog layout. */
export function renderMarketplaceEntry(entry: MarketplaceEntry, isCard: boolean) {
  return (
    <Catalog.Entry
      description={entry.description}
      icon={
        entry.kind === 'skill' ? (
          <SkillMark
            domain={entry.domain}
            githubRepoUrl={entry.githubRepoUrl}
            icon={entry.icon}
            sourceUrl={entry.sourceUrl}
          />
        ) : (
          <Catalog.Mark emoji={entry.emoji} name={entry.title} />
        )
      }
      isCard={isCard}
      onPress={entry.onPress}
      testID={entry.testID}
      title={entry.title}
    />
  );
}
