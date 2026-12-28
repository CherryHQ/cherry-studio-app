import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { Catalog } from '@cherrystudio/ui/components';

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

/** Project a resolved domain entry into either catalog layout. */
export function renderMarketplaceEntry(entry: MarketplaceEntry, isCard: boolean) {
  return (
    <Catalog.Entry
      description={entry.description}
      icon={
        entry.kind === 'skill' ? (
          <Catalog.Mark icon={ToolCaseIcon} />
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
