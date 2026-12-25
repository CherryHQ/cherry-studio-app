import { Catalog, type CatalogListProps } from '@cherrystudio/ui/components';

import { useRootNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';

import { type MarketplaceEntry, renderMarketplaceEntry } from '../../renderMarketplaceEntry';

type MarketplaceListProps = Omit<
  CatalogListProps<MarketplaceEntry>,
  'bottomClearance' | 'renderEntry'
>;

export function MarketplaceList(props: MarketplaceListProps) {
  const dockClearance = useRootNavigationDockClearance();
  return (
    <Catalog.List {...props} bottomClearance={dockClearance} renderEntry={renderMarketplaceEntry} />
  );
}
