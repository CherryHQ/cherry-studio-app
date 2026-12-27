import * as z from 'zod';

import { type Protocol, running } from './protocol';

// Gemini Omni returns a Files API resource. Only extract the resource name; build every
// authenticated request against the user's configured origin, including the media download.
const interaction = z.object({
  status: z.string(),
  steps: z
    .array(
      z.object({
        type: z.string(),
        content: z
          .array(z.object({ type: z.string().optional(), uri: z.string().optional() }))
          .optional(),
      }),
    )
    .optional(),
});

function part(source: string) {
  const comma = source.indexOf(',');
  if (!source.startsWith('data:') || comma < 0) throw new Error('Video input must be inline');
  const mime = source.slice(5, source.indexOf(';'));
  return { type: mime.split('/')[0], mime_type: mime, data: source.slice(comma + 1) };
}

export const omni: Protocol = {
  async submit(api, { model, prompt, images, video, request }) {
    const content = [
      ...images.map(part),
      ...(video ? [part(video)] : []),
      { type: 'text', text: prompt },
    ];
    const result = await api.post('/interactions', {
      model,
      background: true,
      input: [{ type: 'user_input', content }],
      response_format: {
        type: 'video',
        delivery: 'uri',
        aspect_ratio: request.ratio,
        duration: request.duration ? `${request.duration}s` : undefined,
        resolution: request.resolution,
      },
    });
    return z.object({ id: z.string() }).parse(result).id;
  },
  async poll(api, id) {
    const result = interaction.parse(await api.get(`/interactions/${encodeURIComponent(id)}`));
    if (
      result.status === 'failed' ||
      result.status === 'cancelled' ||
      result.status === 'requires_action'
    )
      return { state: 'failed' };
    if (result.status !== 'completed') return running();
    const uri = result.steps
      ?.filter((step) => step.type === 'model_output')
      .flatMap((step) => step.content ?? [])
      .find((item) => item.type === 'video')?.uri;
    const name = uri && /\/files\/([a-zA-Z0-9_-]+)(?::download)?(?:\?alt=media)?$/.exec(uri)?.[1];
    if (!name) throw new Error('Missing video resource');
    const path = `/files/${name}`;
    const file = z.object({ state: z.string() }).parse(await api.get(path));
    if (file.state === 'FAILED') return { state: 'failed' };
    if (file.state !== 'ACTIVE') return running();
    return { state: 'ready', artifacts: [api.content(`${path}:download`, { alt: 'media' })] };
  },
};
