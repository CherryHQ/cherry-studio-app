import { createLibrary, defineComponent } from '@openuidev/lang-core';

import {
  cardDefinitions,
  cardExtensions,
  cardRoot,
  type GenerativeComponent,
} from '@/shared/data/types/generativeUI';

// The prompt and native renderer share positional schemas without loading UI code in the backend.
export function cardLibraryDefinition<R>(render: (name: GenerativeComponent) => R) {
  return {
    root: cardRoot,
    components: [...cardDefinitions.values()].map(({ name, props, description }) =>
      defineComponent<typeof props, R>({ name, props, description, component: render(name) }),
    ),
    ...cardExtensions,
  };
}
export const catalog = createLibrary(cardLibraryDefinition(() => null));
