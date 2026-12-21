import { application } from '@/backend/core/application/Application';
import { ModelService } from '@/backend/data/services/ModelService';

// Execution needs the current registry. Stored labels and list previews can load before it.
export const modelService = new ModelService(async () => {
  if (application.current?.container.has('ProviderRegistryUpdaterService')) {
    await application.get('ProviderRegistryUpdaterService').ensureReady();
  }
});
