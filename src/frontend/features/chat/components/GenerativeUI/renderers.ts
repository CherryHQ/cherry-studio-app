import type { ComponentRenderer } from '@openuidev/react-lang';
import type { z } from 'zod';

import type { cardComponents, GenerativeComponent } from '@/shared/data/types/generativeUI';

export type CardRenderer<K extends GenerativeComponent> = ComponentRenderer<
  z.infer<(typeof cardComponents)[K]['props']>
>;

export type CardRenderers = { [K in GenerativeComponent]: CardRenderer<K> };
