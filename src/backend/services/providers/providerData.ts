import { application } from '@/backend/core/application/Application';
import { ProviderService } from '@/backend/data/services/ProviderService';

// The first list must see installed presets refreshed by the current host.
export const providerService = new ProviderService(() =>
  application.get('ProviderCatalogRuntime').ensureReady(),
);
