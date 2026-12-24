import { lintSingleFile } from '../testHarness';

it.each([
  'src/frontend/hooks/useDesktopConnections.ts',
  'src/frontend/features/settings/provider/ProviderListScreen.tsx',
  'src/frontend/features/settings/DeviceConnectionsScreen/useDesktopPairing.ts',
  'src/frontend/data/providers/catalogChanges.ts',
])('keeps committed refreshes in the data layer for %s', (file) => {
  const diagnostics = lintSingleFile(
    file,
    `
    client.invalidateQueries();
    client['refetchQueries']();
    client.prefetchQuery();
    failedQuery.refetch();
  `,
  );
  const violations = diagnostics.filter(
    ({ ruleId }) => ruleId === 'cherry-boundaries/no-manual-catalog-refresh',
  );
  expect(violations).toHaveLength(file.includes('/data/') ? 0 : 2);
});
