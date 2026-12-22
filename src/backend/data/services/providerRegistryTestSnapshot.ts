import { readFileSync } from 'node:fs';

/** Test-only catalog fixture. Never import this helper from application code. */
import {
  getMobileRegistryLoader,
  type MobileRegistryLoader,
} from '@/backend/data/services/MobileRegistryLoader';

function readRegistryFixtureJson(specifier: string): unknown {
  return JSON.parse(readFileSync(require.resolve(specifier), 'utf8'));
}

export const providerRegistryTestFixtures: { models: unknown; providerModels: unknown } = {
  models: readRegistryFixtureJson('@cherrystudio/provider-registry/data/models.json'),
  providerModels: readRegistryFixtureJson(
    '@cherrystudio/provider-registry/data/provider-models.json',
  ),
};

export const providerRegistryTestSnapshot = getMobileRegistryLoader().parseRemoteSnapshot(
  providerRegistryTestFixtures,
);

export function installProviderRegistryTestSnapshot(
  loader: MobileRegistryLoader = getMobileRegistryLoader(),
): void {
  loader.installRemoteSnapshot(providerRegistryTestSnapshot);
}
