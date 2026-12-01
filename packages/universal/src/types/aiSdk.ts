import {
  objectValues,
  REASONING_EFFORT,
  type ReasoningEffort,
} from '@cherrystudio/provider-registry';
import * as z from 'zod';

export type ReasoningEffortOption = Exclude<ReasoningEffort, 'ultra'> | 'default';

export const ReasoningEffortOptionSchema = z.enum([
  'default',
  ...objectValues(REASONING_EFFORT).filter((effort) => effort !== 'ultra'),
]);
