import * as z from 'zod';

import { UniqueModelIdSchema } from '@/shared/data/types/model';
import { APP_LANGUAGES } from '@/shared/utils/languages';

// Text only. References, filenames and board state never cross this boundary.
export const VideoIdeaSchema = z.strictObject({
  modelId: UniqueModelIdSchema,
  idea: z.string().trim().min(1),
  language: z.enum(APP_LANGUAGES.map((language) => language.value)),
});
export interface VideoPlanningModule {
  plan(input: z.infer<typeof VideoIdeaSchema>, signal: AbortSignal): Promise<string>;
}
