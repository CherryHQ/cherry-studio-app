import { extensionRegistry } from '@cherrystudio/ai-core/provider';

import { extensions } from './definitions';

export function registerProviderExtensions(): void {
  for (const extension of extensions) {
    if (!extensionRegistry.has(extension.config.name)) {
      extensionRegistry.register(extension);
    }
  }
}

registerProviderExtensions();
